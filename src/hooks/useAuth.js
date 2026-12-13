import { useState, useEffect } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../config/firebase';

export function useAuth() {
  const [user, setUser] = useState(undefined); // undefined = loading
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let profileUnsub = () => {};

    const authUnsub = onAuthStateChanged(auth, firebaseUser => {
      profileUnsub();
      if (!firebaseUser) {
        setUser(null);
        setLoading(false);
        return;
      }
      profileUnsub = onSnapshot(doc(db, 'users', firebaseUser.uid), snap => {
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
        setUser(firebaseUser);
        setLoading(false);
      });
    });

    return () => { authUnsub(); profileUnsub(); };
  }, []);

  return { user, loading };
}
