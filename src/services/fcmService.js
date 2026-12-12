/**
 * FCM notification sender via Expo Push API.
 * 
 * NOTE: FCM V1 JWT signing requires crypto.subtle (Web Crypto API)
 * which is NOT available in React Native's Hermes engine.
 * We use Expo's push relay which works for background delivery
 * when the app registers correctly.
 * 
 * For killed-app wakeup on Android, the proper solution is a 
 * Firebase Cloud Function — which can be added later.
 */

export async function sendFCMV1Notification(fcmToken, title, body, data = {}, channelId = 'default') {
  // Expo push API handles both Expo tokens and FCM tokens
  if (!fcmToken) return false;
  try {
    const isCall = channelId === 'calls';
    const payload = {
      to: fcmToken,
      title,
      body,
      sound: 'default',
      data: { ...data, channelId },
      channelId,
      priority: isCall ? 'high' : 'normal',
      ttl: isCall ? 60 : 300,
      _contentAvailable: true,
      _displayInForeground: true,
    };
    if (data.chatId) {
      payload.threadId = data.chatId;
      payload.tag = data.chatId;
    }
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch (err) {
    console.warn('[fcm] send error:', err?.message);
    return false;
  }
}
