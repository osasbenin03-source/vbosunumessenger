import { useState, useEffect } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../config/firebase';

export function useAuth() {
  const [user, setUser] = useState(undefined); // undefined = loading
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let profileUnsub = () => {};
    let profileTimeout = null;

    const authUnsub = onAuthStateChanged(auth, firebaseUser => {
      profileUnsub();
      if (profileTimeout) clearTimeout(profileTimeout);
      if (!firebaseUser) {
        setUser(null);
        setLoading(false);
        return;
      }
      profileTimeout = setTimeout(() => {
        console.warn('[auth] profile lookup timed out; continuing with Firebase user');
        setUser(firebaseUser);
        setLoading(false);
      }, 10000);
      profileUnsub = onSnapshot(doc(db, 'users', firebaseUser.uid), snap => {
        if (profileTimeout) clearTimeout(profileTimeout);
        profileTimeout = null;
        if (!snap.exists()) {
          setUser(null);
          setLoading(false);
          return;
        }
        const profile = snap.data();
        setUser({
          ...firebaseUser,
          phoneNumber: profile.phoneNumber || '',
          displayName: profile.displayName || firebaseUser.displayName || '',
          photoURL: profile.photoURL || '',
          bio: profile.bio || '',
        });
        setLoading(false);
      }, () => {
        if (profileTimeout) clearTimeout(profileTimeout);
        profileTimeout = null;
        setUser(firebaseUser);
        setLoading(false);
      });
    });

    return () => {
      authUnsub();
      profileUnsub();
      if (profileTimeout) clearTimeout(profileTimeout);
    };
  }, []);

  return { user, loading };
}
