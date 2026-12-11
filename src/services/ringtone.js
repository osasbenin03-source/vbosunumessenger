import { Audio } from 'expo-av';

let _sound = null;

// 10 real phone ringtones — all Mixkit royalty-free, no attribution required.
// IDs verified to return audio/mpeg from assets.mixkit.co CDN.
export const RINGTONE_OPTIONS = [
  {
    label: 'Classic Ring',
    value: 'classic_ring',
    url: 'https://assets.mixkit.co/active_storage/sfx/2309/2309-preview.mp3',
  },
  {
    label: 'Marimba',
    value: 'marimba',
    url: 'https://assets.mixkit.co/active_storage/sfx/2316/2316-preview.mp3',
  },
  {
    label: 'Retro Game',
    value: 'retro_game',
    url: 'https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3',
  },
  {
    label: 'Chime',
    value: 'chime',
    url: 'https://assets.mixkit.co/active_storage/sfx/2868/2868-preview.mp3',
  },
  {
    label: 'Bell Tower',
    value: 'bell_tower',
    url: 'https://assets.mixkit.co/active_storage/sfx/2865/2865-preview.mp3',
  },
  {
    label: 'Ping',
    value: 'ping',
    url: 'https://assets.mixkit.co/active_storage/sfx/2866/2866-preview.mp3',
  },
  {
    label: 'Sci-Fi Alert',
    value: 'scifi_alert',
    url: 'https://assets.mixkit.co/active_storage/sfx/2867/2867-preview.mp3',
  },
  {
    label: 'Digital Buzz',
    value: 'digital_buzz',
    url: 'https://assets.mixkit.co/active_storage/sfx/2863/2863-preview.mp3',
  },
  {
    label: 'Soft Bells',
    value: 'soft_bells',
    url: 'https://assets.mixkit.co/active_storage/sfx/2864/2864-preview.mp3',
  },
  {
    label: 'Upbeat',
    value: 'upbeat',
    url: 'https://assets.mixkit.co/active_storage/sfx/2870/2870-preview.mp3',
  },
  {
    label: 'Silent',
    value: 'silent',
    url: null,
  },
];

// Ringback tone played on the CALLER'S side while waiting for answer.
// A distinct pulse tone, different from the receiver ringtone.
export const RINGBACK_URL = 'https://assets.mixkit.co/active_storage/sfx/2358/2358-preview.mp3';

function urlForValue(value) {
  const match = RINGTONE_OPTIONS.find(r => r.value === value);
  return match?.url || RINGTONE_OPTIONS[0].url;
}

export async function playRingtone(ringtoneName = 'classic_ring') {
  await stopRingtone();
  const url = urlForValue(ringtoneName);
  if (!url) return; // silent
  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      playThroughEarpieceAndroid: false, // play through speaker for incoming ring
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

// Ringback for the caller — plays until call is answered or ended
export async function playRingback() {
  await stopRingtone();
  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      playThroughEarpieceAndroid: false,
    });
    const { sound } = await Audio.Sound.createAsync(
      { uri: RINGBACK_URL },
      { shouldPlay: true, isLooping: true, volume: 1.0 }
    );
    _sound = sound;
  } catch (err) {
    console.warn('[ringback] play error, using silent fallback:', err?.message);
    // Fallback: attempt a silent no-op (no audio generated)
    try {
      // No 440Hz tone generation available in expo-av without an audio file;
      // log and continue silently so the call still connects
      console.warn('[ringback] fallback: no audio will play during ringback');
    } catch (_) {}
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
