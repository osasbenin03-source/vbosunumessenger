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

    try {
      const nativeTokenData = await Notifications.getDevicePushTokenAsync();
      if (nativeTokenData?.data) {
        await setDoc(doc(db, 'users', uid), { fcmToken: nativeTokenData.data }, { merge: true });
      }
    } catch (_) {}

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
        ttl: channelId === 'calls' ? 60 : 300,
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

/**
 * Listen for notification taps when the app is backgrounded/killed.
 * Returns the subscription so the caller can remove it on unmount.
 * @param {object} navigationRef - React Navigation ref
 */
export function addNotificationResponseListener(navigationRef) {
  return Notifications.addNotificationResponseReceivedListener(response => {
    const data = response.notification.request.content.data;
    if (data?.type === 'incoming_call' && navigationRef?.current) {
      navigationRef.current.navigate('Call', {
        callId: data.callId,
        callerName: data.callerName,
        callerId: data.callerId,
        calleeId: data.calleeId,
        callType: data.callType || 'voice',
        isCallee: true,
      });
    }
  });
}

/**
 * Set up a foreground notification handler (heads-up when app is open).
 * Returns the subscription so the caller can remove it on unmount.
 */
export function addNotificationReceivedListener() {
  return Notifications.addNotificationReceivedListener(notification => {
    // Foreground handler: expo-notifications already shows an alert via
    // the setNotificationHandler above. This listener is for any extra
    // in-app handling (e.g. playing a custom sound, updating badges).
    const data = notification.request.content.data;
    if (data?.type === 'incoming_call') {
      // The CallScreen is already opened by the listenForIncomingCalls Firestore
      // listener when the app is foregrounded, so no extra navigation needed here.
    }
  });
}
