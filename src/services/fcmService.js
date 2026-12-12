/**
 * FCM V1 API notification sender
 * Uses service account credentials to get OAuth2 access token,
 * then sends high-priority FCM messages directly — no backend needed.
 * This is how WhatsApp/Telegram wake phones when they receive calls/messages.
 */

const SERVICE_ACCOUNT = {
  project_id: 'ja-messenger-a4d4b',
  private_key_id: '13bad1f85a6feca6052bb23cf869571b92163e00',
  private_key: '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC+DH7yUoYBKBa0\ndKSBMpi+bZkmqspZ9aa9GNpc91SyVb1N7naUb6nhLMtjDXme8eIY/1qmXSZTipbc\ns4tG/2T8SMZnvc8CxxF6KaFppWzDjXTmsvy3w5AF9Cea03rTkXACFdT+CN6V9eYg\nSRMk2FpfRDPxs7bxvLw3dRGg+YC5nIiwwXrf4kLEYuzTka0zIJ3iE3CF5xo5CE8z\nW8tMQJ6JoU7WkE+rrdyfna6Ld1wQfG9ka7Q4JTq0vRUdY5dtU8ythMOZKOqM3f+n\n7Y1zbi0OkQQyknXQMSxWEAncVNVcYnl8VKG8ED2v4CGwNVRz80AGXtgvYU86+UK4\nX6SQMiV7AgMBAAECggEAG45XR86EZJ2J8T9qbNtHv3DHwI4KChIuy4NTgiBQlQ0O\nhkK5ydsJAD/M+79D77J1zJcV70JZYMqbBkQ4QSKd42Cv9/HTFr2DgLmRkG5uf0o+\n9YZlU0XVV6+noHDigdO4MG029WCW2ZqOdAb0cia2r9KFT5n1wEZT6hyc4kDbE85o\nzU7b8CKUqlhQHzNsXb4E7HbEGsPnJCChKn0ZoVIhXaGVTLkT1kz5gJMxBFfD0ZXS\nHKiMS7M6kel2U8uN7NH3NJlaIIFhinVzzgt1UoyfvOqKrckauVlwdEpjbiQhYW8U\nHHNMTdpAh6FoAYeXDA29prs6OyN0VjfIn0+riVUkSQKBgQD0PjA+lvgFGxHNcmFU\nx9NqQLRAJguknNsXvICadp9NaxGl6BRCz9fiOZLnNKmb/ACXoeH+4ks0pGzp0F3w\ncBTr7pJxV8P60EoE1GFmJ1AtQzIRk0X0Tei9Ejyz/JT5TkBUC9/MzszXbaOHGSwU\nE5irGK7uYaE8Ik2CZ9i76WKuwwKBgQDHMnjZEF3qEVV5bVnmIk9aOQbq08f1CWmD\nuqF7Qlcy+skt4xeWm4+5Imqycirdcu7AUor5zCHduvcqXU+Hs5STAgovLtvxo+aj\nkR5/Jj2Xp9snQTc8fTosz4BruMdZMOoVEoEtUFWrClnRId7KoUkeciRuVwvinNmi\nhBwYPdUy6QKBgEOTAR4P/sbK2n4Q60TdlGyNQlGNNSNyElva12nk7+YnfVZ9gz2I\n6523eCFnvJVff3p0W2Z9jXkfFNMLxzHCkMdF1lZthdda0V/MsrXkopYjRTL/oBcb\nhwzogsr5Uu427C1Uq7KqdJoVx2yVVlCnq1GLHrrtYAKXKwKtYJV82MSpAoGAM4cp\n3bSvJpJvUubnn3F2p3cjA/HewtM5eTr49MKXffeDvRwGiQ4aoqB1i02fKwPFIPj5\nPF8Cz7HCqDHVFdxtbY3UhpoPiTWFvwAWLHv+6NEiDsh++mXGe7r9lGALKVZO5z6P\nLeKfFoyp6UBiunX4TSjnpadcyrUaU0DrZ5XvJakCgYEAhJVW5UjWhhgWPid0DM3h\n0/1FPshNXg2laooozvczzjGKbOGqww+dEx13edtBCpgtpylveyt/TkWP+dhgYyUj\nyDEH3FNWBV2mICRDEH7sH01ADPQw+JWyktCYtKpwxthD9XBtMakdX3WFRUBsFeYR\n6c5CFjLK/zERMEMx5kUUJbE=\n-----END PRIVATE KEY-----\n',
  client_email: 'firebase-adminsdk-fbsvc@ja-messenger-a4d4b.iam.gserviceaccount.com',
  token_uri: 'https://oauth2.googleapis.com/token',
};

const FCM_ENDPOINT = `https://fcm.googleapis.com/v1/projects/${SERVICE_ACCOUNT.project_id}/messages:send`;
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

// Cache the access token to avoid getting a new one every send
let _cachedToken = null;
let _tokenExpiry = 0;

/**
 * Create a JWT for service account auth.
 * Uses the RS256 algorithm with the private key.
 */
function base64url(str) {
  // Convert string to base64url encoding
  const b64 = btoa(unescape(encodeURIComponent(str)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlFromBytes(bytes) {
  let binary = '';
  const byteArray = new Uint8Array(bytes);
  for (let i = 0; i < byteArray.length; i++) {
    binary += String.fromCharCode(byteArray[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  
  // Return cached token if still valid (with 5 min buffer)
  if (_cachedToken && _tokenExpiry > now + 300) {
    return _cachedToken;
  }

  try {
    // Build JWT
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64url(JSON.stringify({
      iss: SERVICE_ACCOUNT.client_email,
      scope: FCM_SCOPE,
      aud: SERVICE_ACCOUNT.token_uri,
      iat: now,
      exp: now + 3600,
    }));

    const signingInput = `${header}.${payload}`;

    // Import the private key for signing
    const pemKey = SERVICE_ACCOUNT.private_key
      .replace('-----BEGIN PRIVATE KEY-----', '')
      .replace('-----END PRIVATE KEY-----', '')
      .replace(/\n/g, '');
    
    const keyBytes = Uint8Array.from(atob(pemKey), c => c.charCodeAt(0));
    
    const cryptoKey = await crypto.subtle.importKey(
      'pkcs8',
      keyBytes.buffer,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );

    const signatureBytes = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      new TextEncoder().encode(signingInput)
    );

    const signature = base64urlFromBytes(signatureBytes);
    const jwt = `${signingInput}.${signature}`;

    // Exchange JWT for access token
    const response = await fetch(SERVICE_ACCOUNT.token_uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`,
    });

    if (!response.ok) {
      const err = await response.text();
      console.warn('[fcm] token exchange failed:', err);
      return null;
    }

    const tokenData = await response.json();
    _cachedToken = tokenData.access_token;
    _tokenExpiry = now + (tokenData.expires_in || 3600);
    return _cachedToken;
  } catch (err) {
    console.warn('[fcm] getAccessToken error:', err?.message);
    return null;
  }
}

/**
 * Send FCM V1 notification to a device.
 * Works when app is completely closed/killed — wakes the device.
 *
 * @param {string} fcmToken - Device's FCM registration token
 * @param {string} title
 * @param {string} body
 * @param {object} data - Custom data payload
 * @param {'calls'|'default'} channelId
 */
export async function sendFCMV1Notification(fcmToken, title, body, data = {}, channelId = 'default') {
  if (!fcmToken) return false;

  const accessToken = await getAccessToken();
  if (!accessToken) {
    console.warn('[fcm] No access token — skipping FCM send');
    return false;
  }

  const isCall = channelId === 'calls';

  const message = {
    message: {
      token: fcmToken,
      notification: {
        title,
        body,
      },
      data: Object.fromEntries(
        Object.entries({ ...data, channelId }).map(([k, v]) => [k, String(v)])
      ),
      android: {
        priority: isCall ? 'HIGH' : 'NORMAL',
        notification: {
          channel_id: channelId,
          sound: 'default',
          priority: isCall ? 'MAX' : 'HIGH',
          visibility: isCall ? 'PUBLIC' : 'PRIVATE',
          notification_count: 1,
        },
        // For calls: use full-screen intent to show on lock screen
        ...(isCall ? {
          direct_boot_ok: true,
        } : {}),
      },
    },
  };

  try {
    const response = await fetch(FCM_ENDPOINT, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(message),
    });

    if (!response.ok) {
      const err = await response.text();
      console.warn('[fcm] send failed:', err);
      return false;
    }

    return true;
  } catch (err) {
    console.warn('[fcm] send error:', err?.message);
    return false;
  }
}
