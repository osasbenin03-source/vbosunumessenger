/**
 * Telegram Gateway OTP Service
 *
 * Sends verification codes via Telegram instead of SMS.
 * Free forever — no SMS costs, works in every country.
 * Users receive the code instantly in their Telegram app.
 *
 * API: https://gateway.telegram.org
 */

const GATEWAY_TOKEN = 'AAEtXQAAHaNEb-jdoohakouvpXygAyu0nw0XLDKf2onUiA';
const GATEWAY_BASE = 'https://gatewayapi.telegram.org';

/**
 * Send an OTP code to a phone number via Telegram.
 * The user receives a message in their Telegram app.
 *
 * @param {string} phoneNumber - E.164 format e.g. +2348012345678
 * @returns {{ requestId: string, timeout: number, codeLength: number }}
 */
export async function sendTelegramOTP(phoneNumber) {
  const res = await fetch(`${GATEWAY_BASE}/sendVerificationMessage`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${GATEWAY_TOKEN}`,
    },
    body: JSON.stringify({
      phone_number: phoneNumber,
      // Telegram will choose the code length (usually 5-6 digits)
      // sender_username: 'HowFarBot', // optional — your bot username
    }),
  });

  const json = await res.json();

  if (!json.ok) {
    const errMsg = json.error?.message || json.description || 'Failed to send OTP';
    // Handle specific errors gracefully
    if (errMsg.includes('phone number') || errMsg.includes('PHONE_NUMBER_INVALID')) {
      throw new Error('Invalid phone number. Please check and try again.');
    }
    if (errMsg.includes('FLOOD') || errMsg.includes('flood')) {
      throw new Error('Too many attempts. Please wait a few minutes before trying again.');
    }
    throw new Error(errMsg);
  }

  return {
    requestId: json.result?.request_id,
    timeout: json.result?.delivery_settings?.verification_timeout || 60,
    codeLength: json.result?.code_length || 6,
  };
}

/**
 * Verify the OTP code entered by the user.
 *
 * @param {string} requestId - From sendTelegramOTP response
 * @param {string} code - The code the user typed
 * @returns {boolean} true if correct
 */
export async function verifyTelegramOTP(requestId, code) {
  const res = await fetch(`${GATEWAY_BASE}/checkVerificationStatus`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${GATEWAY_TOKEN}`,
    },
    body: JSON.stringify({
      request_id: requestId,
      code,
    }),
  });

  const json = await res.json();

  if (!json.ok) {
    const errMsg = json.error?.message || json.description || 'Verification failed';
    if (errMsg.includes('CODE_INVALID') || errMsg.includes('code')) {
      throw new Error('Incorrect code. Please try again.');
    }
    if (errMsg.includes('EXPIRED') || errMsg.includes('expired')) {
      throw new Error('Code expired. Please request a new one.');
    }
    throw new Error(errMsg);
  }

  // verification_status: 'code_valid' | 'code_invalid' | 'code_expired' | 'delivery_failed'
  const status = json.result?.verification_status;
  if (status === 'code_valid') return true;
  if (status === 'code_invalid') throw new Error('Incorrect code. Please try again.');
  if (status === 'code_expired') throw new Error('Code expired. Please request a new one.');
  throw new Error('Verification failed. Please try again.');
}

/**
 * Revoke/cancel an OTP request (e.g. user cancelled).
 */
export async function revokeTelegramOTP(requestId) {
  try {
    await fetch(`${GATEWAY_BASE}/revokeVerificationMessage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${GATEWAY_TOKEN}`,
      },
      body: JSON.stringify({ request_id: requestId }),
    });
  } catch (_) {}
}
