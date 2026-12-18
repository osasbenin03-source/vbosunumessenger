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
 * 3. Keep GOOGLE_ANDROID_CLIENT_ID in sync with the client_type 3 entry
 *    in google-services.json → oauth_client.
 * 4. Replace GOOGLE_IOS_CLIENT_ID with the iOS OAuth client ID if/when
 *    an iOS build ships.
 */

import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { doc, setDoc, getDoc, serverTimestamp } from 'firebase/firestore';
import { parsePhoneNumber } from 'libphonenumber-js';
import { auth, db } from '../config/firebase';
import { registerForPushNotifications } from './notificationService';
import { setAppSignedOut } from './authSession';

// Complete the auth session when redirected back to the app
WebBrowser.maybeCompleteAuthSession();

// Web Client ID from Firebase Console → Settings → General → Your apps →
// Web client ID (or Google Cloud Console → APIs & Credentials → OAuth 2.0
// Client IDs → Web client).
export const GOOGLE_WEB_CLIENT_ID = '831386733039-f5rtafletsh8a5vg33g5i2tgmu2t69ns.apps.googleusercontent.com';
// Android Client ID — this is NOT the same as the Web Client ID above.
// You need a real Android OAuth 2.0 client (installed-app type, not web type).
// How to get it:
//   1. Build a development APK first (eas build --profile development --platform android)
//   2. Get the SHA-1 from the build: eas credentials (or from Google Play / Keystore)
//   3. Google Cloud Console → APIs & Credentials → + Create Credentials →
//      OAuth client ID → Android → package: com.obosa.vbosunum → paste SHA-1
//   4. Copy the generated client ID here.
// Until then Google will reject the sign-in with redirect_uri_mismatch on Android.
export const GOOGLE_ANDROID_CLIENT_ID = '831386733039-android-oauth-client-id-here';
// iOS Client ID (type 3). Always passed to the provider so its client-id
// invariant cannot throw while AuthScreen renders on an iOS build before
// the id has been replaced.
export const GOOGLE_IOS_CLIENT_ID = '831386733039-ios-client-id-here';

// Placeholder fragments used to detect unconfigured client IDs robustly
const PLACEHOLDER_FRAGMENTS = [
  'your_web_client_id_here',
  'your_web_client_id',
  'android-client-id-here',
  'android_client_id_here',
  'ios-client-id-here',
  'ios_client_id_here',
  'replace-me',
  'replace_me',
  'todo',
  'xxx',
  'changeme',
  'placeholder',
];

// Real Google OAuth client ids always look like
// <project-number>-<hash>.apps.googleusercontent.com
const CLIENT_ID_PATTERN = /^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/;

function looksLikeRealClientId(value) {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!CLIENT_ID_PATTERN.test(trimmed)) return false;
  const lowered = trimmed.toLowerCase();
  return !PLACEHOLDER_FRAGMENTS.some(fragment => lowered.includes(fragment));
}

/**
 * Human names of the client-id constants that are still placeholders for the
 * given platform ('ios' | 'android' | anything else → web), in
 * setup-instruction order. Empty array once every id the running platform
 * needs is configured, so an Android-only release is not blocked by an
 * unfilled iOS id.
 */
export function getGoogleAuthConfigIssues(platform = getGoogleAuthPlatform()) {
  const issues = [];
  if (!looksLikeRealClientId(GOOGLE_WEB_CLIENT_ID)) issues.push('Web Client ID');
  if (platform === 'android' && !looksLikeRealClientId(GOOGLE_ANDROID_CLIENT_ID)) {
    issues.push('Android Client ID');
  }
  if (platform === 'ios' && !looksLikeRealClientId(GOOGLE_IOS_CLIENT_ID)) {
    issues.push('iOS Client ID');
  }
  return issues;
}

/**
 * True only when every client ID needed by the Google provider has been
 * replaced with a real value. The AuthScreen uses this to show a friendly
 * "not configured yet" message instead of failing inside the OAuth prompt.
 */
export function isGoogleAuthConfigured() {
  return getGoogleAuthConfigIssues().length === 0;
}

/**
 * Banner/error text shown while any client id is still a placeholder.
 * Always leads with the required Web Client ID sentence, then names the
 * other ids that are still missing so the user knows the full remaining
 * setup instead of discovering blockers one rebuild at a time.
 */
export function getGoogleAuthSetupMessage() {
  const issues = getGoogleAuthConfigIssues();
  if (issues.length === 0) return '';
  let message;
  if (issues.includes('Web Client ID')) {
    message = 'Google Sign-In is not configured yet — add the Web Client ID in googleAuthService.js';
  } else {
    message = 'Google Sign-In is not configured yet for this device';
  }
  const extras = issues.filter(issue => issue !== 'Web Client ID');
  if (extras.length > 0) {
    message += `. Also still missing: ${extras.join(' and ')} (same file).`;
  }
  return message;
}

/**
 * The platform the auth flow is currently running on. Android is the
 * shipping platform today; an iOS build additionally needs a real iOS
 * client id before the OAuth prompt will succeed there.
 */
export function getGoogleAuthPlatform() {
  return Platform.OS;
}

/**
 * Hook to use in AuthScreen component.
 * Returns [request, response, promptAsync]
 * Call promptAsync() to trigger Google sign-in
 */
export function useGoogleAuth() {
  return Google.useAuthRequest({
    webClientId: GOOGLE_WEB_CLIENT_ID,
    androidClientId: GOOGLE_ANDROID_CLIENT_ID,
    iosClientId: GOOGLE_IOS_CLIENT_ID, // keeps the provider's iOS client-id invariant satisfied at render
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

/**
 * Canonical Firestore key for a phone number. Strictly validates the input
 * with libphonenumber-js so a malformed "+2341"-style entry can never
 * become a phoneIndex document — unlike the shared contactsService helper,
 * which deliberately passes through unparseable "+" strings.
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
 * Enforce one-phone-one-account and one-gmail-one-account:
 * - Refuse when this uid already has a DIFFERENT phone linked.
 * - Refuse when `phoneIndex/{phone}` exists and points at another uid.
 * - Write users/{uid} (with phoneNumber) BEFORE creating phoneIndex/{phone},
 *   because the Firestore rules require the caller's users doc to already
 *   carry the same phoneNumber when the index doc is created.
 * - phoneIndex docs are create-only by rules, so the conflict branch never
 *   attempts an overwrite.
 */
async function writeLinkedProfile(user, phoneKey) {
  const existing = await getUserProfile(user.uid);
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

  // users/{uid} first — the phoneIndex create rule reads this doc's
  // phoneNumber and compares it with the index document id.
  await setDoc(doc(db, 'users', user.uid), userData, { merge: true });
  await setDoc(doc(db, 'publicProfiles', user.uid), {
    uid: user.uid,
    phoneNumber: phoneKey,
    displayName,
    photoURL: userData.photoURL,
    lastSeen: serverTimestamp(),
    isOnline: true,
  }, { merge: true });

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

// ── Public API used by AuthScreen ───────────────────────────────────────

/**
 * Complete Google sign-in after the OAuth response arrives.
 *
 * Signs in to Firebase with the Google credential and reports whether a
 * phone number is still needed. The users/{uid} document is NOT created
 * until the phone is linked, so the app does not navigate away mid-signup.
 *
 * @param {object} response - From Google.useAuthRequest response
 * @returns {{ user: object, needsPhone: boolean, profile: object }}
 */
export async function signInWithGoogle(response) {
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
  if (haystack.includes('already linked')) {
    return message;
  }
  return message || 'Something went wrong. Please try again.';
}
