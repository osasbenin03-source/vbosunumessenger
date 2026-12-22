import { Audio } from 'expo-av';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../config/firebase';

// Sentinel stored in AsyncStorage ("ringtone" / "notification_tone") meaning
// "use whatever sound the device plays by default" — no app-supplied file.
export const SYSTEM_DEFAULT = '__system_default__';

// Stored-selection shape for a user-uploaded tone: the Firestore document id
// under userTones/{uid}/tones. Keeping the id (not the Telegram file URL) in
// AsyncStorage avoids persisting the credential-bearing download URL; the URL
// is resolved from Firestore in memory at play time.
export const USER_TONE_PREFIX = 'usertone:';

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
    label: 'Vintage Telephone',
    value: 'vintage_telephone',
    url: 'https://assets.mixkit.co/active_storage/sfx/2344/2344-preview.mp3',
  },
  {
    label: 'Magic Chime',
    value: 'magic_chime',
    url: 'https://assets.mixkit.co/active_storage/sfx/2976/2976-preview.mp3',
  },
  {
    label: 'Office Ring',
    value: 'office_ring',
    url: 'https://assets.mixkit.co/active_storage/sfx/1359/1359-preview.mp3',
  },
  {
    label: 'Waiting Ring',
    value: 'waiting_ring',
    url: 'https://assets.mixkit.co/active_storage/sfx/1357/1357-preview.mp3',
  },
  {
    label: 'Toy Telephone',
    value: 'toy_telephone',
    url: 'https://assets.mixkit.co/active_storage/sfx/861/861-preview.mp3',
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

// Notification tones — shorter alert sounds (used for message notifications)
export const NOTIFICATION_TONE_OPTIONS = [
  { label: 'Default Ping', value: 'default_ping', url: 'https://assets.mixkit.co/active_storage/sfx/2866/2866-preview.mp3' },
  { label: 'Chime', value: 'chime', url: 'https://assets.mixkit.co/active_storage/sfx/2868/2868-preview.mp3' },
  { label: 'Soft Bell', value: 'soft_bell', url: 'https://assets.mixkit.co/active_storage/sfx/2864/2864-preview.mp3' },
  { label: 'Pop', value: 'pop', url: 'https://assets.mixkit.co/active_storage/sfx/2863/2863-preview.mp3' },
  { label: 'Alert', value: 'alert', url: 'https://assets.mixkit.co/active_storage/sfx/2867/2867-preview.mp3' },
  { label: 'Silent', value: 'silent', url: null },
];

// Caller ringback — the familiar North American "dun...dun" cadence.
// CC BY 3.0: Americanringback.wav by kwahmah_02, Freesound sound 249514.
export const RINGBACK_URL =
  'https://cdn.freesound.org/previews/249/249514_4486188-lq.mp3';

// A stored selection can be: a built-in ringtone key, a built-in notification
// tone key, a user-uploaded tone reference (`usertone:<docId>`), a
// user-uploaded tone URL (https://...), SYSTEM_DEFAULT, or 'silent'.
function optionForValue(value) {
  return RINGTONE_OPTIONS.find(r => r.value === value)
    || NOTIFICATION_TONE_OPTIONS.find(r => r.value === value)
    || null;
}

function urlForValue(value) {
  if (typeof value === 'string' && value.startsWith('https://')) return value;
  const match = optionForValue(value);
  return match?.url || RINGTONE_OPTIONS[0].url;
}

// Resolve a stored selection to a playable URL. User-uploaded tones are stored
// as `usertone:<docId>` references so no credential-bearing URL is persisted in
// AsyncStorage; the Firestore document is read here, in memory, at play time.
async function resolveToneUrl(value) {
  if (typeof value === 'string' && value.startsWith(USER_TONE_PREFIX)) {
    const toneId = value.slice(USER_TONE_PREFIX.length);
    const uid = auth?.currentUser?.uid;
    if (!toneId || !uid) return null;
    try {
      const snap = await getDoc(doc(db, 'userTones', uid, 'tones', toneId));
      const url = snap.exists() ? snap.data()?.url : null;
      return typeof url === 'string' && url.startsWith('https://') ? url : null;
    } catch (err) {
      console.warn('[ringtone] tone resolve error:', err?.message);
      return null;
    }
  }
  return urlForValue(value);
}

// Human-readable name for a stored selection (used as the settings subtitle).
export function toneLabelFor(value) {
  if (!value || value === SYSTEM_DEFAULT) return 'Device default';
  const match = optionForValue(value);
  if (match) return match.label;
  return 'Custom tone';
}

// Device-default tier. expo-av cannot read the OS ringtone picker's URI, so
// the system default is expressed as "let the platform's default sound play":
// expo-av's default sound behaviour. getSystemRingtoneUri() therefore reports
// null and useSystemRingtone() only configures background playback before
// handing off to the default behaviour below.
export function getSystemRingtoneUri() {
  return null;
}

export async function playSystemDefaultRingtone() {
  await stopRingtone();
  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      playThroughEarpieceAndroid: false,
      shouldDuckAndroid: false,
      staysActiveInBackground: true, // keep playing when the app is backgrounded
    });
  } catch (err) {
    console.warn('[ringtone] audio mode error:', err?.message);
  }
}

// Public name required by the tone settings contract; the internal
// `playSystemDefaultRingtone` alias keeps lint's hook rules happy.
export const useSystemRingtone = playSystemDefaultRingtone;

// Play a stored selection once (non-looping) — used for message notification
// tones and previews. Handles built-in keys, user-uploaded tone references,
// custom https URLs and 'silent'.
// Uses a SEPARATE sound handle (_toneSound) so it never interrupts an active
// incoming-call ring stored in _sound.
let _toneSound = null;

export async function playToneOnce(value) {
  // Stop any previous one-shot but leave the call ringtone (_sound) untouched
  if (_toneSound) {
    try { await _toneSound.stopAsync(); } catch (_) {}
    try { await _toneSound.unloadAsync(); } catch (_) {}
    _toneSound = null;
  }
  if (!value || value === SYSTEM_DEFAULT) return;
  const url = await resolveToneUrl(value);
  if (!url) return; // silent or unresolvable uploaded tone
  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      playThroughEarpieceAndroid: false,
      shouldDuckAndroid: false,
    });
    const { sound } = await Audio.Sound.createAsync(
      { uri: url },
      { shouldPlay: true, isLooping: false, volume: 1.0 }
    );
    _toneSound = sound;
    sound.setOnPlaybackStatusUpdate(status => {
      if (status.didJustFinish) {
        sound.unloadAsync().catch(() => {});
        if (_toneSound === sound) _toneSound = null;
      }
    });
  } catch (err) {
    console.warn('[ringtone] tone play error:', err?.message);
  }
}

export async function playRingtone(ringtoneName = 'classic_ring') {
  await stopRingtone();
  let url;
  if (ringtoneName === SYSTEM_DEFAULT) {
    // Device default: configure background playback, then fall back to the
    // bundled ring for the in-app looping ring. expo-av on SDK 50 cannot load
    // the OS ringtone file itself, so without this the callee's CallScreen
    // would ring silently for the whole incoming-call window; background and
    // killed-app ringing is covered by the `calls` channel's default sound.
    await playSystemDefaultRingtone();
    url = RINGTONE_OPTIONS[0].url;
  } else {
    url = await resolveToneUrl(ringtoneName);
  }
  if (!url) return; // silent
  try {
    // Incoming ringtone plays through speaker (loud, so user hears it)
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      playThroughEarpieceAndroid: false,
      shouldDuckAndroid: false,
      staysActiveInBackground: true, // keep ringing when the app is backgrounded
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
        { uri: RINGBACK_URL },
        { shouldPlay: true, isLooping: false, volume: 0.84 }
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
