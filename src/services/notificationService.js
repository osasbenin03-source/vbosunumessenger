/**
 * Notification service using native FCM V1.
 */

import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { sendFCMV1Notification } from './fcmService';

// Show notifications when app is in foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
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
 * Saves the native FCM token to Firestore.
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
      await Notifications.setNotificationChannelAsync('default', {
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
 * Send a message notification through direct FCM V1.
 */
export async function sendMessagePushNotification(fcmToken, senderName, messageText, data = {}) {
  try {
    const enabled = await AsyncStorage.getItem('notificationsMessages');
    if (enabled === 'false') return;
  } catch (_) {}

  if (!fcmToken) return;

  const title = senderName || 'New message';
  const body = messageText ? String(messageText).substring(0, 60) : 'New message';

  const payload = {
    ...data,
    type: 'message',
    categoryIdentifier: 'message',
  };
  const sent = await sendFCMV1Notification(fcmToken, title, body, payload, 'default');

  if (!sent) console.warn('[notifications] message push failed');
}

/**
 * Send a call notification through direct FCM V1.
 */
export async function sendCallPushNotification(fcmToken, title, body, data = {}) {
  try {
    const enabled = await AsyncStorage.getItem('notificationsCalls');
    if (enabled === 'false') return;
  } catch (_) {}

  if (!fcmToken) return;

  const payload = {
    ...data,
    type: data.type || 'incoming_call',
  };
  const sent = await sendFCMV1Notification(fcmToken, title, body, payload, 'calls');

  if (!sent) console.warn('[notifications] call push failed');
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
  return Notifications.addNotificationReceivedListener(() => {
    // Foreground: setNotificationHandler above already shows the alert
  });
}
