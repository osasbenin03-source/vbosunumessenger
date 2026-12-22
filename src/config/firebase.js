import { initializeApp, getApps } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { initializeAuth, getAuth, getReactNativePersistence } from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';

const firebaseConfig = {
  apiKey: 'AIzaSyASfdIsY19ZYkwpNWxHA1n-ohhqLnIg3yE',
  authDomain: 'ja-messenger-a4d4b.firebaseapp.com',
  projectId: 'ja-messenger-a4d4b',
  messagingSenderId: '831386733039',
  appId: '1:831386733039:android:66a79c99cf0fd77d8d8e1a',
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

// Use getAuth() if already initialized (e.g. fast refresh / module re-eval),
// otherwise initialize with AsyncStorage persistence.
// Wrapping in try/catch prevents a double-init error from crashing the app.
let auth;
try {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch (_) {
  auth = getAuth(app);
}

export { auth };
export const db = getFirestore(app);
export default app;
