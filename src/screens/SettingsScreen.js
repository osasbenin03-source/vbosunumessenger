import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, StatusBar, Alert,
  ScrollView, TextInput, Modal, FlatList,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Audio } from 'expo-av';
import { signOut, updateUserProfile } from '../services/authService';
import { useAuth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { LANGUAGE_LIST } from '../i18n/translations';

const TONE_OPTIONS = [
  { label: 'Default', value: 'Default', url: 'https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3' },
  { label: 'Chime', value: 'Chime', url: 'https://assets.mixkit.co/active_storage/sfx/2868/2868-preview.mp3' },
  { label: 'Bell', value: 'Bell', url: 'https://assets.mixkit.co/active_storage/sfx/2865/2865-preview.mp3' },
  { label: 'Ping', value: 'Ping', url: 'https://assets.mixkit.co/active_storage/sfx/2866/2866-preview.mp3' },
  { label: 'Silent', value: 'Silent', url: null },
];

// Group languages by region for display
function groupByRegion(list) {
  const map = {};
  list.forEach(item => {
    if (!map[item.region]) map[item.region] = [];
    map[item.region].push(item);
  });
  return Object.entries(map).map(([region, items]) => ({ region, items }));
}

export default function SettingsScreen({ navigation }) {
  const { user } = useAuth();
  const { t, selectedLanguage, setLanguage } = useLanguage();
  const [editName, setEditName] = useState(false);
  const [newName, setNewName] = useState('');

  const [notifTone, setNotifTone] = useState('Default');
  const [ringtone, setRingtone] = useState('Default');
  const [showNotifPicker, setShowNotifPicker] = useState(false);
  const [showRingtonePicker, setShowRingtonePicker] = useState(false);
  const [showLangPicker, setShowLangPicker] = useState(false);
  const [previewSound, setPreviewSound] = useState(null);

  const langGroups = groupByRegion(LANGUAGE_LIST);

  useEffect(() => {
    AsyncStorage.getItem('notification_tone').then(v => { if (v) setNotifTone(v); }).catch(() => {});
    AsyncStorage.getItem('ringtone').then(v => { if (v) setRingtone(v); }).catch(() => {});
    return () => {
      if (previewSound) previewSound.unloadAsync().catch(() => {});
    };
  }, []);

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
        if (status.didJustFinish) { sound.unloadAsync().catch(() => {}); setPreviewSound(null); }
      });
    } catch (err) {
      console.warn('[tones] preview error:', err?.message);
    }
  }

  async function selectNotifTone(tone) {
    setNotifTone(tone.value);
    await AsyncStorage.setItem('notification_tone', tone.value).catch(() => {});
    await previewTone(tone.url);
  }

  async function selectRingtone(tone) {
    setRingtone(tone.value);
    await AsyncStorage.setItem('ringtone', tone.value).catch(() => {});
    await previewTone(tone.url);
  }

  async function handleSignOut() {
    Alert.alert(t('signOut'), t('signOutConfirm'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('signOut'), style: 'destructive', onPress: async () => {
        try { await signOut(); } catch (_) {}
      }},
    ]);
  }

  async function handleSaveName() {
    if (!newName.trim()) return;
    try {
      await updateUserProfile({ displayName: newName.trim() });
      setEditName(false);
    } catch (err) {
      Alert.alert('Error', 'Could not update name');
    }
  }

  function TonePicker({ visible, onClose, selectedValue, onSelect, title }) {
    return (
      <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{title}</Text>
              <TouchableOpacity onPress={() => { stopPreview(); onClose(); }}>
                <Ionicons name="close" size={24} color="#333" />
              </TouchableOpacity>
            </View>
            {TONE_OPTIONS.map(tone => (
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
                  : <TouchableOpacity onPress={() => previewTone(tone.url)}>
                      <Ionicons name="play-circle-outline" size={22} color="#888" />
                    </TouchableOpacity>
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
      <StatusBar barStyle="light-content" backgroundColor="#005c38" />
      <LinearGradient colors={['#008751', '#005c38']} style={styles.header}>
        <Text style={styles.headerTitle}>{t('settings')}</Text>
      </LinearGradient>

      <ScrollView>
        {/* Profile */}
        <View style={styles.profileCard}>
          <View style={styles.profileAvatar}>
            <Text style={styles.profileAvatarText}>{(user?.displayName || '?').charAt(0).toUpperCase()}</Text>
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
                />
                <TouchableOpacity onPress={handleSaveName}>
                  <Ionicons name="checkmark" size={24} color="#008751" />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setEditName(false)}>
                  <Ionicons name="close" size={24} color="#888" />
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity onPress={() => { setNewName(user?.displayName || ''); setEditName(true); }}>
                <Text style={styles.profileName}>{user?.displayName || 'Set your name'}</Text>
              </TouchableOpacity>
            )}
            <Text style={styles.profilePhone}>{user?.phoneNumber || ''}</Text>
          </View>
        </View>

        {/* Notifications */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>NOTIFICATIONS</Text>
          <TouchableOpacity style={styles.row} onPress={() => setShowNotifPicker(true)}>
            <Ionicons name="notifications-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowText}>{t('notificationTone')}</Text>
              <Text style={styles.rowSub}>{notifTone}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#ccc" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={() => setShowRingtonePicker(true)}>
            <Ionicons name="call-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowText}>{t('ringtone')}</Text>
              <Text style={styles.rowSub}>{ringtone}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#ccc" />
          </TouchableOpacity>
        </View>

        {/* Language */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>APP LANGUAGE</Text>
          <TouchableOpacity style={styles.row} onPress={() => setShowLangPicker(true)}>
            <Ionicons name="language-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowText}>{t('language')}</Text>
              <Text style={styles.rowSub}>{LANGUAGE_LIST.find(l => l.code === selectedLanguage)?.name || 'English'}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#ccc" />
          </TouchableOpacity>
        </View>

        {/* Account */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('account').toUpperCase()}</Text>
          <TouchableOpacity style={styles.row} onPress={handleSignOut}>
            <Ionicons name="log-out-outline" size={22} color="#c62828" />
            <Text style={[styles.rowText, { color: '#c62828' }]}>{t('signOut')}</Text>
          </TouchableOpacity>
        </View>

        {/* About */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('about').toUpperCase()}</Text>
          <View style={styles.row}>
            <Ionicons name="information-circle-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowText}>HowFar Messenger</Text>
              <Text style={styles.rowSub}>by Obosa • {t('version')}</Text>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Notification Tone Picker */}
      <TonePicker
        visible={showNotifPicker}
        onClose={() => setShowNotifPicker(false)}
        selectedValue={notifTone}
        onSelect={selectNotifTone}
        title={t('notificationTone')}
      />

      {/* Ringtone Picker */}
      <TonePicker
        visible={showRingtonePicker}
        onClose={() => setShowRingtonePicker(false)}
        selectedValue={ringtone}
        onSelect={selectRingtone}
        title={t('ringtone')}
      />

      {/* Language Picker */}
      <Modal visible={showLangPicker} animationType="slide" transparent onRequestClose={() => setShowLangPicker(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxHeight: '85%' }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{t('selectLanguage')}</Text>
              <TouchableOpacity onPress={() => setShowLangPicker(false)}>
                <Ionicons name="close" size={24} color="#333" />
              </TouchableOpacity>
            </View>
            <FlatList
              data={langGroups}
              keyExtractor={g => g.region}
              renderItem={({ item: group }) => (
                <View>
                  <Text style={styles.regionHeader}>{group.region}</Text>
                  {group.items.map(lang => (
                    <TouchableOpacity
                      key={lang.code}
                      style={styles.langRow}
                      onPress={() => { setLanguage(lang.code); setShowLangPicker(false); }}
                    >
                      <Text style={[styles.langName, selectedLanguage === lang.code && styles.langNameSelected]}>
                        {lang.name}
                      </Text>
                      {selectedLanguage === lang.code && (
                        <Ionicons name="checkmark-circle" size={20} color="#008751" />
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f5f5f5' },
  header: { paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 14, paddingHorizontal: 16 },
  headerTitle: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  profileCard: { backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', padding: 20, gap: 16, marginBottom: 8 },
  profileAvatar: { width: 70, height: 70, borderRadius: 35, backgroundColor: '#008751', justifyContent: 'center', alignItems: 'center' },
  profileAvatarText: { color: '#fff', fontSize: 28, fontWeight: 'bold' },
  profileInfo: { flex: 1 },
  profileName: { fontSize: 18, fontWeight: 'bold', color: '#1a1a1a' },
  profilePhone: { fontSize: 14, color: '#666', marginTop: 4 },
  editRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nameInput: { flex: 1, borderBottomWidth: 1, borderBottomColor: '#008751', fontSize: 18, color: '#1a1a1a', paddingBottom: 4 },
  section: { backgroundColor: '#fff', marginBottom: 8, paddingTop: 8 },
  sectionTitle: { fontSize: 12, fontWeight: '700', color: '#008751', paddingHorizontal: 16, paddingBottom: 6, letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', padding: 16, gap: 14, borderTopWidth: 1, borderTopColor: '#f0f0f0' },
  rowText: { fontSize: 16, color: '#1a1a1a', flex: 1 },
  rowSub: { fontSize: 12, color: '#888' },
  rowRight: { flex: 1 },
  // Modal styles
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalBox: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#1a1a1a' },
  toneRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#f0f0f0' },
  toneName: { flex: 1, fontSize: 16, color: '#333' },
  toneNameSelected: { color: '#008751', fontWeight: '700' },
  doneBtn: { backgroundColor: '#008751', borderRadius: 12, padding: 14, alignItems: 'center', marginTop: 16 },
  doneBtnText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  regionHeader: { fontSize: 12, fontWeight: '700', color: '#008751', paddingHorizontal: 4, paddingTop: 14, paddingBottom: 4, letterSpacing: 0.5 },
  langRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f5f5f5' },
  langName: { flex: 1, fontSize: 15, color: '#333' },
  langNameSelected: { color: '#008751', fontWeight: '700' },
});
