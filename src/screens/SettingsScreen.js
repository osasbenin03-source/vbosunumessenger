import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, StatusBar, Alert,
  ScrollView, TextInput, Switch, Modal, FlatList,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Audio } from 'expo-av';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { signOut, updateUserProfile } from '../services/authService';
import { useAuth } from '../hooks/useAuth';
import { RINGTONE_OPTIONS } from '../services/ringtone';
import { useLanguage } from '../i18n/LanguageContext';
import translations from '../i18n/translations';

const APP_VERSION = '1.0.0';

// Notification tones — shorter alert sounds
const NOTIFICATION_TONE_OPTIONS = [
  { label: 'Default Ping', value: 'default_ping', url: 'https://assets.mixkit.co/active_storage/sfx/2866/2866-preview.mp3' },
  { label: 'Chime', value: 'chime', url: 'https://assets.mixkit.co/active_storage/sfx/2868/2868-preview.mp3' },
  { label: 'Soft Bell', value: 'soft_bell', url: 'https://assets.mixkit.co/active_storage/sfx/2864/2864-preview.mp3' },
  { label: 'Pop', value: 'pop', url: 'https://assets.mixkit.co/active_storage/sfx/2863/2863-preview.mp3' },
  { label: 'Alert', value: 'alert', url: 'https://assets.mixkit.co/active_storage/sfx/2867/2867-preview.mp3' },
  { label: 'Silent', value: 'silent', url: null },
];

export default function SettingsScreen({ navigation }) {
  const { user } = useAuth();
  const { selectedLanguage, setLanguage } = useLanguage();
  const LANGUAGE_LIST = Object.entries(translations).map(([code, val]) => ({
    code, name: val.name, region: val.region || '',
  }));
  const [showLangPicker, setShowLangPicker] = useState(false);
  const [langSearch, setLangSearch] = useState('');
  const filteredLangs = langSearch
    ? LANGUAGE_LIST.filter(l =>
        l.name.toLowerCase().includes(langSearch.toLowerCase()) ||
        l.region.toLowerCase().includes(langSearch.toLowerCase()))
    : LANGUAGE_LIST;
  const currentLangName = translations[selectedLanguage]?.name || 'English';

  // Profile
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber || '');
  const [editName, setEditName] = useState(false);
  const [newName, setNewName] = useState('');

  // Notification toggles
  const [notifMessages, setNotifMessages] = useState(true);
  const [notifCalls, setNotifCalls] = useState(true);

  // Ringtone & notification tone
  const [ringtone, setRingtone] = useState('classic_ring');
  const [notificationTone, setNotificationTone] = useState('default_ping');
  const [showRingtonePicker, setShowRingtonePicker] = useState(false);
  const [showNotifTonePicker, setShowNotifTonePicker] = useState(false);
  const [previewSound, setPreviewSound] = useState(null);

  // Privacy
  const [readReceipts, setReadReceipts] = useState(true);

  useEffect(() => {
    loadSettings();
    loadProfileFromFirestore();
  }, []);

  async function loadSettings() {
    try {
      const [nm, nc, rt, nt, rr] = await Promise.all([
        AsyncStorage.getItem('notificationsMessages'),
        AsyncStorage.getItem('notificationsCalls'),
        AsyncStorage.getItem('ringtone'),
        AsyncStorage.getItem('notificationTone'),
        AsyncStorage.getItem('readReceipts'),
      ]);
      if (nm !== null) setNotifMessages(nm !== 'false');
      if (nc !== null) setNotifCalls(nc !== 'false');
      if (rt) setRingtone(rt);
      if (nt) setNotificationTone(nt);
      if (rr !== null) setReadReceipts(rr !== 'false');
    } catch (_) {}
  }

  async function loadProfileFromFirestore() {
    if (!user?.uid) return;
    try {
      const snap = await getDoc(doc(db, 'users', user.uid));
      if (snap.exists()) {
        const data = snap.data();
        if (data.displayName) setDisplayName(data.displayName);
        if (data.phoneNumber) setPhoneNumber(data.phoneNumber);
      }
    } catch (_) {}
  }

  // ── Notification toggles ──────────────────────────────────────────────────

  async function toggleNotifMessages(value) {
    setNotifMessages(value);
    await AsyncStorage.setItem('notificationsMessages', value ? 'true' : 'false').catch(() => {});
  }

  async function toggleNotifCalls(value) {
    setNotifCalls(value);
    await AsyncStorage.setItem('notificationsCalls', value ? 'true' : 'false').catch(() => {});
  }

  // ── Privacy ───────────────────────────────────────────────────────────────

  async function toggleReadReceipts(value) {
    setReadReceipts(value);
    await AsyncStorage.setItem('readReceipts', value ? 'true' : 'false').catch(() => {});
  }

  // ── Tone preview ──────────────────────────────────────────────────────────

  async function stopPreview() {
    if (previewSound) {
      try { await previewSound.stopAsync(); await previewSound.unloadAsync(); } catch (_) {}
      setPreviewSound(null);
    }
  }

  async function previewTone(url) {
    await stopPreview();
    if (!url) return;
    try {
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
      const { sound } = await Audio.Sound.createAsync({ uri: url }, { shouldPlay: true });
      setPreviewSound(sound);
      sound.setOnPlaybackStatusUpdate(status => {
        if (status.didJustFinish) {
          sound.unloadAsync().catch(() => {});
          setPreviewSound(null);
        }
      });
    } catch (err) {
      console.warn('[tones] preview error:', err?.message);
    }
  }

  async function selectRingtone(tone) {
    setRingtone(tone.value);
    await AsyncStorage.setItem('ringtone', tone.value).catch(() => {});
    await previewTone(tone.url);
  }

  async function selectNotificationTone(tone) {
    setNotificationTone(tone.value);
    await AsyncStorage.setItem('notificationTone', tone.value).catch(() => {});
    await previewTone(tone.url);
  }

  // ── Profile ───────────────────────────────────────────────────────────────

  async function handleSaveName() {
    if (!newName.trim()) return;
    try {
      await updateUserProfile({ displayName: newName.trim() });
      setDisplayName(newName.trim());
      setEditName(false);
    } catch (err) {
      Alert.alert('Error', 'Could not update name');
    }
  }

  // ── Sign out ──────────────────────────────────────────────────────────────

  async function handleSignOut() {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out', style: 'destructive', onPress: async () => {
          try { await signOut(); } catch (_) {}
        },
      },
    ]);
  }

  // ── Tone picker modal ─────────────────────────────────────────────────────

  function TonePicker({ visible, onClose, options, selectedValue, onSelect, title }) {
    return (
      <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{title}</Text>
              <TouchableOpacity onPress={() => { stopPreview(); onClose(); }}>
                <Ionicons name="close" size={24} color="#8E8E8E" />
              </TouchableOpacity>
            </View>
            {options.map(tone => (
              <TouchableOpacity
                key={tone.value}
                style={styles.toneRow}
                onPress={() => onSelect(tone)}
              >
                <Text style={[styles.toneName, selectedValue === tone.value && styles.toneNameSelected]}>
                  {tone.label}
                </Text>
                {selectedValue === tone.value
                  ? <Ionicons name="checkmark-circle" size={22} color="#008751" />
                  : (
                    <TouchableOpacity onPress={() => previewTone(tone.url)}>
                      <Ionicons name="play-circle-outline" size={22} color="#888" />
                    </TouchableOpacity>
                  )
                }
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.doneBtn} onPress={() => { stopPreview(); onClose(); }}>
              <Text style={styles.doneBtnText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" backgroundColor="#008751" />
      <LinearGradient colors={['#008751', '#e8f5e9', '#008751']} style={styles.header}>
        <Text style={styles.headerTitle}>Settings</Text>
      </LinearGradient>

      <ScrollView>

        {/* ── PROFILE ─────────────────────────────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>PROFILE</Text>
          <View style={styles.profileCard}>
            <View style={styles.profileAvatar}>
              <Text style={styles.profileAvatarText}>
                {(displayName || '?').charAt(0).toUpperCase()}
              </Text>
            </View>
            <View style={styles.profileInfo}>
              {editName ? (
                <View style={styles.editRow}>
                  <TextInput
                    style={styles.nameInput}
                    value={newName}
                    onChangeText={setNewName}
                    autoFocus
                    placeholder="Your name"
                    placeholderTextColor="#aaa"
                  />
                  <TouchableOpacity onPress={handleSaveName}>
                    <Ionicons name="checkmark" size={24} color="#008751" />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setEditName(false)}>
                    <Ionicons name="close" size={24} color="#888" />
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.nameRow}>
                  <Text style={styles.profileName}>{displayName || 'Set your name'}</Text>
                  <TouchableOpacity
                    style={styles.editBtn}
                    onPress={() => { setNewName(displayName); setEditName(true); }}
                  >
                    <Ionicons name="pencil-outline" size={18} color="#008751" />
                    <Text style={styles.editBtnText}>Edit</Text>
                  </TouchableOpacity>
                </View>
              )}
              <Text style={styles.profilePhone}>{phoneNumber || ''}</Text>
            </View>
          </View>
        </View>

        {/* ── ACCOUNT ─────────────────────────────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ACCOUNT</Text>
          <View style={styles.row}>
            <Ionicons name="call-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowLabel}>Phone number</Text>
              <Text style={styles.rowSub}>{phoneNumber || 'Not set'}</Text>
            </View>
          </View>
          <TouchableOpacity style={styles.row} onPress={handleSignOut}>
            <Ionicons name="log-out-outline" size={22} color="#c62828" />
            <Text style={[styles.rowText, { color: '#c62828' }]}>Sign Out</Text>
          </TouchableOpacity>
        </View>

        {/* ── NOTIFICATIONS ───────────────────────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>NOTIFICATIONS</Text>
          <View style={styles.row}>
            <Ionicons name="chatbubble-outline" size={22} color="#666" />
            <Text style={styles.rowText}>Message notifications</Text>
            <Switch
              value={notifMessages}
              onValueChange={toggleNotifMessages}
              trackColor={{ false: '#ccc', true: '#008751' }}
              thumbColor="#fff"
            />
          </View>
          <View style={styles.row}>
            <Ionicons name="call-outline" size={22} color="#666" />
            <Text style={styles.rowText}>Call notifications</Text>
            <Switch
              value={notifCalls}
              onValueChange={toggleNotifCalls}
              trackColor={{ false: '#ccc', true: '#008751' }}
              thumbColor="#fff"
            />
          </View>
        </View>

        {/* ── RINGTONE & SOUNDS ────────────────────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>RINGTONE &amp; SOUNDS</Text>
          <TouchableOpacity style={styles.row} onPress={() => setShowRingtonePicker(true)}>
            <Ionicons name="call-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowText}>Incoming call ringtone</Text>
              <Text style={styles.rowSub}>{RINGTONE_OPTIONS.find(r => r.value === ringtone)?.label || ringtone}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#ccc" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={() => setShowNotifTonePicker(true)}>
            <Ionicons name="notifications-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowText}>Message notification tone</Text>
              <Text style={styles.rowSub}>{NOTIFICATION_TONE_OPTIONS.find(r => r.value === notificationTone)?.label || notificationTone}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#ccc" />
          </TouchableOpacity>
        </View>

        {/* ── LANGUAGE ────────────────────────────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>LANGUAGE</Text>
          <TouchableOpacity style={styles.row} onPress={() => setShowLangPicker(true)}>
            <Ionicons name="language-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowText}>App Language</Text>
              <Text style={styles.rowSub}>{currentLangName}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#ccc" />
          </TouchableOpacity>
        </View>

        {/* ── PRIVACY ─────────────────────────────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>PRIVACY</Text>
          <View style={styles.row}>
            <Ionicons name="checkmark-done-outline" size={22} color="#666" />
            <Text style={styles.rowText}>Read receipts</Text>
            <Switch
              value={readReceipts}
              onValueChange={toggleReadReceipts}
              trackColor={{ false: '#ccc', true: '#008751' }}
              thumbColor="#fff"
            />
          </View>
        </View>

        {/* ── ABOUT ───────────────────────────────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ABOUT</Text>
          <View style={styles.row}>
            <Ionicons name="information-circle-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowText}>HowFar Messenger</Text>
              <Text style={styles.rowSub}>Version {APP_VERSION} • by Obosa</Text>
            </View>
          </View>
        </View>

      </ScrollView>

      {/* Ringtone Picker */}
      <TonePicker
        visible={showRingtonePicker}
        onClose={() => setShowRingtonePicker(false)}
        options={RINGTONE_OPTIONS}
        selectedValue={ringtone}
        onSelect={selectRingtone}
        title="Incoming Call Ringtone"
      />

      {/* Notification Tone Picker */}
      <TonePicker
        visible={showNotifTonePicker}
        onClose={() => setShowNotifTonePicker(false)}
        options={NOTIFICATION_TONE_OPTIONS}
        selectedValue={notificationTone}
        onSelect={selectNotificationTone}
        title="Message Notification Tone"
      />

      <Modal visible={showLangPicker} animationType="slide" transparent onRequestClose={() => setShowLangPicker(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxHeight: '80%' }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select Language</Text>
              <TouchableOpacity onPress={() => { setLangSearch(''); setShowLangPicker(false); }}>
                <Ionicons name="close" size={24} color="#8E8E8E" />
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.langSearch}
              placeholder="Search language..."
              placeholderTextColor="#aaa"
              value={langSearch}
              onChangeText={setLangSearch}
            />
            <FlatList
              data={filteredLangs}
              keyExtractor={item => item.code}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.toneRow}
                  onPress={() => { setLanguage(item.code); setLangSearch(''); setShowLangPicker(false); }}
                >
                  <View style={{flex: 1}}>
                    <Text style={[styles.toneName, selectedLanguage === item.code && styles.toneNameSelected]}>{item.name}</Text>
                    {item.region ? <Text style={{fontSize: 12, color: '#8E8E8E'}}>{item.region}</Text> : null}
                  </View>
                  {selectedLanguage === item.code && <Ionicons name="checkmark-circle" size={22} color="#008751" />}
                </TouchableOpacity>
              )}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0D0D1A' },
  header: {
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 14,
    paddingHorizontal: 16,
  },
  headerTitle: { color: '#003d20', fontSize: 20, fontWeight: 'bold' },

  section: { backgroundColor: '#1A1A2E', marginBottom: 8, paddingTop: 8 },
  sectionTitle: {
    fontSize: 12, fontWeight: '700', color: '#00A86B',
    paddingHorizontal: 16, paddingBottom: 6, letterSpacing: 0.5,
  },

  profileCard: {
    flexDirection: 'row', alignItems: 'center',
    padding: 16, gap: 16,
  },
  profileAvatar: {
    width: 70, height: 70, borderRadius: 35,
    backgroundColor: '#00A86B',
    justifyContent: 'center', alignItems: 'center',
  },
  profileAvatarText: { color: '#fff', fontSize: 28, fontWeight: 'bold' },
  profileInfo: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  profileName: { fontSize: 18, fontWeight: 'bold', color: '#E8E8F0', flex: 1 },
  editBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  editBtnText: { fontSize: 14, color: '#00A86B' },
  profilePhone: { fontSize: 14, color: '#8888A0', marginTop: 4 },
  editRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nameInput: {
    flex: 1, borderBottomWidth: 1, borderBottomColor: '#00A86B',
    fontSize: 18, color: '#E8E8F0', paddingBottom: 4,
  },

  row: {
    flexDirection: 'row', alignItems: 'center',
    padding: 16, gap: 14,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
  },
  rowRight: { flex: 1 },
  rowText: { fontSize: 16, color: '#E8E8F0', flex: 1 },
  rowLabel: { fontSize: 16, color: '#E8E8F0' },
  rowSub: { fontSize: 12, color: '#8888A0', marginTop: 1 },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  modalBox: { backgroundColor: '#1A1A2E', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  modalHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16,
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8E8F0' },
  toneRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  toneName: { flex: 1, fontSize: 16, color: '#8888A0' },
  toneNameSelected: { color: '#00A86B', fontWeight: '700' },
  doneBtn: { backgroundColor: '#00A86B', borderRadius: 12, padding: 14, alignItems: 'center', marginTop: 16 },
  doneBtnText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  langSearch: {
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 8, fontSize: 15,
    color: '#E8E8F0', marginBottom: 12, backgroundColor: '#16213E',
  },
});
