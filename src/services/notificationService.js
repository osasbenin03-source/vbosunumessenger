import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';

// Configure how notifications appear when the app is foregrounded
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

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
    const expoPushToken = tokenData.data;

    // Save token under field 'expoPushToken' on the user document
    await setDoc(doc(db, 'users', uid), { expoPushToken }, { merge: true });
    return expoPushToken;
  } catch (err) {
    console.warn('[notifications] register error:', err?.message);
    return null;
  }
}

/**
 * Send a push notification via Expo's push API.
 * @param {string} pushToken  - Expo push token of recipient
 * @param {string} title
 * @param {string} body
 * @param {object} data       - Arbitrary data payload (e.g. { type, callId, ... })
 * @param {string} channelId  - Android channel ('calls' | 'default')
 */
export async function sendPushNotification(pushToken, title, body, data = {}, channelId = 'default') {
  if (!pushToken) return;
  try {
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: pushToken,
        title,
        body,
        sound: 'default',
        data,
        channelId,
        priority: channelId === 'calls' ? 'high' : 'default',
      }),
    });
  } catch (err) {
    console.warn('[notifications] send error:', err?.message);
  }
}

/**
 * Send a message notification, respecting the user's 'notificationsMessages' toggle.
 */
export async function sendMessagePushNotification(pushToken, title, body, data = {}) {
  try {
    const enabled = await AsyncStorage.getItem('notificationsMessages');
    // Default to enabled if not set
    if (enabled === 'false') return;
  } catch (_) {}
  await sendPushNotification(pushToken, title, body, data, 'default');
}

/**
 * Send a call notification, respecting the user's 'notificationsCalls' toggle.
 */
export async function sendCallPushNotification(pushToken, title, body, data = {}) {
  try {
    const enabled = await AsyncStorage.getItem('notificationsCalls');
    if (enabled === 'false') return;
  } catch (_) {}
  await sendPushNotification(pushToken, title, body, data, 'calls');
}
