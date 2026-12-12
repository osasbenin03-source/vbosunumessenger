import { Audio } from 'expo-av';

let _sound = null;
let _ringbackInterval = null;

export const RINGTONE_OPTIONS = [
  { label: 'Classic Bell',      value: 'classic_ring',  url: 'https://assets.mixkit.co/active_storage/sfx/2309/2309-preview.mp3' },
  { label: 'Old Phone',         value: 'old_telephone', url: 'https://assets.mixkit.co/active_storage/sfx/2306/2306-preview.mp3' },
  { label: 'Marimba',           value: 'marimba',       url: 'https://assets.mixkit.co/active_storage/sfx/2316/2316-preview.mp3' },
  { label: 'Morning Chime',     value: 'chime',         url: 'https://assets.mixkit.co/active_storage/sfx/2868/2868-preview.mp3' },
  { label: 'Bell Tower',        value: 'bell_tower',    url: 'https://assets.mixkit.co/active_storage/sfx/2865/2865-preview.mp3' },
  { label: 'Digital',          value: 'digital_buzz',  url: 'https://assets.mixkit.co/active_storage/sfx/2863/2863-preview.mp3' },
  { label: 'Retro',             value: 'retro_game',    url: 'https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3' },
  { label: 'Sci-Fi',            value: 'scifi_alert',   url: 'https://assets.mixkit.co/active_storage/sfx/2867/2867-preview.mp3' },
  { label: 'Soft Bells',        value: 'soft_bells',    url: 'https://assets.mixkit.co/active_storage/sfx/2864/2864-preview.mp3' },
  { label: 'Upbeat',            value: 'upbeat',        url: 'https://assets.mixkit.co/active_storage/sfx/2870/2870-preview.mp3' },
  { label: 'Piano',             value: 'piano',         url: 'https://assets.mixkit.co/active_storage/sfx/2315/2315-preview.mp3' },
  { label: 'Acoustic Guitar',   value: 'guitar',        url: 'https://assets.mixkit.co/active_storage/sfx/2317/2317-preview.mp3' },
  { label: 'Breeze',            value: 'breeze',        url: 'https://assets.mixkit.co/active_storage/sfx/2871/2871-preview.mp3' },
  { label: 'Zen',               value: 'zen',           url: 'https://assets.mixkit.co/active_storage/sfx/2872/2872-preview.mp3' },
  { label: 'Silent',            value: 'silent',        url: null },
];

// Ringback tone played on the CALLER'S side while waiting for answer.
// A distinct pulse tone, different from the receiver ringtone.
export const RINGBACK_URL = 'https://assets.mixkit.co/active_storage/sfx/2309/2309-preview.mp3';

function urlForValue(value) {
  const match = RINGTONE_OPTIONS.find(r => r.value === value);
  return match?.url || RINGTONE_OPTIONS[0].url;
}

export async function playRingtone(ringtoneName = 'classic_ring') {
  await stopRingtone();
  const url = urlForValue(ringtoneName);
  if (!url) return; // silent
  try {
    // Incoming ringtone plays through speaker (loud, so user hears it)
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      playThroughEarpieceAndroid: false,
      shouldDuckAndroid: false,
    });
    const { sound } = await Audio.Sound.createAsync(
      { uri: url },
      { shouldPlay: true, isLooping: true, volume: 1.0 }
    );
    _sound = sound;
  } catch (err) {
    console.warn('[ringtone] play error:', err?.message);
  }
}

// Ringback for the caller — plays through EARPIECE (quiet, like a real phone)
export async function playRingback() {
  await stopRingtone();
  _ringbackInterval = null;
  let playing = false;
  async function playOnce() {
    if (playing) return;
    playing = true;
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
        playThroughEarpieceAndroid: true,
        shouldDuckAndroid: false,
      });
      const { sound } = await Audio.Sound.createAsync(
        { uri: 'https://assets.mixkit.co/active_storage/sfx/2309/2309-preview.mp3' },
        { shouldPlay: true, isLooping: false, volume: 0.7 }
      );
      _sound = sound;
      sound.setOnPlaybackStatusUpdate(status => {
        if (status.didJustFinish) {
          sound.unloadAsync().catch(() => {});
          _sound = null;
          playing = false;
        }
      });
    } catch (_) { playing = false; }
  }
  playOnce();
  _ringbackInterval = setInterval(playOnce, 3200);
}

export async function stopRingtone() {
  if (_ringbackInterval) { clearInterval(_ringbackInterval); _ringbackInterval = null; }
  if (_sound) {
    try { await _sound.stopAsync(); await _sound.unloadAsync(); } catch (_) {}
    _sound = null;
  }
}
