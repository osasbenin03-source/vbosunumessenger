import * as Notifications from 'expo-notifications';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';

export async function registerForPushNotifications(uid) {
  if (!uid) return null;
  try {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return null;

    const tokenData = await Notifications.getExpoPushTokenAsync();
    const pushToken = tokenData.data;

    await setDoc(doc(db, 'users', uid), { pushToken }, { merge: true });
    return pushToken;
  } catch (err) {
    console.warn('[notifications] register error:', err?.message);
    return null;
  }
}

export async function sendPushNotification(pushToken, title, body) {
  if (!pushToken) return;
  try {
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: pushToken, title, body, sound: 'default' }),
    });
  } catch (err) {
    console.warn('[notifications] send error:', err?.message);
  }
}
