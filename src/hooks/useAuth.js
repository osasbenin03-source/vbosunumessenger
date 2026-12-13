import { useState, useEffect } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { loadAppSignedOut, subscribeToAppSignedOut } from '../services/authSession';

export function useAuth() {
  const [user, setUser] = useState(undefined); // undefined = loading
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let profileUnsub = () => {};

    const applyAuthUser = async firebaseUser => {
      profileUnsub();
      if (!firebaseUser) {
        setUser(null);
        setLoading(false);
        return;
      }

      const signedOut = await loadAppSignedOut();
      if (signedOut) {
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
    };

    const authUnsub = onAuthStateChanged(auth, applyAuthUser);
    const sessionUnsub = subscribeToAppSignedOut(() => {
      applyAuthUser(auth.currentUser);
    });

    return () => { authUnsub(); sessionUnsub(); profileUnsub(); };
  }, []);

  return { user, loading };
}
