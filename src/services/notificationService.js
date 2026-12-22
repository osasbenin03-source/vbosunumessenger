/**
 * Notification service using FCM V1 directly.
 * No Expo push relay — sends straight to Google FCM.
 * Works when app is completely killed on Android.
 */

import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { sendFCMV1Notification } from './fcmService';
import { SYSTEM_DEFAULT, playToneOnce } from './ringtone';

// Show notifications when app is in foreground. The OS/channel default sound is
// only requested for the device-default tier: when a custom tone (or 'silent')
// is selected, the received-notification listener plays the user's tone, so the
// handler must stay silent to avoid both sounds overlapping.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: await shouldPlayDefaultNotificationSound(),
    shouldSetBadge: true,
  }),
});

let _replySender = null;
export function setReplySender(cb) { _replySender = cb; }

export async function registerNotificationCategories() {
  try {
    await Notifications.setNotificationCategoryAsync('message', [
      {
        identifier: 'reply',
        buttonTitle: 'Reply',
        textInput: { submitButtonTitle: 'Send', placeholder: 'Type a reply...' },
      },
    ]);
  } catch (_) {}
}

/**
 * Register device for push notifications.
 * Saves the native FCM token (not Expo token) to Firestore.
 * The native FCM token is what FCM V1 needs.
 */
export async function registerForPushNotifications(uid) {
  if (!uid) return null;
  try {
    const { status: existing } = await Notifications.getPermissionsAsync();
    let finalStatus = existing;
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return null;

    // Create Android notification channels
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('calls', {
        name: 'Incoming Calls',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 500, 500, 500],
        lightColor: '#00A86B',
        sound: 'default',
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: true,
      });
      await Notifications.setNotificationChannelAsync('messages_v2', {
        name: 'Messages',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 100, 100, 100],
        lightColor: '#00A86B',
        sound: 'default',
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      });
    }

    await registerNotificationCategories();

    // Get native FCM device token — this is what FCM V1 uses directly
    let fcmToken = null;
    try {
      const native = await Notifications.getDevicePushTokenAsync();
      fcmToken = native?.data || null;
    } catch (_) {}

    if (fcmToken) {
      await setDoc(doc(db, 'users', uid), { fcmToken }, { merge: true });
      return fcmToken;
    }

    return null;
  } catch (err) {
    console.warn('[notifications] register error:', err?.message);
    return null;
  }
}

/**
 * The stored message notification tone, with the legacy `notificationTone` key
 * (written by the old in-Settings picker) honoured as a fallback so a choice a
 * legacy user sees in Settings is also the tone that plays.
 */
async function storedNotificationTone() {
  try {
    const tone = await AsyncStorage.getItem('notification_tone');
    if (tone) return tone;
    return await AsyncStorage.getItem('notificationTone'); // legacy key
  } catch (_) {
    return null;
  }
}

// True when the OS/expo-notifications default sound should be the one that
// plays for a foreground message notification.
async function shouldPlayDefaultNotificationSound() {
  const tone = await storedNotificationTone();
  return !tone || tone === SYSTEM_DEFAULT;
}

/**
 * Play the user's selected message notification tone.
 *
 * The stored `notification_tone` value can be:
 *   - SYSTEM_DEFAULT ('__system_default__') or unset → do nothing extra and let
 *     expo-notifications/the OS play its default notification sound
 *   - a built-in tone key, a user-uploaded tone reference (`usertone:<docId>`)
 *     or a tone URL (https://...) → play it once through ringtone.js / expo-av
 *   - 'silent' → nothing plays
 */
export async function playNotificationTone() {
  const tone = await storedNotificationTone();
  if (!tone || tone === SYSTEM_DEFAULT) return; // device default tier
  await playToneOnce(tone);
}

/**
 * Send a message notification via FCM V1.
 */
export async function sendMessagePushNotification(fcmToken, senderName, messageText, data = {}) {
  try {
    const enabled = await AsyncStorage.getItem('notificationsMessages');
    if (enabled === 'false') return;
  } catch (_) {}

  if (!fcmToken) return;

  const title = senderName || 'New message';
  const body = messageText ? String(messageText).substring(0, 60) : 'New message';

  const sent = await sendFCMV1Notification(fcmToken, title, body, {
    ...data,
    type: 'message',
    categoryIdentifier: 'message',
  }, 'messages_v2');

  if (!sent) {
    // Fallback: schedule local notification (only works if app is in background, not killed)
    try {
      const content = { title, body, data: { ...data, type: 'message' } };
      if (await shouldPlayDefaultNotificationSound()) {
        content.sound = 'default';
      } else {
        // A custom (or silent) tone is selected — play it instead of the
        // OS default so the two never overlap.
        playNotificationTone().catch(() => {});
      }
      await Notifications.scheduleNotificationAsync({ content, trigger: null });
    } catch (_) {}
  }
}

/**
 * Send a call notification via FCM V1.
 * Uses HIGH priority so Android wakes the device even when killed.
 */
export async function sendCallPushNotification(fcmToken, title, body, data = {}) {
  try {
    const enabled = await AsyncStorage.getItem('notificationsCalls');
    if (enabled === 'false') return;
  } catch (_) {}

  if (!fcmToken) return;

  await sendFCMV1Notification(fcmToken, title, body, {
    ...data,
    type: 'incoming_call',
  }, 'calls');
}

/**
 * Listen for notification taps — navigate to call/chat screen.
 */
export function addNotificationResponseListener(navigationRef) {
  return Notifications.addNotificationResponseReceivedListener(response => {
    const data = response.notification.request.content.data;

    if (response.actionIdentifier === 'reply') {
      const replyText = response.userText;
      const chatId = data?.chatId;
      if (replyText && chatId && _replySender) {
        _replySender(chatId, data?.senderId, replyText);
      }
      return;
    }

    if (!navigationRef?.current) return;

    if (data?.type === 'incoming_call') {
      navigationRef.current.navigate('Call', {
        callId: data.callId,
        callerName: data.callerName,
        callerId: data.callerId,
        calleeId: data.calleeId,
        callType: data.callType || 'voice',
        isCallee: true,
      });
    } else if (data?.type === 'message' && data?.chatId) {
      navigationRef.current.navigate('Chat', {
        chatId: data.chatId,
        chatName: data.chatName || data.senderName || 'Chat',
        contactUid: data.senderId,
      });
    }
  });
}

export function addNotificationReceivedListener() {
  return Notifications.addNotificationReceivedListener(notification => {
    // Foreground: setNotificationHandler above already shows the alert.
    // Message notifications additionally play the user's selected tone —
    // the OS default sound covers the device-default tier.
    const type = notification?.request?.content?.data?.type;
    if (type === 'message') {
      playNotificationTone().catch(() => {});
    }
  });
}
