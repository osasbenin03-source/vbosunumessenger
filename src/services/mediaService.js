import * as FileSystem from 'expo-file-system';
import Constants from 'expo-constants';

const SUPABASE_URL = Constants.expoConfig?.extra?.SUPABASE_URL || 'https://aosptzlgfwjrqmeizvif.supabase.co';
const SUPABASE_ANON_KEY = Constants.expoConfig?.extra?.SUPABASE_ANON_KEY || 'sb_publishable_xIfu2Udz2lhalstVc9a5BA_Qp72gP69';
const BUCKET = 'media';

export async function uploadMedia(uri, type, folder = 'general') {
  // On Android, ImagePicker/DocumentPicker return content:// URIs.
  // FileSystem.uploadAsync needs a file:// URI — copy to cache first.
  let fileUri = uri;
  if (uri && uri.startsWith('content://')) {
    try {
      const ext = type === 'audio' ? 'm4a' : (uri.split('.').pop()?.toLowerCase().split('?')[0] || (type === 'image' ? 'jpg' : 'mp4'));
      const dest = `${FileSystem.cacheDirectory}upload_${Date.now()}.${ext}`;
      await FileSystem.copyAsync({ from: uri, to: dest });
      fileUri = dest;
    } catch (copyErr) {
      console.warn('[media] content:// copy failed, trying original URI:', copyErr?.message);
    }
  }

  // Verify the file exists before attempting upload
  const info = await FileSystem.getInfoAsync(fileUri);
  if (!info.exists) throw new Error('File not found: ' + fileUri);

  const ext = type === 'audio' ? 'm4a' : (fileUri.split('.').pop()?.toLowerCase().split('?')[0] || (type === 'image' ? 'jpg' : 'mp4'));
  const filename = `${folder}/${Date.now()}.${ext}`;

  // URL format: .../storage/v1/object/<bucket>/<filename>
  const uploadUrl = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${filename}`;
  // Public URL format: .../storage/v1/object/public/<bucket>/<filename>
  const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${filename}`;

  let contentType;
  if (type === 'audio') {
    contentType = 'audio/m4a';
  } else if (type === 'image') {
    // Detect from extension
    if (ext === 'png') contentType = 'image/png';
    else if (ext === 'gif') contentType = 'image/gif';
    else if (ext === 'webp') contentType = 'image/webp';
    else contentType = 'image/jpeg';
  } else if (type === 'video') {
    contentType = 'video/mp4';
  } else {
    contentType = 'application/octet-stream';
  }

  const result = await FileSystem.uploadAsync(uploadUrl, uri, {
    httpMethod: 'POST',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: {
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      apikey: SUPABASE_ANON_KEY,
      'Content-Type': contentType,
      'x-upsert': 'true',
      'Cache-Control': 'no-cache',
    },
  });

  if (result.status >= 400) {
    throw new Error(`Upload failed: HTTP ${result.status} — ${result.body || ''}`);
  }

  return publicUrl;
}
