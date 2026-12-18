import { initializeApp, getApps } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
// eslint-disable-next-line import/named -- getReactNativePersistence is an unstable firebase/auth export only visible at runtime
import { initializeAuth, getReactNativePersistence } from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';

const firebaseConfig = {
  apiKey: 'AIzaSyASfdIsY19ZYkwpNWxHA1n-ohhqLnIg3yE',
  authDomain: 'ja-messenger-a4d4b.firebaseapp.com',
  projectId: 'ja-messenger-a4d4b',
  messagingSenderId: '831386733039',
  appId: '1:831386733039:android:66a79c99cf0fd77d8d8e1a',
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

export const auth = initializeAuth(app, {
  persistence: getReactNativePersistence(AsyncStorage),
});

export const db = getFirestore(app);
export default app;
