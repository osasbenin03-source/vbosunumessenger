/**
 * Google Sign-In Authentication Service
 *
 * Uses expo-auth-session's Google provider + Firebase Google Auth.
 * Free (no SMS billing) and one Google account is linked one-to-one
 * with a phone number via the `phoneIndex/{phone}` Firestore collection.
 *
 * Setup required (user action):
 * 1. Firebase Console → Authentication → Sign-in method → Google → Enable
 *    (this also adds the OAuth clients to the project and fills the
 *    `oauth_client` list in google-services.json).
 * 2. Replace GOOGLE_WEB_CLIENT_ID below with the Web client ID from
 *    Firebase Console → Settings → General → Your apps → Web client ID.
 * 3. Replace GOOGLE_ANDROID_CLIENT_ID with the Android OAuth client ID
 *    (type 3) from Google Cloud Console → APIs & Credentials →
 *    OAuth 2.0 Client IDs.
 */

import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { doc, setDoc, getDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { registerForPushNotifications } from './notificationService';
import { setAppSignedOut } from './authSession';
import { normalizePhone } from './contactsService';

// Complete the auth session when redirected back to the app
WebBrowser.maybeCompleteAuthSession();

// Your Google Web Client ID from Firebase Console
// Firebase Console → Settings → General → Your apps → Web client ID
// OR Google Cloud Console → APIs & Credentials → OAuth 2.0 Client IDs → Web client
export const GOOGLE_WEB_CLIENT_ID = '831386733039-f5rtafletsh8a5vg33g5i2tgmu2t69ns.apps.googleusercontent.com';
// Android Client ID from google-services.json → oauth_client → client_type: 3
export const GOOGLE_ANDROID_CLIENT_ID = '831386733039-f5rtafletsh8a5vg33g5i2tgmu2t69ns.apps.googleusercontent.com';

// Placeholder fragments used to detect unconfigured client IDs robustly
const PLACEHOLDER_FRAGMENTS = [
  'your_web_client_id_here',
  'your_web_client_id',
  'android-client-id-here',
  'android_client_id_here',
  'replace-me',
  'replace_me',
  'todo',
  'xxx',
  'changeme',
  'placeholder',
];

function looksLikeRealClientId(value) {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 10) return false;
  const lowered = trimmed.toLowerCase();
  return !PLACEHOLDER_FRAGMENTS.some(fragment => lowered.includes(fragment));
}

/**
 * True only when every client ID needed by the Google provider has been
 * replaced with a real value. The AuthScreen uses this to show a friendly
 * "not configured yet" message instead of failing inside the OAuth prompt.
 */
export function isGoogleAuthConfigured() {
  return looksLikeRealClientId(GOOGLE_WEB_CLIENT_ID) &&
    looksLikeRealClientId(GOOGLE_ANDROID_CLIENT_ID);
}

/**
 * Hook to use in AuthScreen component.
 * Returns [request, response, promptAsync]
 * Call promptAsync() to trigger Google sign-in
 */
export function useGoogleAuth() {
export function useGoogleAuth() {
  return Google.useAuthRequest({
    webClientId: GOOGLE_WEB_CLIENT_ID,
    androidClientId: GOOGLE_ANDROID_CLIENT_ID,
    // No iosClientId configured — iOS builds will show an unconfigured warning
    // rather than crashing. Add an iOS OAuth client ID here if/when iOS ships.
    // Guard: passing undefined for iosClientId is safe on Android; the
    // provider only resolves the platform client id on the matching platform.
    scopes: ['profile', 'email'],
    selectAccount: true, // Always show account picker
  });
}

// ── Internal helpers ────────────────────────────────────────────────────

function extractGoogleTokens(response) {
  const params = response?.params || {};
  const idToken = params.id_token || response?.authentication?.idToken || null;
  const accessToken = params.access_token || response?.authentication?.accessToken || null;
  return { idToken, accessToken };
}

// Reuse the app-wide phone normalization (libphonenumber-js E.164)
function normalizePhoneKey(raw) {
  const normalized = normalizePhone(String(raw || '').trim());
  if (!normalized) {
    throw new Error('Enter a valid phone number including your country code (e.g. +234 801 234 5678).');
  }
  return normalized;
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
 * Ensure one-phone-one-account and one-gmail-one-account:
 * - `phoneIndex/{phone}` must either not exist or point at this uid.
 * - Write `users/{uid}` and `publicProfiles/{uid}` with the linked phone.
 * Firestore rules only ever let phoneIndex docs be created, never updated,
 * so the conflict branch below never attempts an overwrite.
 */
async function writeLinkedProfile(user, phoneKey) {
  const existing = await getUserProfile(user.uid);

  const phoneSnap = await getDoc(doc(db, 'phoneIndex', phoneKey));
  if (phoneSnap.exists()) {
    if (phoneSnap.data().uid !== user.uid) {
      throw new Error('This number is already linked to another account.');
    }
    // Same uid — nothing to write; phoneIndex updates are denied by rules anyway.
  } else {
    await setDoc(doc(db, 'phoneIndex', phoneKey), {
      uid: user.uid,
      gmail: user.email || '',
      createdAt: serverTimestamp(),
    });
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

  await setDoc(doc(db, 'users', user.uid), userData, { merge: true });
  await setDoc(doc(db, 'publicProfiles', user.uid), {
    uid: user.uid,
    phoneNumber: phoneKey,
    displayName,
    photoURL: userData.photoURL,
    lastSeen: serverTimestamp(),
    isOnline: true,
  }, { merge: true });

  await setAppSignedOut(false);
  registerForPushNotifications(user.uid).catch(() => {});
}

// ── Public API used by AuthScreen ───────────────────────────────────────

/**
 * Complete Google sign-in after the OAuth response arrives.
 *
 * When `phoneNumber` is omitted (first Google tap) the function signs in to
 * Firebase with the Google credential and reports whether a phone number is
 * still needed — the users/{uid} document is NOT created until the phone is
 * linked, so the app does not navigate away mid-signup.
 *
 * @param {object} response - From Google.useAuthRequest response
 * @param {string} [phoneNumber] - Phone to link immediately (optional)
 * @returns {{ user: object, needsPhone: boolean, profile: object }}
 */
export async function signInWithGoogle(response, phoneNumber) {
  if (response?.type !== 'success') {
    throw new Error('Google sign-in was cancelled.');
  }

  const { idToken, accessToken } = extractGoogleTokens(response);
  if (!idToken && !accessToken) {
    throw new Error('Google sign-in did not return a token — please try again.');
  }

  const credential = GoogleAuthProvider.credential(idToken, accessToken);
  const userCredential = await signInWithCredential(auth, credential);
  const user = userCredential.user;

  const existing = await getUserProfile(user.uid);
  const linkedPhone = existing?.phoneNumber || '';

  if (phoneNumber?.trim()) {
    await writeLinkedProfile(user, normalizePhoneKey(phoneNumber));
    return { user, needsPhone: false, profile: buildProfile(user) };
  }

  if (linkedPhone) {
    // Returning user — refresh presence and let the navigator take over.
    await setDoc(doc(db, 'users', user.uid), {
      lastSeen: serverTimestamp(),
      isOnline: true,
    }, { merge: true });
    await setAppSignedOut(false);
    registerForPushNotifications(user.uid).catch(() => {});
    return { user, needsPhone: false, profile: buildProfile(user) };
  }

  return { user, needsPhone: true, profile: buildProfile(user) };
}

/**
 * Link the currently signed-in Google account to a phone number.
 * Called from the phone-entry step of AuthScreen.
 */
export async function linkPhoneToCurrentUser(phoneNumber) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Your Google session expired — please sign in with Google again.');
  }
  const phoneKey = normalizePhoneKey(phoneNumber);

  // Guard: one account = one phone number. If this uid already has a different
  // phone linked, block the re-link at the service layer regardless of the UI path.
  const existing = await getUserProfile(user.uid);
  if (existing?.phoneNumber && existing.phoneNumber !== phoneKey) {
    throw new Error('This account is already linked to a different phone number.');
  }

  await writeLinkedProfile(user, phoneKey);
  return user;
}

/**
 * Sign out of the Google/Firebase session (used when the user wants to
 * pick a different Google account after a phone-number conflict).
 */
export async function signOutGoogle() {
  await setAppSignedOut(true);
  try {
    await auth.signOut();
  } catch (_) {
    // Ignore — the session is treated as signed out locally regardless.
  }
}

/**
 * Check if a signed-in account already has a HowFar profile.
 * Pass no uid to check the current Firebase user.
 * Returns the users/{uid} data if found, null otherwise.
 */
export async function checkExistingGoogleAccount(googleUid) {
  const uid = googleUid || auth.currentUser?.uid;
  if (!uid) return null;
  return getUserProfile(uid);
}

/**
 * Map auth errors to friendly, user-facing messages.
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
  return message || 'Something went wrong. Please try again.';
}
