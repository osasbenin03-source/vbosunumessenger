import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, StatusBar, ScrollView, Alert, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Audio } from 'expo-av';
import * as DocumentPicker from 'expo-document-picker';
import {
  collection, onSnapshot, addDoc, deleteDoc, doc, serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { uploadMedia } from '../services/mediaService';
import {
  RINGTONE_OPTIONS, NOTIFICATION_TONE_OPTIONS, SYSTEM_DEFAULT, USER_TONE_PREFIX,
} from '../services/ringtone';

// Mode decides which setting this screen edits:
//   'ringtone'      → call ringtone (AsyncStorage key `ringtone`)
//   'notification'  → message notification tone (AsyncStorage key `notification_tone`)
export default function TonePickerScreen({ route, navigation }) {
  const mode = route?.params?.mode === 'notification' ? 'notification' : 'ringtone';
  const storageKey = mode === 'notification' ? 'notification_tone' : 'ringtone';
  const nameKey = `${storageKey}_name`;
  const builtInOptions = mode === 'notification' ? NOTIFICATION_TONE_OPTIONS : RINGTONE_OPTIONS;

  const [selected, setSelected] = useState(SYSTEM_DEFAULT);
  const [myTones, setMyTones] = useState([]);
  const [uploading, setUploading] = useState(false);
  const previewSoundRef = useRef(null);

  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(storageKey);
        if (saved) setSelected(saved);
      } catch (_) {}
    })();
  }, [storageKey]);

  // Live list of the user's uploaded tones (Firestore userTones/{uid}/tones)
  useEffect(() => {
    const uid = auth?.currentUser?.uid;
    if (!uid) {
      setMyTones([]);
      return undefined;
    }
    const unsub = onSnapshot(
      collection(db, 'userTones', uid, 'tones'),
      snap => setMyTones(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      err => {
        console.warn('[tones] listen error:', err?.message);
        setMyTones([]);
      }
    );
    return unsub;
  }, []);

  useEffect(() => () => { stopPreview(); }, []);

  // ── Preview ────────────────────────────────────────────────────────────────

  async function stopPreview() {
    const sound = previewSoundRef.current;
    previewSoundRef.current = null;
    if (sound) {
      try { await sound.stopAsync(); await sound.unloadAsync(); } catch (_) {}
    }
  }

  async function previewTone(value) {
    await stopPreview();
    if (!value || value === SYSTEM_DEFAULT) return; // no app file for device default
    let url = value;
    if (!value.startsWith('https://')) {
      const match = RINGTONE_OPTIONS.find(r => r.value === value)
        || NOTIFICATION_TONE_OPTIONS.find(r => r.value === value);
      url = match?.url;
    }
    if (!url) return; // silent
    try {
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
      const { sound } = await Audio.Sound.createAsync({ uri: url }, { shouldPlay: true });
      previewSoundRef.current = sound;
      sound.setOnPlaybackStatusUpdate(status => {
        if (status.didJustFinish) {
          sound.unloadAsync().catch(() => {});
          if (previewSoundRef.current === sound) previewSoundRef.current = null;
        }
      });
    } catch (err) {
      console.warn('[tones] preview error:', err?.message);
    }
  }

  // ── Upload a tone ──────────────────────────────────────────────────────────

  async function handleUploadTone() {
    const uid = auth?.currentUser?.uid;
    if (!uid) {
      Alert.alert('Sign in required', 'You must be signed in to upload tones.');
      return;
    }
    let picked;
    try {
      picked = await DocumentPicker.getDocumentAsync({
        type: 'audio/*',
        copyToCacheDirectory: true,
      });
    } catch (_) {
      return;
    }
    if (picked.canceled) return;
    const asset = picked.assets?.[0];
    const uri = asset?.uri || picked.uri;
    const name = asset?.name || picked.name || 'My tone';
    if (!uri) return;

    setUploading(true);
    try {
      // 'document' routes the file through Telegram's sendDocument branch in
      // mediaService, which preserves the original bytes/MIME — the 'audio'
      // branch forces sendVoice with audio/ogg and breaks mp3/m4a ringtones.
      const url = await uploadMedia(uri, 'document', 'tones', name);
      await addDoc(collection(db, 'userTones', uid, 'tones'), {
        name,
        url,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      Alert.alert('Upload failed', err?.message || 'Could not upload this tone.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteTone(tone) {
    const uid = auth?.currentUser?.uid;
    if (!uid) return;
    Alert.alert('Delete tone', `Delete "${tone.name}" from your tones?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          try {
            await deleteDoc(doc(db, 'userTones', uid, 'tones', tone.id));
            // If the deleted tone is the saved selection, rewrite the stored
            // key (and its _name sibling) to the sentinel right away — the Done
            // button is not guaranteed to run (the user may leave via the back
            // arrow), and a dangling selection would silence ringing entirely.
            const toneRef = USER_TONE_PREFIX + tone.id;
            let saved = null;
            try { saved = await AsyncStorage.getItem(storageKey); } catch (_) {}
            if (selected === tone.url || selected === toneRef
                || saved === tone.url || saved === toneRef) {
              setSelected(SYSTEM_DEFAULT);
              try {
                await AsyncStorage.setItem(storageKey, SYSTEM_DEFAULT);
                await AsyncStorage.removeItem(nameKey);
              } catch (_) {}
            }
          } catch (_) {
            Alert.alert('Error', 'Could not delete this tone.');
          }
        },
      },
    ]);
  }

  // ── Save selection ─────────────────────────────────────────────────────────

  async function handleDone() {
    await stopPreview();
    try {
      // Uploaded tones are stored as `usertone:<docId>` references rather than
      // the Telegram download URL, which embeds the bot token; ringtone.js
      // resolves the URL from Firestore in memory at play time.
      await AsyncStorage.setItem(storageKey, selected);
      if (selected.startsWith(USER_TONE_PREFIX)) {
        const match = myTones.find(t => USER_TONE_PREFIX + t.id === selected);
        await AsyncStorage.setItem(nameKey, match?.name || 'Custom tone');
      } else if (selected.startsWith('https://')) {
        const match = myTones.find(t => t.url === selected);
        await AsyncStorage.setItem(nameKey, match?.name || 'Custom tone');
      } else {
        await AsyncStorage.removeItem(nameKey);
      }
    } catch (_) {}
    navigation.goBack();
  }

  function selectRow(value, previewUrl) {
    setSelected(value);
    if (value !== SYSTEM_DEFAULT) previewTone(previewUrl || value);
  }

  // ── Rows ───────────────────────────────────────────────────────────────────

  function Radio({ checked }) {
    return (
      <Ionicons
        name={checked ? 'radio-button-on' : 'radio-button-off'}
        size={22}
        color={checked ? '#00A86B' : '#4a7fa5'}
      />
    );
  }

  function ToneRow({ label, checked, onPress, onPreview, onDelete }) {
    return (
      <View style={styles.toneRow}>
        <TouchableOpacity style={styles.toneSelect} onPress={onPress}>
          <Radio checked={checked} />
          <TouchableOpacity style={styles.toneTouch} onPress={onPress}>
            <Text style={[styles.toneName, checked && styles.toneNameSelected]} numberOfLines={1}>
              {label}
            </Text>
          </TouchableOpacity>
          {onPreview && (
            <TouchableOpacity onPress={onPreview} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="play-circle-outline" size={22} color="#4a7fa5" />
            </TouchableOpacity>
          )}
          {onDelete && (
            <TouchableOpacity onPress={onDelete} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="trash-outline" size={20} color="#c62828" />
            </TouchableOpacity>
          )}
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />

      <View style={styles.header}>
        <TouchableOpacity style={{ padding: 8 }} onPress={() => { stopPreview(); navigation.goBack(); }}>
          <Ionicons name="arrow-back" size={24} color="#E8F4F8" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          {mode === 'notification' ? 'Notification Sound' : 'Ringtone'}
        </Text>
        <TouchableOpacity style={styles.doneBtnHeader} onPress={handleDone}>
          <Text style={styles.doneBtnHeaderText}>Done</Text>
        </TouchableOpacity>
      </View>

      <ScrollView>
        {/* ── Section: Default ─────────────────────────────────────── */}
        <Text style={styles.sectionTitle}>Default</Text>
        <View style={styles.card}>
          <ToneRow
            label="Device default"
            checked={selected === SYSTEM_DEFAULT || !selected}
            onPress={() => setSelected(SYSTEM_DEFAULT)}
          />
        </View>

        {/* ── Section: HowFar tones ────────────────────────────────── */}
        <Text style={styles.sectionTitle}>HowFar tones</Text>
        <View style={styles.card}>
          {builtInOptions.map((tone, idx) => (
            <View key={tone.value}>
              <ToneRow
                label={tone.label}
                checked={selected === tone.value}
                onPress={() => selectRow(tone.value)}
                onPreview={tone.url ? () => previewTone(tone.url) : null}
              />
              {idx !== builtInOptions.length - 1 && <View style={styles.rowSep} />}
            </View>
          ))}
        </View>

        {/* ── Section: My tones ────────────────────────────────────── */}
        <Text style={styles.sectionTitle}>My tones</Text>
        <View style={styles.card}>
          {myTones.length === 0 && (
            <Text style={styles.emptyText}>
              No uploaded tones yet. Pick an audio file to use your own sound.
            </Text>
          )}
          {myTones.map((tone, idx) => (
            <View key={tone.id}>
              <ToneRow
                label={tone.name || 'My tone'}
                checked={selected === USER_TONE_PREFIX + tone.id || selected === tone.url}
                onPress={() => selectRow(USER_TONE_PREFIX + tone.id, tone.url)}
                onPreview={() => previewTone(tone.url)}
                onDelete={() => handleDeleteTone(tone)}
              />
              {idx !== myTones.length - 1 && <View style={styles.rowSep} />}
            </View>
          ))}
        </View>

        <TouchableOpacity
          style={[styles.uploadBtn, uploading && { opacity: 0.6 }]}
          onPress={handleUploadTone}
          disabled={uploading}
        >
          {uploading
            ? <ActivityIndicator color="#fff" />
            : <Ionicons name="cloud-upload-outline" size={20} color="#fff" />}
          <Text style={styles.uploadBtnText}>
            {uploading ? 'Uploading...' : 'Upload a tone'}
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },

  // Header (Midnight Blue)
  header: {
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 12,
    paddingHorizontal: 8,
    backgroundColor: '#0d1b2a',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: { color: '#E8F4F8', fontSize: 20, fontWeight: 'bold', flex: 1, marginLeft: 4 },
  doneBtnHeader: {
    backgroundColor: '#00A86B', borderRadius: 10,
    paddingHorizontal: 16, paddingVertical: 8, marginRight: 8,
  },
  doneBtnHeaderText: { color: '#fff', fontSize: 15, fontWeight: 'bold' },

  // Sections
  sectionTitle: {
    color: '#4a7fa5', fontSize: 13, fontWeight: '600',
    marginTop: 18, marginBottom: 6, marginHorizontal: 20,
    textTransform: 'uppercase', letterSpacing: 0.5,
  },
  card: {
    backgroundColor: '#1a2a3a',
    borderRadius: 12,
    marginHorizontal: 16,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  toneRow: { paddingVertical: 2 },
  toneSelect: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  toneTouch: { flex: 1 },
  toneName: { fontSize: 16, color: '#E8F4F8' },
  toneNameSelected: { color: '#00A86B', fontWeight: '700' },
  rowSep: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)' },
  emptyText: { fontSize: 13, color: '#4a7fa5', paddingVertical: 14 },

  // Upload
  uploadBtn: {
    backgroundColor: '#00A86B', borderRadius: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    marginHorizontal: 16, marginTop: 20, marginBottom: 32,
    paddingVertical: 14, gap: 8,
  },
  uploadBtnText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
});
