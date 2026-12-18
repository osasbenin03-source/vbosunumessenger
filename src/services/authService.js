import {
  updateProfile,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { setAppSignedOut } from './authSession';

/**
 * Session helpers shared by the app (Google auth lives in googleAuthService).
 * Phone/OTP sign-in was removed along with the Firebase SMS flow — sign-in
 * now goes through src/services/googleAuthService.js.
 */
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
