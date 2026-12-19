/**
 * Google Sign-In Authentication Service
 *
 * Uses expo-auth-session's Google provider (useIdTokenAuthRequest) with
 * Firebase Google Auth. This flow uses only the Web Client ID and works on
 * Android and iOS without needing a separate native OAuth client registered
 * per platform. Free — no SMS billing required.
 *
 * One Gmail = one HowFar account, enforced by Firebase UID.
 * One phone = one account, enforced by Firestore phoneIndex/{phone}.
 *
 * Setup: Firebase Console → Authentication → Sign-in method → Google → Enable.
 * The Web Client ID below is already set from Firebase Console.
 */

import * as WebBrowser from 'expo-web-browser';
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { doc, setDoc, getDoc, serverTimestamp } from 'firebase/firestore';
import { parsePhoneNumber } from 'libphonenumber-js';
import { auth, db } from '../config/firebase';
import { registerForPushNotifications } from './notificationService';
import { setAppSignedOut } from './authSession';

// Complete the auth session when redirected back to the app
WebBrowser.maybeCompleteAuthSession();

// Web Client ID from Firebase Console → Settings → General → Your apps → Web client ID.
// This is the only client ID required. The IdToken flow works with just this on all platforms.
export const GOOGLE_WEB_CLIENT_ID = '831386733039-f5rtafletsh8a5vg33g5i2tgmu2t69ns.apps.googleusercontent.com';

// Placeholder detection — real Google client IDs match this pattern
const CLIENT_ID_PATTERN = /^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/;
const PLACEHOLDER_FRAGMENTS = [
  'your_web_client_id_here', 'your_web_client_id', 'replace-me', 'replace_me',
  'todo', 'xxx', 'changeme', 'placeholder',
];

function looksLikeRealClientId(value) {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!CLIENT_ID_PATTERN.test(trimmed)) return false;
  const lowered = trimmed.toLowerCase();
  return !PLACEHOLDER_FRAGMENTS.some(f => lowered.includes(f));
}

export function isGoogleAuthConfigured() {
  return looksLikeRealClientId(GOOGLE_WEB_CLIENT_ID);
}

export function getGoogleAuthSetupMessage() {
  if (isGoogleAuthConfigured()) return '';
  return 'Google Sign-In is not configured yet — add the Web Client ID in googleAuthService.js';
}

/**
 * Hook used in AuthScreen.
 * Uses the native Google Sign-In SDK via @react-native-google-signin/google-signin.
 * Returns { signIn } where signIn() resolves with an idToken string.
 */
export function useGoogleAuth() {
  GoogleSignin.configure({
    webClientId: GOOGLE_WEB_CLIENT_ID,
    offlineAccess: false,
  });
  const signIn = async () => {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const userInfo = await GoogleSignin.signIn();
    const idToken = userInfo?.data?.idToken ?? userInfo?.idToken ?? null;
    if (!idToken) throw new Error('Google sign-in did not return an ID token — please try again.');
    return idToken;
  };
  return { signIn };
}

// ── Internal helpers ────────────────────────────────────────────────────

function extractGoogleTokens(response) {
  const params = response?.params || {};
  const idToken = params.id_token || response?.authentication?.idToken || null;
  const accessToken = params.access_token || response?.authentication?.accessToken || null;
  return { idToken, accessToken };
}

/**
 * Strict E.164 phone normalizer. Rejects malformed "+..." inputs that
 * the shared contactsService helper passes through.
 */
function normalizePhoneKey(raw) {
  const cleaned = String(raw || '').replace(/[\s\-().]/g, '');
  let parsed = null;
  try {
    parsed = cleaned.startsWith('+')
      ? parsePhoneNumber(cleaned)
      : parsePhoneNumber(cleaned, 'NG');
  } catch (_) {
    parsed = null;
  }
  if (!parsed || !parsed.isValid()) {
    throw new Error('Enter a valid phone number including your country code (e.g. +234 801 234 5678).');
  }
  return parsed.format('E.164');
}

function emailLocalPart(email) {
  return String(email || '').split('@')[0] || '';
}

function buildProfile(user) {
  return {
    uid: user.uid,
    displayName: user.displayName || emailLocalPart(user.email) || 'HowFar User',
    email: user.email || '',
    photoURL: user.photoURL || '',
  };
}

async function getUserProfile(uid) {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? snap.data() : null;
  } catch (_) {
    return null;
  }
}

/**
 * Write users/{uid} first (Firestore rule cross-reads it during phoneIndex create),
 * then publicProfiles/{uid}, then phoneIndex/{phone}.
 * phoneIndex is create-only by rules — conflict check happens before this call.
 */
async function writeLinkedProfile(user, phoneKey) {
  const existing = await getUserProfile(user.uid);

  // Guard: one account = one phone number
  if (existing?.phoneNumber && existing.phoneNumber !== phoneKey) {
    throw new Error('This account is already linked to a different phone number.');
  }

  const phoneSnap = await getDoc(doc(db, 'phoneIndex', phoneKey));
  if (phoneSnap.exists() && phoneSnap.data().uid !== user.uid) {
    throw new Error('This number is already linked to another account.');
  }

  const profile = buildProfile(user);
  const displayName = user.displayName || existing?.displayName || profile.displayName;

  const userData = {
    uid: user.uid,
    phoneNumber: phoneKey,
    displayName,
    photoURL: profile.photoURL || existing?.photoURL || '',
    email: profile.email,
    bio: existing?.bio || '',
    createdAt: existing?.createdAt || serverTimestamp(),
    lastSeen: serverTimestamp(),
    isOnline: true,
    authMethod: 'google',
  };

  // users/{uid} written FIRST — phoneIndex create rule cross-reads this doc's phoneNumber
  await setDoc(doc(db, 'users', user.uid), userData, { merge: true });

  await setDoc(doc(db, 'publicProfiles', user.uid), {
    uid: user.uid,
    phoneNumber: phoneKey,
    displayName,
    photoURL: userData.photoURL,
    lastSeen: serverTimestamp(),
    isOnline: true,
  }, { merge: true });

  // phoneIndex created last, after users/{uid} is confirmed written
  if (!phoneSnap.exists()) {
    await setDoc(doc(db, 'phoneIndex', phoneKey), {
      uid: user.uid,
      gmail: user.email || '',
      createdAt: serverTimestamp(),
    });
  }

  await setAppSignedOut(false);
  registerForPushNotifications(user.uid).catch(() => {});
}

// ── Public API ──────────────────────────────────────────────────────────

/**
 * Complete Google sign-in after the native SDK returns an idToken.
 * Accepts either an idToken string directly (new flow) or the old
 * expo-auth-session response object (legacy backward-compat path).
 *
 * Does NOT create users/{uid} until a phone is linked, so useAuth()
 * keeps the Auth screen mounted during the two-step flow.
 *
 * @param {string|object} idTokenOrResponse - idToken string or legacy response object
 * @returns {{ user, needsPhone: boolean, profile }}
 */
export async function signInWithGoogle(idTokenOrResponse) {
  let idToken;
  if (typeof idTokenOrResponse === 'string') {
    idToken = idTokenOrResponse;
  } else {
    // Legacy: response object from expo-auth-session
    if (idTokenOrResponse?.type !== 'success') {
      throw new Error('Google sign-in was cancelled.');
    }
    const tokens = extractGoogleTokens(idTokenOrResponse);
    idToken = tokens.idToken;
  }
  if (!idToken) {
    throw new Error('Google sign-in did not return an ID token — please try again.');
  }
  const credential = GoogleAuthProvider.credential(idToken);
  const userCredential = await signInWithCredential(auth, credential);
  const user = userCredential.user;
  const existing = await getUserProfile(user.uid);
  const linkedPhone = existing?.phoneNumber || '';
  if (linkedPhone) {
    await setDoc(doc(db, 'users', user.uid), { lastSeen: serverTimestamp(), isOnline: true }, { merge: true });
    await setAppSignedOut(false);
    registerForPushNotifications(user.uid).catch(() => {});
    return { user, needsPhone: false, profile: buildProfile(user) };
  }
  return { user, needsPhone: true, profile: buildProfile(user) };
}

/**
 * Link the signed-in Google account to a phone number.
 * Called from the phone-entry step of AuthScreen.
 */
export async function linkPhoneToCurrentUser(phoneNumber) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Your Google session expired — please sign in with Google again.');
  }
  const phoneKey = normalizePhoneKey(phoneNumber);
  await writeLinkedProfile(user, phoneKey);
  return user;
}

/**
 * Sign out — used when user wants to pick a different Google account
 * after a phone number conflict.
 */
export async function signOutGoogle() {
  await setAppSignedOut(true);
  try {
    await auth.signOut();
  } catch (_) {
    // Treat as signed out locally regardless
  }
}

/**
 * Check if a signed-in account already has a HowFar profile.
 */
export async function checkExistingGoogleAccount(googleUid) {
  const uid = googleUid || auth.currentUser?.uid;
  if (!uid) return null;
  return getUserProfile(uid);
}

/**
 * Map errors to friendly user-facing messages.
 */
export function describeAuthError(err) {
  const message = String(err?.message || err || '');
  const code = String(err?.code || '');
  const haystack = `${code} ${message}`.toLowerCase();

  if (haystack.includes('cancel') || haystack.includes('dismiss')) {
    return 'Google sign-in was cancelled.';
  }
  if (haystack.includes('network') || haystack.includes('failed to fetch') || haystack.includes('timeout')) {
    return 'Network error — check your internet connection and try again.';
  }
  if (code.includes('permission-denied') || haystack.includes('insufficient permission') ||
      haystack.includes('permission_denied') || haystack.includes('permission-denied')) {
    return 'Server permission error — please try again in a moment.';
  }
  if (haystack.includes('already linked')) {
    return message;
  }
  if (code === statusCodes.SIGN_IN_CANCELLED || haystack.includes('sign_in_cancelled')) {
    return 'Google sign-in was cancelled.';
  }
  if (code === statusCodes.IN_PROGRESS) {
    return 'Sign-in is already in progress — please wait.';
  }
  if (code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
    return 'Google Play Services is not available on this device.';
  }
  return message || 'Something went wrong. Please try again.';
}
