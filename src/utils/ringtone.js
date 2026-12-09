import { Audio } from 'expo-av';
import AsyncStorage from '@react-native-async-storage/async-storage';

const TONE_URLS = {
  Default: 'https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3',
  Chime: 'https://assets.mixkit.co/active_storage/sfx/2868/2868-preview.mp3',
  Bell: 'https://assets.mixkit.co/active_storage/sfx/2865/2865-preview.mp3',
  Ping: 'https://assets.mixkit.co/active_storage/sfx/2866/2866-preview.mp3',
  Silent: null,
};

let _soundObj = null;

export async function playRingtone() {
  await stopRingtone();
  try {
    const saved = await AsyncStorage.getItem('ringtone');
    const tone = saved || 'Default';
    const url = TONE_URLS[tone];
    if (!url) return; // Silent
    await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, staysActiveInBackground: true });
    const { sound } = await Audio.Sound.createAsync({ uri: url }, { shouldPlay: true, isLooping: true });
    _soundObj = sound;
  } catch (err) {
    console.warn('[ringtone] play error:', err?.message);
  }
}

export async function stopRingtone() {
  if (_soundObj) {
    try {
      await _soundObj.stopAsync();
      await _soundObj.unloadAsync();
    } catch (_) {}
    _soundObj = null;
  }
}
