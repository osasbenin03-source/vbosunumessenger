import { Audio } from 'expo-av';

let _sound = null;

const RINGTONE_URLS = {
  Default: 'https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3',
  Chime: 'https://assets.mixkit.co/active_storage/sfx/2868/2868-preview.mp3',
  Bell: 'https://assets.mixkit.co/active_storage/sfx/2865/2865-preview.mp3',
  Ping: 'https://assets.mixkit.co/active_storage/sfx/2866/2866-preview.mp3',
};

export async function playRingtone(ringtoneName = 'Default') {
  await stopRingtone();
  const url = RINGTONE_URLS[ringtoneName] || RINGTONE_URLS.Default;
  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      playThroughEarpieceAndroid: false,
    });
    const { sound } = await Audio.Sound.createAsync(
      { uri: url },
      { shouldPlay: true, isLooping: true }
    );
    _sound = sound;
  } catch (err) {
    console.warn('[ringtone] play error:', err?.message);
  }
}

export async function stopRingtone() {
  if (_sound) {
    try {
      await _sound.stopAsync();
      await _sound.unloadAsync();
    } catch (_) {}
    _sound = null;
  }
}
