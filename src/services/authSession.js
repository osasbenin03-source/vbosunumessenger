import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'app_signed_out';
const listeners = new Set();

let signedOut = false;
let loaded = false;

export async function loadAppSignedOut() {
  if (!loaded) {
    try {
      signedOut = (await AsyncStorage.getItem(STORAGE_KEY)) === 'true';
    } catch (_) {
      signedOut = false;
    }
    loaded = true;
  }
  return signedOut;
}

export async function setAppSignedOut(value) {
  signedOut = value;
  loaded = true;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, value ? 'true' : 'false');
  } catch (_) {}
  listeners.forEach(listener => listener(signedOut));
}

export function subscribeToAppSignedOut(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
