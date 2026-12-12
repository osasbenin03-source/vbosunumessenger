import { Audio } from 'expo-av';

let _sound = null;
let _ringbackInterval = null;

// Proper phone ringtones — real looping ring tones, not notification pings
// Sources: freesound.org (CC Attribution) and mixkit.co (royalty-free)
// All are mature, full phone ringtone sounds suitable for incoming calls
export const RINGTONE_OPTIONS = [
  {
    // Classic British landline double-ring — the most recognizable phone ring
    label: 'Classic Ring',
    value: 'classic_ring',
    url: 'https://cdn.freesound.org/previews/144/144236_37876-lq.mp3',
  },
  {
    // Old Panasonic cordless phone ring — warm and recognizable
    label: 'Cordless Phone',
    value: 'cordless',
    url: 'https://cdn.freesound.org/previews/700/700072_2345688-lq.mp3',
  },
  {
    // Classic mobile phone ring (Nokia-style)
    label: 'Mobile Classic',
    value: 'mobile_classic',
    url: 'https://assets.mixkit.co/active_storage/sfx/2309/2309-preview.mp3',
  },
  {
    // Old telephone bell — mechanical double bell ring
    label: 'Old Telephone Bell',
    value: 'old_telephone',
    url: 'https://assets.mixkit.co/active_storage/sfx/2306/2306-preview.mp3',
  },
  {
    // Marimba — the iconic Apple iPhone-style marimba ringtone
    label: 'Marimba',
    value: 'marimba',
    url: 'https://assets.mixkit.co/active_storage/sfx/2316/2316-preview.mp3',
  },
  {
    // Bell Tower — deep resonant church bell ring
    label: 'Bell Tower',
    value: 'bell_tower',
    url: 'https://assets.mixkit.co/active_storage/sfx/2865/2865-preview.mp3',
  },
  {
    // Digital ring — modern smartphone ring tone
    label: 'Digital Ring',
    value: 'digital',
    url: 'https://assets.mixkit.co/active_storage/sfx/2863/2863-preview.mp3',
  },
  {
    // Soft chime — gentle melodic ring
    label: 'Soft Chime',
    value: 'soft_chime',
    url: 'https://assets.mixkit.co/active_storage/sfx/2868/2868-preview.mp3',
  },
  {
    // Piano — elegant piano melody ring
    label: 'Piano',
    value: 'piano',
    url: 'https://assets.mixkit.co/active_storage/sfx/2315/2315-preview.mp3',
  },
  {
    // Acoustic guitar — warm strummed ring
    label: 'Acoustic Guitar',
    value: 'guitar',
    url: 'https://assets.mixkit.co/active_storage/sfx/2317/2317-preview.mp3',
  },
  {
    // Upbeat — lively melodic ring
    label: 'Upbeat',
    value: 'upbeat',
    url: 'https://assets.mixkit.co/active_storage/sfx/2870/2870-preview.mp3',
  },
  {
    // Soft bells — gentle bell melody
    label: 'Soft Bells',
    value: 'soft_bells',
    url: 'https://assets.mixkit.co/active_storage/sfx/2864/2864-preview.mp3',
  },
  {
    label: 'Silent',
    value: 'silent',
    url: null,
  },
];

// Ringback tone — the "dun...dun" sound the CALLER hears while waiting
// Using the classic British double-ring cadence
export const RINGBACK_URL = 'https://cdn.freesound.org/previews/144/144236_37876-lq.mp3';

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
