import { signInAnonymously, updateProfile } from 'firebase/auth';
import { doc, setDoc, serverTimestamp, getDoc } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { registerForPushNotifications } from './notificationService';
import { setAppSignedOut } from './authSession';

export async function signIn(phoneNumber, displayName) {
  if (!phoneNumber?.trim()) throw new Error('Phone number is required');
  if (!displayName?.trim()) throw new Error('Display name is required');

  let user = auth.currentUser;
  if (!user?.isAnonymous) {
    const credential = await signInAnonymously(auth);
    user = credential.user;
  }

  await updateProfile(user, { displayName: displayName.trim() });

  const userData = {
    uid: user.uid,
    phoneNumber: phoneNumber.trim(),
    displayName: displayName.trim(),
    photoURL: '',
    bio: '',
    createdAt: serverTimestamp(),
    lastSeen: serverTimestamp(),
    isOnline: true,
    authMethod: 'anonymous',
  };

  await setDoc(doc(db, 'users', user.uid), userData, { merge: true });
  await setDoc(doc(db, 'publicProfiles', user.uid), userData, { merge: true });

  // Register for push notifications in background
  registerForPushNotifications(user.uid).catch(() => {});

  return user;
}

export async function signOut() {
  if (auth.currentUser) {
    await setDoc(doc(db, 'users', auth.currentUser.uid), {
      isOnline: false,
      lastSeen: serverTimestamp(),
    }, { merge: true });
  }
  await setAppSignedOut(true);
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
