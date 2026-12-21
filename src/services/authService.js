import {
  signInAnonymously,
  signInWithCredential,
  PhoneAuthProvider,
  updateProfile,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { doc, setDoc, serverTimestamp, getDoc } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { registerForPushNotifications } from './notificationService';
import { setAppSignedOut } from './authSession';

/**
 * Step 1 ΓÇö Send OTP via Firebase Phone Auth (SMS or missed call).
 * Returns a verificationId used in step 2.
 *
 * Firebase automatically uses:
 *   - Missed call verification on Android when possible
 *   - SMS OTP as fallback
 *   - 10,000 free verifications/month
 */
export async function sendPhoneOTP(phoneNumber) {
  if (!phoneNumber?.trim()) throw new Error('Phone number is required');
  // Firebase Phone Auth via web SDK requires RecaptchaVerifier which
  // doesn't work in React Native. Use verificationService instead.
  throw new Error('Use verificationService.sendTelegramOTP or startAkidOTP instead');
}

/**
 * Step 2 ΓÇö Verify the OTP code entered by the user.
 * Links the verified phone number to a Firebase account.
 */
export async function verifyPhoneOTP(verificationId, code, displayName, phoneNumber) {
  if (!code?.trim()) throw new Error('Enter the verification code');
  if (!displayName?.trim()) throw new Error('Display name is required');

  try {
    let userCredential;

    // Use stored confirmationResult if available (web SDK approach)
    if (global._firebaseConfirmationResult) {
      userCredential = await global._firebaseConfirmationResult.confirm(code);
    } else {
      // Fallback: use credential directly
      const credential = PhoneAuthProvider.credential(verificationId, code);
      userCredential = await signInWithCredential(auth, credential);
    }

    const user = userCredential.user;

    await updateProfile(user, { displayName: displayName.trim() });

    const userData = {
      uid: user.uid,
      phoneNumber: phoneNumber || user.phoneNumber || '',
      displayName: displayName.trim(),
      photoURL: '',
      bio: '',
      createdAt: serverTimestamp(),
      lastSeen: serverTimestamp(),
      isOnline: true,
      authMethod: 'phone',
    };

    await setDoc(doc(db, 'users', user.uid), userData, { merge: true });
    await setDoc(doc(db, 'publicProfiles', user.uid), userData, { merge: true });
    await setAppSignedOut(false);

    registerForPushNotifications(user.uid).catch(() => {});
    global._firebaseConfirmationResult = null;

    return user;
  } catch (err) {
    if (err.code === 'auth/invalid-verification-code') {
      throw new Error('Incorrect code. Please try again.');
    }
    if (err.code === 'auth/code-expired') {
      throw new Error('Code expired. Please request a new one.');
    }
    throw new Error(err.message || 'Verification failed');
  }
}

/**
 * Complete sign-in for existing users (phone already verified).
 * One phone number = one permanent UID forever (phoneIndex lookup).
 */
export async function signIn(phoneNumber, displayName) {
  if (!phoneNumber?.trim()) throw new Error('Phone number is required');

  const phoneKey = phoneNumber.trim().replace(/[^+\d]/g, '');
  const resolvedName = displayName?.trim() || phoneKey;

  // Check if this phone number already has a registered UID
  const indexSnap = await getDoc(doc(db, 'phoneIndex', phoneKey));
  if (indexSnap.exists()) {
    // Returning user ΓÇö restore their account
    const existingUid = indexSnap.data().uid;
    const { user } = await signInAnonymously(auth);
    if (resolvedName) await updateProfile(user, { displayName: resolvedName });
    await setDoc(doc(db, 'users', existingUid), {
      displayName: resolvedName,
      lastSeen: serverTimestamp(),
      isOnline: true,
    }, { merge: true });
    await setDoc(doc(db, 'publicProfiles', existingUid), {
      displayName: resolvedName,
      lastSeen: serverTimestamp(),
      isOnline: true,
    }, { merge: true });
    await setAppSignedOut(false);
    registerForPushNotifications(existingUid).catch(() => {});
    return { ...user, uid: existingUid };
  }

  // New user ΓÇö register
  const existing = auth.currentUser;
  let user;
  if (existing) {
    user = existing;
  } else {
    const cred = await signInAnonymously(auth);
    user = cred.user;
  }

  await updateProfile(user, { displayName: resolvedName });
  // Store phone index so this number always maps to this UID
  await setDoc(doc(db, 'phoneIndex', phoneKey), {
    uid: user.uid,
    createdAt: serverTimestamp(),
  });
  const userData = {
    uid: user.uid,
    phoneNumber: phoneKey,
    displayName: resolvedName,
    photoURL: '',
    bio: '',
    createdAt: serverTimestamp(),
    lastSeen: serverTimestamp(),
    isOnline: true,
    authMethod: 'phone',
  };
  await setDoc(doc(db, 'users', user.uid), userData, { merge: true });
  await setDoc(doc(db, 'publicProfiles', user.uid), userData, { merge: true });
  await setAppSignedOut(false);
  registerForPushNotifications(user.uid).catch(() => {});
  return user;
}

export async function signOut() {
  if (auth.currentUser) {
    await setDoc(doc(db, 'users', auth.currentUser.uid), {
      isOnline: false,
      lastSeen: serverTimestamp(),
    }, { merge: true }).catch(() => {});
  }
  await setAppSignedOut(true);
  return firebaseSignOut(auth);
}

export async function updateUserProfile({ displayName, photoURL, bio }) {
  const user = auth.currentUser;
  if (!user) return;
  if (displayName) await updateProfile(user, { displayName });
  const update = {};
  if (displayName !== undefined) update.displayName = displayName;
  if (photoURL !== undefined) update.photoURL = photoURL;
  if (bio !== undefined) update.bio = bio;
  update.lastSeen = serverTimestamp();
  await setDoc(doc(db, 'users', user.uid), update, { merge: true });
  await setDoc(doc(db, 'publicProfiles', user.uid), update, { merge: true });
}

export function getCurrentUser() {
  return auth.currentUser;
}
