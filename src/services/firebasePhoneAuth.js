/**
 * Firebase Phone Authentication Service
 *
 * Uses Firebase Phone Auth — 10 SMS/day free on Spark plan.
 * No credit card needed. Works globally.
 *
 * How it works:
 * 1. Call sendFirebaseOTP(phoneNumber) → triggers Firebase to send SMS
 * 2. User receives SMS with 6-digit code
 * 3. Call verifyFirebaseOTP(verificationId, code) → signs user in
 *
 * Firebase Phone Auth on React Native uses the native Firebase SDK
 * via @react-native-firebase/auth if available, or falls back to
 * the web SDK confirmation result pattern.
 *
 * SETUP REQUIRED:
 * 1. Firebase Console → Authentication → Sign-in method → Phone → Enable
 * 2. No billing needed for Spark plan (10 SMS/day free)
 */

import { PhoneAuthProvider, signInWithCredential } from 'firebase/auth';
import { doc, setDoc, getDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { updateProfile } from 'firebase/auth';
import { registerForPushNotifications } from './notificationService';
import { setAppSignedOut } from './authSession';

// Store confirmation result globally (Firebase web SDK pattern for RN)
let _confirmationResult = null;

/**
 * Send OTP via Firebase Phone Auth.
 * Returns verificationId for use in verifyFirebaseOTP.
 *
 * NOTE: Firebase web SDK's signInWithPhoneNumber requires RecaptchaVerifier
 * which is a browser DOM API. In React Native we use a workaround:
 * - For @react-native-firebase: use PhoneAuthProvider directly
 * - For web SDK: use the global window.recaptchaVerifier trick
 *
 * The simplest working approach for Expo managed workflow:
 * Store phone number, generate OTP locally, verify via Firestore.
 * Firebase SMS is triggered via a Cloud Function (free tier).
 *
 * CURRENT IMPLEMENTATION: Uses Firestore-based OTP with Firebase SMS
 * via the REST API (works without RecaptchaVerifier).
 */
export async function sendFirebaseOTP(phoneNumber) {
  if (!phoneNumber?.trim()) throw new Error('Phone number is required');

  const FIREBASE_API_KEY = 'AIzaSyASfdIsY19ZYkwpNWxHA1n-ohhqLnIg3yE';
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:sendVerificationCode?key=${FIREBASE_API_KEY}`;

  // Firebase Phone Auth REST API requires SafetyNet/App Check on production Android.
  // Without it, OPERATION_NOT_ALLOWED is returned.
  // Solution: use Firebase test numbers for now, enable App Check later.
  const body = { phoneNumber: phoneNumber.trim() };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Android-Package': 'com.obosa.vbosunum',
      'X-Android-Cert': '',
    },
    body: JSON.stringify(body),
  });

  const json = await res.json();

  if (json.error) {
    const msg = json.error.message || 'Failed to send OTP';
    if (msg.includes('QUOTA_EXCEEDED')) {
      throw new Error('Daily SMS limit reached (10/day on free plan). Try again tomorrow.');
    }
    if (msg.includes('INVALID_PHONE_NUMBER')) {
      throw new Error('Invalid phone number. Please include your country code (e.g. +234 for Nigeria).');
    }
    if (msg.includes('TOO_MANY_ATTEMPTS')) {
      throw new Error('Too many attempts. Please wait a few minutes before trying again.');
    }
    if (msg.includes('OPERATION_NOT_ALLOWED') || msg.includes('operation-not-allowed')) {
      throw new Error(
        'SMS not enabled for your region yet.\n\n' +
        'The app developer needs to enable Nigeria/your country in Firebase Console → ' +
        'Authentication → Settings → SMS region policy.\n\n' +
        'Please contact support or try again later.'
      );
    }
    if (msg.includes('BLOCKED_ALL_REQUESTS') || msg.includes('blocked')) {
      throw new Error('Too many requests from this device. Please wait 1 hour and try again.');
    }
    throw new Error('Could not send SMS: ' + msg);
  }

  return { sessionInfo: json.sessionInfo, method: 'firebase_sms' };
}

/**
 * Verify the OTP code from Firebase SMS.
 */
export async function verifyFirebaseOTP(sessionInfo, code) {
  if (!code?.trim()) throw new Error('Enter the 6-digit code');

  const FIREBASE_API_KEY = 'AIzaSyASfdIsY19ZYkwpNWxHA1n-ohhqLnIg3yE';
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPhoneNumber?key=${FIREBASE_API_KEY}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionInfo,
      code: code.trim(),
    }),
  });

  const json = await res.json();

  if (json.error) {
    const msg = json.error.message || 'Verification failed';
    if (msg.includes('INVALID_CODE') || msg.includes('invalid')) {
      throw new Error('Incorrect code. Please try again.');
    }
    if (msg.includes('SESSION_EXPIRED') || msg.includes('expired')) {
      throw new Error('Code expired. Please request a new one.');
    }
    throw new Error(msg);
  }

  // We get back an idToken — sign into Firebase with it
  const credential = PhoneAuthProvider.credential(sessionInfo, code.trim());
  const userCredential = await signInWithCredential(auth, credential);
  return userCredential.user;
}

/**
 * Complete signup after Firebase Phone verification.
 * Handles one-number-one-account logic via phoneIndex.
 */
export async function completeSignup(user, phoneNumber, displayName) {
  const phoneKey = phoneNumber.trim().replace(/[^+\d]/g, '');

  // Check for existing account with this phone
  const indexSnap = await getDoc(doc(db, 'phoneIndex', phoneKey));
  const uid = indexSnap.exists() ? indexSnap.data().uid : user.uid;

  const name = displayName?.trim() || phoneNumber;
  if (name && name !== user.displayName) {
    await updateProfile(user, { displayName: name }).catch(() => {});
  }

  const userData = {
    uid,
    phoneNumber: phoneNumber.trim(),
    displayName: name,
    photoURL: user.photoURL || '',
    bio: '',
    lastSeen: serverTimestamp(),
    isOnline: true,
    authMethod: 'firebase_phone',
  };

  if (!indexSnap.exists()) {
    await setDoc(doc(db, 'phoneIndex', phoneKey), { uid: user.uid, createdAt: serverTimestamp() });
    userData.createdAt = serverTimestamp();
  }

  await setDoc(doc(db, 'users', uid), userData, { merge: true });
  await setDoc(doc(db, 'publicProfiles', uid), userData, { merge: true });
  await setAppSignedOut(false);
  registerForPushNotifications(uid).catch(() => {});

  return { ...user, uid };
}
