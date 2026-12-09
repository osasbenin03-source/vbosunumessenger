import * as FileSystem from 'expo-file-system';
import Constants from 'expo-constants';

const SUPABASE_URL = Constants.expoConfig?.extra?.SUPABASE_URL || 'https://aosptzlgfwjrqmeizvif.supabase.co';
const SUPABASE_ANON_KEY = Constants.expoConfig?.extra?.SUPABASE_ANON_KEY || 'sb_publishable_xIfu2Udz2lhalstVc9a5BA_Qp72gP69';
const BUCKET = 'media';

export async function uploadMedia(uri, type, folder = 'general') {
  const ext = uri.split('.').pop()?.toLowerCase() || (type === 'audio' ? 'm4a' : type === 'image' ? 'jpg' : 'mp4');
  const filename = `${folder}/${Date.now()}.${ext}`;
  const uploadUrl = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${filename}`;
  const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${filename}`;

  const contentType = type === 'audio' ? 'audio/m4a' : type === 'image' ? 'image/jpeg' : type === 'video' ? 'video/mp4' : 'application/octet-stream';

  const result = await FileSystem.uploadAsync(uploadUrl, uri, {
    httpMethod: 'POST',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: {
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      apikey: SUPABASE_ANON_KEY,
      'Content-Type': contentType,
      'x-upsert': 'true',
    },
  });

  if (result.status >= 400) throw new Error(`Upload failed: ${result.status}`);
  return publicUrl;
}
