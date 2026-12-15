/**
 * mediaService.js — Telegram-powered media storage
 *
 * Uses Telegram Bot API as a free, unlimited storage backend.
 * Files are sent to a private Telegram channel and the returned
 * file_id is used to generate a public CDN download URL.
 *
 * FREE FOREVER: No credit card, no storage quota, no bandwidth fees.
 * Supports files up to 2GB each (images, video, audio, documents).
 *
 * Upload speed measures:
 *   - images are compressed locally (expo-image-manipulator) before upload
 *   - uploads run as background sessions via FileSystem upload tasks
 *   - upload tasks report real progress (bytes sent / total bytes)
 *   - all JSON calls use fetch timeouts so nothing hangs forever
 */

import * as FileSystem from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';

// ── Configuration ─────────────────────────────────────────────────────────
// Replace these with your actual values from BotFather and your channel
const TELEGRAM_BOT_TOKEN = '9016517409:AAEKnVxym9WtX6iW8q42BvGNf2lENa881Jc';
const TELEGRAM_CHANNEL_ID = '-1005895899082'; // HowFar Media2 channel

const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`;
const TELEGRAM_FILE_API = `https://api.telegram.org/file/bot${TELEGRAM_BOT_TOKEN}`;

const FETCH_TIMEOUT_MS = 20000;
const IMAGE_COMPRESS_TRIGGER_BYTES = 250 * 1024; // compress above 250 KB
const IMAGE_MAX_WIDTH = 1600;

// ── Helpers ────────────────────────────────────────────────────────────────

function getExtension(uri, type) {
  const cleanUri = String(uri || '').split('?')[0];
  const match = cleanUri.match(/\.([a-z0-9]+)$/i);
  if (match) return match[1].toLowerCase();
  if (type === 'audio') return 'm4a';
  if (type === 'image') return 'jpg';
  if (type === 'video') return 'mp4';
  return 'bin';
}

async function fetchWithTimeout(url, options = {}, ms = FETCH_TIMEOUT_MS) {
  if (typeof AbortController === 'undefined') {
    return fetch(url, options);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Copy content:// URI to cache (Android only).
 * Telegram upload needs a file:// path.
 */
async function resolveUri(uri, type, fileName) {
  if (uri && uri.startsWith('content://')) {
    try {
      const ext = getExtension(fileName || uri, type);
      const dest = `${FileSystem.cacheDirectory}tg_upload_${Date.now()}.${ext}`;
      await FileSystem.copyAsync({ from: uri, to: dest });
      return dest;
    } catch (_) {}
  }
  return uri;
}

/**
 * Shrink large images before upload so the multipart upload is small.
 * Falls back to the original URI if anything fails.
 */
async function compressImage(uri) {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    const size = info?.exists ? info.size || 0 : 0;
    if (size && size <= IMAGE_COMPRESS_TRIGGER_BYTES) return uri;

    const result = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: IMAGE_MAX_WIDTH } }],
      { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG }
    );
    return result?.uri || uri;
  } catch (_) {
    return uri;
  }
}

/**
 * Get a public download URL from a Telegram file_id.
 * Step 1: getFile → get file_path
 * Step 2: build CDN URL
 */
async function getPublicUrl(fileId) {
  const res = await fetchWithTimeout(`${TELEGRAM_API}/getFile?file_id=${fileId}`);
  const json = await res.json();
  if (!json.ok || !json.result?.file_path) {
    throw new Error('Telegram getFile failed: ' + JSON.stringify(json));
  }
  return `${TELEGRAM_FILE_API}/${json.result.file_path}`;
}

/**
 * Upload a file to Telegram and return a public CDN URL.
 *
 * onProgress is called with { percent, totalBytesSent, totalBytesExpectedToSend }.
 *
 * Telegram Bot API methods used by type:
 *   image/gif  → sendDocument (sendPhoto compresses)
 *   video      → sendVideo  (up to 2GB)
 *   audio/voice→ sendVoice  (up to 2GB)
 *   document   → sendDocument (up to 2GB, any type)
 */
export async function uploadMedia(uri, type, folder = 'general', fileName = null, onProgress = null) {
  if (!TELEGRAM_BOT_TOKEN || TELEGRAM_BOT_TOKEN === 'YOUR_BOT_TOKEN_HERE') {
    throw new Error(
      'Telegram Bot Token not configured. ' +
      'Open src/services/mediaService.js and set TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID.'
    );
  }

  // Compress images first (biggest upload speed win)
  let sourceUri = uri;
  if (type === 'image') {
    sourceUri = await compressImage(uri);
  }

  // Resolve content:// URIs to a file:// cache path
  const fileUri = await resolveUri(sourceUri, type, fileName);

  // Verify file exists
  const info = await FileSystem.getInfoAsync(fileUri);
  if (!info.exists) throw new Error('File not found: ' + fileUri);

  const ext = getExtension(fileName || fileUri, type);
  const uploadFileName = fileName || `${folder}_${Date.now()}.${ext}`;

  // Choose Telegram method and field name based on type
  let method, fieldName, mimeType;
  if (type === 'image') {
    // Use sendDocument for images to preserve quality (sendPhoto compresses)
    method = 'sendDocument';
    fieldName = 'document';
    mimeType = ext === 'png' ? 'image/png'
              : ext === 'gif' ? 'image/gif'
              : ext === 'webp' ? 'image/webp'
              : 'image/jpeg';
  } else if (type === 'video') {
    method = 'sendVideo';
    fieldName = 'video';
    mimeType = 'video/mp4';
  } else if (type === 'audio' || type === 'voice') {
    method = 'sendVoice';
    fieldName = 'voice';
    mimeType = 'audio/ogg';
  } else {
    // documents, any other type
    method = 'sendDocument';
    fieldName = 'document';
    mimeType = 'application/octet-stream';
  }

  // Upload using expo-file-system's upload task (multipart/form-data).
  // The task runs as a BACKGROUND session (robust, never resumes stale
  // partial state) and emits progress events we forward to the caller.
  const uploadUrl = `${TELEGRAM_API}/${method}`;

  const uploadOptions = {
    httpMethod: 'POST',
    uploadType: FileSystem.FileSystemUploadType.MULTIPART,
    fieldName,
    mimeType,
    parameters: {
      chat_id: TELEGRAM_CHANNEL_ID,
    },
    headers: {},
  };

  const reportProgress = onProgress
    ? data => {
        const sent = data?.totalBytesSent || 0;
        const total = data?.totalBytesExpectedToSend || 0;
        const percent = total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 0;
        try { onProgress({ percent, totalBytesSent: sent, totalBytesExpectedToSend: total }); } catch (_) {}
      }
    : null;

  let result;
  if (typeof FileSystem.createUploadTask === 'function') {
    const task = FileSystem.createUploadTask(uploadUrl, fileUri, uploadOptions, reportProgress);
    result = await task.uploadAsync();
  } else {
    // Fallback (e.g. web) — plain uploadAsync also uses a background session
    result = await FileSystem.uploadAsync(uploadUrl, fileUri, uploadOptions);
  }

  if (!result) throw new Error('Telegram upload returned no result');

  if (result.status >= 400) {
    throw new Error(`Telegram upload failed: HTTP ${result.status} — ${result.body}`);
  }

  let responseBody;
  try {
    responseBody = JSON.parse(result.body);
  } catch (_) {
    throw new Error('Telegram returned invalid JSON: ' + result.body);
  }

  if (!responseBody.ok) {
    throw new Error('Telegram API error: ' + JSON.stringify(responseBody));
  }

  // Extract file_id from the response
  const msg = responseBody.result;
  let fileId;
  if (type === 'image' || type === 'document') {
    fileId = msg.document?.file_id || msg.photo?.[msg.photo.length - 1]?.file_id;
  } else if (type === 'video') {
    fileId = msg.video?.file_id;
  } else if (type === 'audio' || type === 'voice') {
    fileId = msg.voice?.file_id || msg.audio?.file_id;
  }

  if (!fileId) {
    throw new Error('Could not extract file_id from Telegram response: ' + JSON.stringify(msg));
  }

  // Get public download URL
  const publicUrl = await getPublicUrl(fileId);
  return publicUrl;
}
