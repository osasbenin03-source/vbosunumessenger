import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { sendFCMV1Notification } from './fcmService';

// Configure how notifications appear when the app is foregrounded
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

// Callback set by App.js to handle quick-reply actions without circular imports
let _replySender = null;
export function setReplySender(callback) {
  _replySender = callback;
}

export async function registerNotificationCategories() {
  try {
    await Notifications.setNotificationCategoryAsync('message', [
      {
        identifier: 'reply',
        buttonTitle: 'Reply',
        textInput: { submitButtonTitle: 'Send', placeholder: 'Type a reply...' },
      },
    ]);
  } catch (err) {
    console.warn('[notifications] registerNotificationCategories error:', err?.message);
  }
}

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

    // Get Expo push token — works with Expo's push relay to FCM
    const tokenData = await Notifications.getExpoPushTokenAsync({
      projectId: 'howfar-messenger',
    }).catch(() => null);

    const expoPushToken = tokenData?.data;
    if (!expoPushToken) {
      console.warn('[notifications] Could not get push token');
      return null;
    }

    // Save token to Firestore so other users can send us notifications
    await setDoc(doc(db, 'users', uid), { expoPushToken }, { merge: true });

    // Also save native FCM token for direct FCM V1 sending (better background delivery)
    try {
      const nativeTokenData = await Notifications.getDevicePushTokenAsync();
      if (nativeTokenData?.data) {
        await setDoc(doc(db, 'users', uid), { fcmToken: nativeTokenData.data }, { merge: true });
      }
    } catch (_) {}

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('calls', {
        name: 'Incoming Calls',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#00A86B',
        sound: 'default',
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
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
  
  // Try FCM V1 first (works when app is killed — proper background wakeup)
  // pushToken here is the FCM device token (saved as fcmToken in Firestore)
  if (pushToken.startsWith('ExponentPushToken')) {
    // This is an Expo token — use Expo push API
    await sendViaExpoPush(pushToken, title, body, data, channelId);
  } else {
    // This is a raw FCM token — use FCM V1 directly
    const sent = await sendFCMV1Notification(pushToken, title, body, data, channelId);
    if (!sent) {
      // Fallback to Expo push
      await sendViaExpoPush(pushToken, title, body, data, channelId);
    }
  }
}

async function sendViaExpoPush(pushToken, title, body, data, channelId) {
  if (!pushToken) return;
  try {
    const payload = {
      to: pushToken,
      title,
      body,
      sound: 'default',
      data,
      channelId,
      priority: channelId === 'calls' ? 'high' : 'normal',
      ttl: channelId === 'calls' ? 60 : 300,
      _contentAvailable: true,
      _displayInForeground: true,
      badge: channelId === 'default' ? 1 : undefined,
    };

    if (data.chatId) {
      payload.threadId = data.chatId;
      payload.tag = data.chatId;
      payload.subtitle = data.groupName || null;
    }

    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn('[notifications] expo push error:', err?.message);
  }
}

/**
 * Send a message notification, respecting the user's 'notificationsMessages' toggle.
 * @param {string} pushToken
 * @param {string} senderName  - Display name of the sender (used as notification title)
 * @param {string} messageText - Message body (first 60 chars shown as preview)
 * @param {object} data
 */
export async function sendMessagePushNotification(pushToken, senderName, messageText, data = {}) {
  try {
    const enabled = await AsyncStorage.getItem('notificationsMessages');
    // Default to enabled if not set
    if (enabled === 'false') return;
  } catch (_) {}

  const title = senderName || 'New message';
  const body = messageText ? messageText.substring(0, 60) : 'New message';

  await sendPushNotification(
    pushToken,
    title,
    body,
    { ...data, categoryIdentifier: 'message' },
    'default'
  );
}

/**
 * Send a call notification, respecting the user's 'notificationsCalls' toggle.
 */
export async function sendCallPushNotification(pushToken, title, body, data = {}) {
  try {
    const enabled = await AsyncStorage.getItem('notificationsCalls');
    if (enabled === 'false') return;
  } catch (_) {}

  if (!pushToken) return;
  try {
    // For calls: send via both Expo push API AND schedule a local notification
    // The local notification approach is more reliable for showing on lock screen
    const payload = {
      to: pushToken,
      title,
      body,
      sound: 'default',
      data: { ...data, channelId: 'calls' },
      channelId: 'calls',
      priority: 'high',
      ttl: 60,
      _contentAvailable: true,
      _displayInForeground: true,
      // Android specific — makes notification show as heads-up on lock screen
      android: {
        channelId: 'calls',
        priority: 'max',
        sticky: true,
        vibrate: [0, 500, 500, 500],
      },
    };

    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn('[notifications] call push error:', err?.message);
  }
}

/**
 * Listen for notification taps when the app is backgrounded/killed.
 * Returns the subscription so the caller can remove it on unmount.
 * @param {object} navigationRef - React Navigation ref
 */
export function addNotificationResponseListener(navigationRef) {
  return Notifications.addNotificationResponseReceivedListener(response => {
    const data = response.notification.request.content.data;

    // Handle quick-reply action
    if (response.actionIdentifier === 'reply') {
      const replyText = response.userText;
      const chatId = data?.chatId;
      if (replyText && chatId && _replySender) {
        _replySender(chatId, data?.senderId, replyText);
      }
      return;
    }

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
