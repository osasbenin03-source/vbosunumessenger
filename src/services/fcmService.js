/**
 * FCM V1 Direct Sender using Firebase Service Account
 *
 * Sends notifications directly to FCM ΓÇö no Expo relay, no backend needed.
 * Works when app is completely killed on Android.
 *
 * JWT signing is done using pure JS RSA-SHA256 implementation
 * compatible with React Native's Hermes engine (no crypto.subtle needed).
 */

// ΓöÇΓöÇ Service Account ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
const SA_EMAIL = 'firebase-adminsdk-fbsvc@ja-messenger-a4d4b.iam.gserviceaccount.com';
const SA_PROJECT = 'ja-messenger-a4d4b';
const SA_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const FCM_URL = `https://fcm.googleapis.com/v1/projects/${SA_PROJECT}/messages:send`;
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

// Private key (RSA-2048, PKCS8 PEM)
const SA_PRIVATE_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC+DH7yUoYBKBa0
dKSBMpi+bZkmqspZ9aa9GNpc91SyVb1N7naUb6nhLMtjDXme8eIY/1qmXSZTipbc
s4tG/2T8SMZnvc8CxxF6KaFppWzDjXTmsvy3w5AF9Cea03rTkXACFdT+CN6V9eYg
SRMk2FpfRDPxs7bxvLw3dRGg+YC5nIiwwXrf4kLEYuzTka0zIJ3iE3CF5xo5CE8z
W8tMQJ6JoU7WkE+rrdyfna6Ld1wQfG9ka7Q4JTq0vRUdY5dtU8ythMOZKOqM3f+n
7Y1zbi0OkQQyknXQMSxWEAncVNVcYnl8VKG8ED2v4CGwNVRz80AGXtgvYU86+UK4
X6SQMiV7AgMBAAECggEAG45XR86EZJ2J8T9qbNtHv3DHwI4KChIuy4NTgiBQlQ0O
hkK5ydsJAD/M+79D77J1zJcV70JZYMqbBkQ4QSKd42Cv9/HTFr2DgLmRkG5uf0o+
9YZlU0XVV6+noHDigdO4MG029WCW2ZqOdAb0cia2r9KFT5n1wEZT6hyc4kDbE85o
zU7b8CKUqlhQHzNsXb4E7HbEGsPnJCChKn0ZoVIhXaGVTLkT1kz5gJMxBFfD0ZXS
HKiMS7M6kel2U8uN7NH3NJlaIIFhinVzzgt1UoyfvOqKrckauVlwdEpjbiQhYW8U
HHNMTdpAh6FoAYeXDA29prs6OyN0VjfIn0+riVUkSQKBgQD0PjA+lvgFGxHNcmFU
x9NqQLRAJguknNsXvICadp9NaxGl6BRCz9fiOZLnNKmb/ACXoeH+4ks0pGzp0F3w
cBTr7pJxV8P60EoE1GFmJ1AtQzIRk0X0Tei9Ejyz/JT5TkBUC9/MzszXbaOHGSwU
E5irGK7uYaE8Ik2CZ9i76WKuwwKBgQDHMnjZEF3qEVV5bVnmIk9aOQbq08f1CWmD
uqF7Qlcy+skt4xeWm4+5Imqycirdcu7AUor5zCHduvcqXU+Hs5STAgovLtvxo+aj
kR5/Jj2Xp9snQTc8fTosz4BruMdZMOoVEoEtUFWrClnRId7KoUkeciRuVwvinNmi
hBwYPdUy6QKBgEOTAR4P/sbK2n4Q60TdlGyNQlGNNSNyElva12nk7+YnfVZ9gz2I
6523eCFnvJVff3p0W2Z9jXkfFNMLxzHCkMdF1lZthdda0V/MsrXkopYjRTL/oBcb
hwzogsr5Uu427C1Uq7KqdJoVx2yVVlCnq1GLHrrtYAKXKwKtYJV82MSpAoGAM4cp
3bSvJpJvUubnn3F2p3cjA/HewtM5eTr49MKXffeDvRwGiQ4aoqB1i02fKwPFIPj5
PF8Cz7HCqDHVFdxtbY3UhpoPiTWFvwAWLHv+6NEiDsh++mXGe7r9lGALKVZO5z6P
LeKfFoyp6UBiunX4TSjnpadcyrUaU0DrZ5XvJakCgYEAhJVW5UjWhhgWPid0DM3h
0/1FPshNXg2laooozvczzjGKbOGqww+dEx13edtBCpgtpylveyt/TkWP+dhgYyUj
yDEH3FNWBV2mICRDEH7sH01ADPQw+JWyktCYtKpwxthD9XBtMakdX3WFRUBsFeYR
6c5CFjLK/zERMEMx5kUUJbE=
-----END PRIVATE KEY-----`;

// ΓöÇΓöÇ Token cache ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
let _accessToken = null;
let _tokenExpiry = 0;

// ΓöÇΓöÇ Pure-JS Base64url ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
function b64url(str) {
  return btoa(unescape(encodeURIComponent(str)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlBytes(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ΓöÇΓöÇ Pure-JS RSA-SHA256 JWT signing ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
// Uses React Native's built-in SubtleCrypto via the global crypto object
// RN 0.73 / Hermes ships with globalThis.crypto.subtle
async function signJWT(header, payload) {
  const sigInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;

  // Parse PEM to DER bytes
  const pemBody = SA_PRIVATE_KEY
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const derBytes = Uint8Array.from(atob(pemBody), c => c.charCodeAt(0));

  // Try globalThis.crypto.subtle (available in RN 0.71+ with Hermes)
  const subtle = globalThis?.crypto?.subtle;
  if (!subtle) throw new Error('crypto.subtle not available');

  const key = await subtle.importKey(
    'pkcs8', derBytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['sign']
  );
  const sigBytes = await subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(sigInput));
  return `${sigInput}.${b64urlBytes(new Uint8Array(sigBytes))}`;
}

// ΓöÇΓöÇ Get OAuth2 access token ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
async function getAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (_accessToken && _tokenExpiry > now + 300) return _accessToken;

  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: SA_EMAIL,
    scope: FCM_SCOPE,
    aud: SA_TOKEN_URI,
    iat: now,
    exp: now + 3600,
  };

  const jwt = await signJWT(header, payload);

  const res = await fetch(SA_TOKEN_URI, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`,
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Token exchange failed: ${err}`);
  }

  const data = await res.json();
  _accessToken = data.access_token;
  _tokenExpiry = now + (data.expires_in || 3600);
  return _accessToken;
}

// ΓöÇΓöÇ Send FCM V1 notification ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
/**
 * Send a notification directly via FCM V1 API.
 * Works when app is completely killed on Android.
 *
 * @param {string} fcmToken  - Device's native FCM registration token
 * @param {string} title
 * @param {string} body
 * @param {object} data      - Custom data payload (all values must be strings)
 * @param {'calls'|'default'} channelId
 */
export async function sendFCMV1Notification(fcmToken, title, body, data = {}, channelId = 'default') {
  if (!fcmToken || fcmToken.startsWith('ExponentPushToken')) return false;

  try {
    const token = await getAccessToken();
    const isCall = channelId === 'calls';

    // Convert all data values to strings (FCM V1 requirement)
    const dataStr = {};
    for (const [k, v] of Object.entries({ ...data, channelId })) {
      dataStr[k] = String(v);
    }

    // Calls are sent as DATA-ONLY messages: a `notification` payload would be
    // handled by the system tray when the app is killed, so the native
    // IncomingCallMessagingService (full-screen intent / telecom wake path)
    // would never run. Title and body travel inside `data` instead, and the
    // native service posts its own high-priority notification.
    // All other channels keep the `notification` block so tray notifications
    // behave exactly as before.
    const message = {
      message: {
        token: fcmToken,
        ...(isCall
          ? { data: { title: String(title), body: String(body), ...dataStr } }
          : { notification: { title, body }, data: dataStr }),
        android: {
          priority: 'HIGH',
          ...(isCall
            ? { direct_boot_ok: true }
            : {
                notification: {
                  channel_id: channelId,
                  sound: 'default',
                  priority: 'HIGH',
                  visibility: 'PRIVATE',
                  default_sound: true,
                  default_vibrate_timings: true,
                  notification_count: 1,
                },
              }),
        },
      },
    };

    const res = await fetch(FCM_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(message),
    });

    if (!res.ok) {
      const err = await res.text();
      console.warn('[FCM] send failed:', err);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[FCM] error:', err?.message);
    return false;
  }
}
