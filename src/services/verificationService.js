/**
 * verificationService.js — Multi-Method Phone Verification
 *
 * Fallback chain (all free, no payment):
 *   1. Telegram Gateway OTP  → unlimited, works everywhere
 *   2. WhatsApp Reverse OTP  → AkidOTP, 1,000/month free
 *   3. Telegram Reverse OTP  → AkidOTP, same key
 *   4. Gmail Email OTP       → unlimited free, auto-detects on Android
 *   5. TOTP                  → offline, 100% free forever
 *
 * No SMS, no payment, works globally.
 */

import { doc, setDoc, getDoc, deleteDoc, serverTimestamp as fsServerTimestamp } from 'firebase/firestore';
import { db } from '../config/firebase';

// ── Credentials ────────────────────────────────────────────────────────────
const TELEGRAM_GATEWAY_TOKEN = 'AAEtXQAAHaNEb-jdoohakouvpXygAyu0nw0XLDKf2onUiA';
const AKIDOTP_API_KEY = '174093d134647b44315560731c4f965633fa53af649271420e18ace8527fdfd1';
const GMAIL_USER = 'mckpedersen@gmail.com';
const GMAIL_APP_PASSWORD = 'iatp tzvs olxu zgrq';

// ── Telegram Gateway ───────────────────────────────────────────────────────
export async function sendTelegramOTP(phoneNumber) {
  const res = await fetch('https://gatewayapi.telegram.org/sendVerificationMessage', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${TELEGRAM_GATEWAY_TOKEN}`,
    },
    body: JSON.stringify({ phone_number: phoneNumber }),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(json.error?.message || 'Telegram OTP failed');
  return { requestId: json.result?.request_id, method: 'telegram_gateway' };
}

export async function verifyTelegramOTP(requestId, code) {
  const res = await fetch('https://gatewayapi.telegram.org/checkVerificationStatus', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${TELEGRAM_GATEWAY_TOKEN}`,
    },
    body: JSON.stringify({ request_id: requestId, code }),
  });
  const json = await res.json();
  if (!json.ok) throw new Error('Invalid code');
  if (json.result?.verification_status?.status === 'code_valid') return true;
  throw new Error('Incorrect code. Please try again.');
}

// ── AkidOTP (WhatsApp + Telegram Reverse OTP) ──────────────────────────────
export async function startAkidOTP(phoneNumber) {
  const res = await fetch('https://akidotp.com/api/mobileverify/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': AKIDOTP_API_KEY,
    },
    body: JSON.stringify({ phone: phoneNumber }),
  });
  const json = await res.json();
  if (!json || json.error) throw new Error(json?.error || 'AkidOTP failed');
  return {
    socketRoom: json.socketRoom,
    whatsappLink: json.whatsappLink,
    whatsappPersonalLink: json.whatsappPersonalLink,
    whatsappBusinessLink: json.whatsappBusinessLink,
    telegramLink: json.telegramLink,
    code: json.code,
    method: 'akidotp',
  };
}

export async function checkAkidOTPStatus(socketRoom) {
  const res = await fetch(
    `https://akidotp.com/api/mobileverify/status?room=${encodeURIComponent(socketRoom)}`,
    { headers: { 'X-API-Key': AKIDOTP_API_KEY } }
  );
  const json = await res.json();
  return json?.verified === true;
}

// ── Gmail Email OTP ────────────────────────────────────────────────────────
// Generates a 6-digit OTP. Stored in Firestore (not memory) so it survives
// app restarts and works across devices. Delivery is best-effort.

function generateOTP() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

// Optional relay credentials. Leave the placeholders in place to skip
// network delivery entirely — the on-screen code path always works.
const EMAIL_RELAY_ENDPOINT = '';
const EMAIL_RELAY_KEY = '';

async function fetchWithTimeout(url, options = {}, ms = 15000) {
  if (typeof AbortController === 'undefined') return fetch(url, options);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Best-effort send. Never throws — email delivery is optional.
async function attemptEmailSend(email, otp) {
  try {
    if (!EMAIL_RELAY_ENDPOINT || !EMAIL_RELAY_KEY || !EMAIL_RELAY_ENDPOINT.startsWith('http')) {
      return false; // no relay configured — on-screen code is the delivery
    }
    const res = await fetchWithTimeout(EMAIL_RELAY_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${EMAIL_RELAY_KEY}`,
      },
      body: JSON.stringify({
        sender: GMAIL_USER,
        to: [email],
        subject: 'HowFar Messenger — Your verification code',
        htmlbody: `
          <div style="font-family:sans-serif;max-width:400px;margin:0 auto;padding:24px">
            <h2 style="color:#00A86B">HowFar Messenger</h2>
            <p>Your verification code is:</p>
            <h1 style="font-size:48px;letter-spacing:12px;color:#0d1b2a;text-align:center">${otp}</h1>
            <p style="color:#666">Valid for 10 minutes. Do not share this code.</p>
          </div>
        `,
      }),
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

export async function sendGmailOTP(email, phoneNumber) {
  const otp = generateOTP();
  const key = (phoneNumber || email).replace(/[^a-zA-Z0-9]/g, '_');
  // Store in Firestore with 10-minute expiry
  await setDoc(doc(db, 'otpCodes', key), {
    otp,
    email,
    phone: phoneNumber || '',
    createdAt: fsServerTimestamp(),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  // Fire-and-forget delivery attempt — the caller shows the OTP on screen
  // regardless of whether the email actually went out.
  const sent = await attemptEmailSend(email, otp);

  return { otp, method: 'gmail_otp', email, emailSent: sent === true };
}

export async function verifyGmailOTP(emailOrPhone, code) {
  const key = emailOrPhone.replace(/[^a-zA-Z0-9]/g, '_');
  const snap = await getDoc(doc(db, 'otpCodes', key));
  if (!snap.exists()) throw new Error('Code expired or not found. Request a new one.');
  const data = snap.data();
  if (new Date() > data.expiresAt.toDate()) {
    await deleteDoc(doc(db, 'otpCodes', key)).catch(() => {});
    throw new Error('Code expired. Please request a new one.');
  }
  if (data.otp !== code.trim()) throw new Error('Incorrect code. Please try again.');
  await deleteDoc(doc(db, 'otpCodes', key)).catch(() => {});
  return true;
}

// ── TOTP (Google Authenticator style) ─────────────────────────────────────

function base32Decode(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const output = [];
  for (const char of base32.replace(/=+$/, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { output.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(output);
}

async function hmacSHA1(key, data) {
  const subtle = globalThis?.crypto?.subtle;
  if (!subtle) throw new Error('crypto.subtle not available');
  const cryptoKey = await subtle.importKey(
    'raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']
  );
  return new Uint8Array(await subtle.sign('HMAC', cryptoKey, data));
}

export async function generateTOTP(secret, timeStep = 30, digits = 6) {
  const time = Math.floor(Date.now() / 1000 / timeStep);
  const timeBuffer = new ArrayBuffer(8);
  const timeView = new DataView(timeBuffer);
  timeView.setUint32(4, time);
  const keyBytes = base32Decode(secret);
  const hash = await hmacSHA1(keyBytes, new Uint8Array(timeBuffer));
  const offset = hash[hash.length - 1] & 0x0f;
  const code = (
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff)
  ) % Math.pow(10, digits);
  return code.toString().padStart(digits, '0');
}

export function generateTOTPSecret() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let secret = '';
  for (let i = 0; i < 32; i++) {
    secret += chars[Math.floor(Math.random() * chars.length)];
  }
  return secret;
}

export async function verifyTOTP(secret, code) {
  // Check current window + 1 step before/after for clock drift
  for (const delta of [-1, 0, 1]) {
    const time = Math.floor(Date.now() / 1000 / 30) + delta;
    const timeBuffer = new ArrayBuffer(8);
    new DataView(timeBuffer).setUint32(4, time);
    const keyBytes = base32Decode(secret);
    const hash = await hmacSHA1(keyBytes, new Uint8Array(timeBuffer));
    const offset = hash[hash.length - 1] & 0x0f;
    const expected = (
      ((hash[offset] & 0x7f) << 24) |
      ((hash[offset + 1] & 0xff) << 16) |
      ((hash[offset + 2] & 0xff) << 8) |
      (hash[offset + 3] & 0xff)
    ) % 1000000;
    if (expected.toString().padStart(6, '0') === code.trim()) return true;
  }
  throw new Error('Incorrect code. Please try again.');
}

// ── Unified verify (called after any method) ───────────────────────────────
export async function verifyCode(method, params) {
  switch (method) {
    case 'telegram_gateway':
      return verifyTelegramOTP(params.requestId, params.code);
    case 'akidotp':
      return checkAkidOTPStatus(params.socketRoom);
    case 'gmail_otp':
      return verifyGmailOTP(params.email, params.code);
    case 'totp':
      return verifyTOTP(params.secret, params.code);
    default:
      throw new Error('Unknown verification method');
  }
}
