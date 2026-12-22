import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, StatusBar, Alert,
  ScrollView, TextInput, Switch, Modal, FlatList, Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { getStorage, ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import app, { db } from '../config/firebase';
import { signOut, updateUserProfile } from '../services/authService';
import { useAuth } from '../hooks/useAuth';
import { SYSTEM_DEFAULT, toneLabelFor } from '../services/ringtone';
import { useLanguage } from '../i18n/LanguageContext';
import translations from '../i18n/translations';
import { useTheme } from '../contexts/ThemeContext';

const storage = getStorage(app);
const APP_VERSION = '1.0.0';

export default function SettingsScreen({ navigation }) {
  const { user } = useAuth();
  const { selectedLanguage, setLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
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
  const [photoURL, setPhotoURL] = useState(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [editName, setEditName] = useState(false);
  const [newName, setNewName] = useState('');

  // About/bio
  const [about, setAbout] = useState('');
  const [editAbout, setEditAbout] = useState(false);
  const [newAbout, setNewAbout] = useState('');

  // Notification toggles
  const [notifMessages, setNotifMessages] = useState(true);
  const [notifCalls, setNotifCalls] = useState(true);

  // Ringtone & notification tone (full-screen TonePickerScreen owns selection)
  const [ringtone, setRingtone] = useState(SYSTEM_DEFAULT);
  const [notificationTone, setNotificationTone] = useState(SYSTEM_DEFAULT);
  const [ringtoneName, setRingtoneName] = useState(null);
  const [notificationToneName, setNotificationToneName] = useState(null);

  // Privacy
  const [readReceipts, setReadReceipts] = useState(true);

  // Font size
  const [fontSize, setFontSize] = useState(15);

  // Two-step verification
  const [showTwoStepModal, setShowTwoStepModal] = useState(false);
  const [twoStepPin, setTwoStepPin] = useState('');
  const [existingPin, setExistingPin] = useState(null);
  const [confirmPin, setConfirmPin] = useState('');
  const [pinStep, setPinStep] = useState('enter'); // 'enter' | 'confirm'

  useEffect(() => {
    loadSettings();
    loadProfileFromFirestore();
    // Tone selections can change on the TonePicker screen — refresh subtitles
    // whenever Settings comes back into focus.
    const unsubFocus = navigation.addListener('focus', loadToneSelections);
    return unsubFocus;
  }, [navigation]);

  async function loadSettings() {
    try {
      const [nm, nc, rr, fs] = await Promise.all([
        AsyncStorage.getItem('notificationsMessages'),
        AsyncStorage.getItem('notificationsCalls'),
        AsyncStorage.getItem('readReceipts'),
        AsyncStorage.getItem('fontSize'),
      ]);
      if (nm !== null) setNotifMessages(nm !== 'false');
      if (nc !== null) setNotifCalls(nc !== 'false');
      if (rr !== null) setReadReceipts(rr !== 'false');
      if (fs) setFontSize(parseInt(fs, 10));
      await loadToneSelections();
    } catch (_) {}
  }

  async function loadToneSelections() {
    try {
      const [rt, rtName, nt, ntLegacy, ntName] = await Promise.all([
        AsyncStorage.getItem('ringtone'),
        AsyncStorage.getItem('ringtone_name'),
        AsyncStorage.getItem('notification_tone'),
        AsyncStorage.getItem('notificationTone'), // legacy key
        AsyncStorage.getItem('notification_tone_name'),
      ]);
      setRingtone(rt || SYSTEM_DEFAULT);
      setRingtoneName(rtName || null);
      // Migrate the legacy `notificationTone` key (written by the old in-screen
      // picker) into `notification_tone` so the displayed choice is also the
      // tone that plays, then drop the legacy key.
      let ntValue = nt;
      if (!ntValue && ntLegacy) {
        ntValue = ntLegacy;
        try {
          await AsyncStorage.setItem('notification_tone', ntLegacy);
          await AsyncStorage.removeItem('notificationTone');
        } catch (_) {}
      }
      setNotificationTone(ntValue || SYSTEM_DEFAULT);
      setNotificationToneName(ntName || null);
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
        if (data.photoURL) setPhotoURL(data.photoURL);
        if (data.about) setAbout(data.about);
        if (data.twoStepPin) setExistingPin(data.twoStepPin);
      }
    } catch (_) {}
  }

  // ── Profile photo ─────────────────────────────────────────────────────────

  async function handlePickPhoto() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission needed', 'Allow photo library access to change your profile picture.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.8,
    });
    if (result.canceled) return;
    const uri = result.assets[0].uri;
    setUploadingPhoto(true);
    try {
      const response = await fetch(uri);
      const blob = await response.blob();
      const ref = storageRef(storage, `avatars/${user.uid}.jpg`);
      await uploadBytes(ref, blob);
      const url = await getDownloadURL(ref);
      await updateDoc(doc(db, 'users', user.uid), { photoURL: url });
      setPhotoURL(url);
    } catch (err) {
      Alert.alert('Upload failed', err.message || 'Could not update profile photo.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  // ── About/bio ─────────────────────────────────────────────────────────────

  async function handleSaveAbout() {
    if (!user?.uid) return;
    try {
      await updateDoc(doc(db, 'users', user.uid), { about: newAbout.trim() });
      setAbout(newAbout.trim());
      setEditAbout(false);
    } catch (err) {
      Alert.alert('Error', 'Could not update about.');
    }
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

  async function selectFontSize(size) {
    setFontSize(size);
    await AsyncStorage.setItem('fontSize', String(size)).catch(() => {});
  }

  // ── Two-step PIN ──────────────────────────────────────────────────────────

  function openTwoStepModal() {
    setTwoStepPin('');
    setConfirmPin('');
    setPinStep('enter');
    setShowTwoStepModal(true);
  }

  async function handleSavePin() {
    if (twoStepPin.length !== 6) {
      Alert.alert('Invalid PIN', 'PIN must be exactly 6 digits.');
      return;
    }
    if (pinStep === 'enter') {
      setConfirmPin('');
      setPinStep('confirm');
      return;
    }
    // confirm step
    if (confirmPin !== twoStepPin) {
      Alert.alert('PIN mismatch', 'PINs do not match. Please try again.');
      setTwoStepPin('');
      setConfirmPin('');
      setPinStep('enter');
      return;
    }
    try {
      await updateDoc(doc(db, 'users', user.uid), { twoStepPin });
      setExistingPin(twoStepPin);
      setShowTwoStepModal(false);
      Alert.alert('Success', 'Two-step verification PIN set.');
    } catch (err) {
      Alert.alert('Error', 'Could not save PIN.');
    }
  }

  // ── Profile name ──────────────────────────────────────────────────────────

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

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />

      {/* WhatsApp-style settings header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity style={{ padding: 8 }}>
            <Ionicons name="search-outline" size={22} color="#E8F4F8" />
          </TouchableOpacity>
          <TouchableOpacity
            style={{ padding: 8 }}
            onPress={() => { setNewName(displayName); setEditName(true); }}
          >
            <Ionicons name="pencil-outline" size={22} color="#E8F4F8" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView>

        {/* ── PROFILE (WhatsApp style: avatar left, name right) ─────── */}
        <TouchableOpacity
          style={styles.profileSection}
          onPress={() => { setNewName(displayName); setEditName(true); }}
          activeOpacity={0.85}
        >
          <TouchableOpacity style={styles.avatarWrapper} onPress={handlePickPhoto} disabled={uploadingPhoto}>
            {photoURL ? (
              <Image source={{ uri: photoURL }} style={styles.profileAvatarImg} />
            ) : (
              <View style={styles.profileAvatar}>
                <Text style={styles.profileAvatarText}>
                  {(displayName || '?').charAt(0).toUpperCase()}
                </Text>
              </View>
            )}
            <View style={styles.cameraOverlay}>
              <Ionicons name={uploadingPhoto ? 'hourglass-outline' : 'camera'} size={16} color="#fff" />
            </View>
          </TouchableOpacity>
          <View style={styles.profileInfo}>
            {editName ? (
              <View style={styles.editRow}>
                <TextInput
                  style={styles.nameInput}
                  value={newName}
                  onChangeText={setNewName}
                  autoFocus
                  placeholder="Your name"
                  placeholderTextColor="#4a7fa5"
                />
                <TouchableOpacity onPress={handleSaveName}>
                  <Ionicons name="checkmark" size={24} color="#00A86B" />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setEditName(false)}>
                  <Ionicons name="close" size={24} color="#4a7fa5" />
                </TouchableOpacity>
              </View>
            ) : (
              <Text style={styles.profileName}>{displayName || 'Set your name'}</Text>
            )}
            {editAbout ? (
              <View style={[styles.editRow, { marginTop: 6 }]}>
                <TextInput
                  style={[styles.nameInput, { fontSize: 14 }]}
                  value={newAbout}
                  onChangeText={setNewAbout}
                  autoFocus
                  placeholder="About"
                  placeholderTextColor="#4a7fa5"
                  maxLength={140}
                />
                <TouchableOpacity onPress={handleSaveAbout}>
                  <Ionicons name="checkmark" size={22} color="#00A86B" />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setEditAbout(false)}>
                  <Ionicons name="close" size={22} color="#4a7fa5" />
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                onPress={() => { setNewAbout(about); setEditAbout(true); }}
                style={{ marginTop: 4 }}
              >
                <Text style={styles.profileAbout} numberOfLines={2}>
                  {about || 'Tap to add about'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          <Ionicons name="chevron-forward" size={18} color="#4a7fa5" />
        </TouchableOpacity>

        {/* ── GROUP 1: Account + Privacy ─────────────────────────────── */}
        <View style={styles.settingsGroup}>
          <TouchableOpacity style={styles.settingsRow} onPress={openTwoStepModal}>
            <View style={[styles.settingsIcon, { backgroundColor: '#5c8de8' }]}>
              <Text style={{ fontSize: 18 }}>🔑</Text>
            </View>
            <View style={styles.settingsRowText}>
              <Text style={styles.settingsRowTitle}>Account</Text>
              <Text style={styles.settingsRowSub}>Security, change number</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#4a7fa5" />
          </TouchableOpacity>
          <View style={styles.groupSep} />
          <TouchableOpacity style={styles.settingsRow}>
            <View style={[styles.settingsIcon, { backgroundColor: '#5c8de8' }]}>
              <Text style={{ fontSize: 18 }}>🔒</Text>
            </View>
            <View style={styles.settingsRowText}>
              <Text style={styles.settingsRowTitle}>Privacy</Text>
              <Text style={styles.settingsRowSub}>Last seen, blocked contacts</Text>
            </View>
            <Switch
              value={readReceipts}
              onValueChange={toggleReadReceipts}
              trackColor={{ false: 'rgba(255,255,255,0.07)', true: '#00A86B' }}
              thumbColor="#fff"
            />
          </TouchableOpacity>
        </View>

        {/* ── GROUP 2: Notifications + Chats + Language ──────────────── */}
        <View style={styles.settingsGroup}>
          <View style={styles.settingsRow}>
            <View style={[styles.settingsIcon, { backgroundColor: '#e87c5c' }]}>
              <Text style={{ fontSize: 18 }}>🔔</Text>
            </View>
            <View style={styles.settingsRowText}>
              <Text style={styles.settingsRowTitle}>Notifications</Text>
              <Text style={styles.settingsRowSub}>Message, group, call tones</Text>
            </View>
            <Switch
              value={notifMessages}
              onValueChange={toggleNotifMessages}
              trackColor={{ false: 'rgba(255,255,255,0.07)', true: '#00A86B' }}
              thumbColor="#fff"
            />
          </View>
          <View style={styles.groupSep} />
          <TouchableOpacity
            style={styles.settingsRow}
            onPress={() => toggleTheme(theme.mode === 'dark' ? 'light' : 'dark')}
          >
            <View style={[styles.settingsIcon, { backgroundColor: '#5ce8c8' }]}>
              <Text style={{ fontSize: 18 }}>💬</Text>
            </View>
            <View style={styles.settingsRowText}>
              <Text style={styles.settingsRowTitle}>Chats</Text>
              <Text style={styles.settingsRowSub}>Theme, wallpaper, font size</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#4a7fa5" />
          </TouchableOpacity>
          <View style={styles.groupSep} />
          <TouchableOpacity style={styles.settingsRow} onPress={() => setShowLangPicker(true)}>
            <View style={[styles.settingsIcon, { backgroundColor: '#5c8de8' }]}>
              <Text style={{ fontSize: 18 }}>🌐</Text>
            </View>
            <View style={styles.settingsRowText}>
              <Text style={styles.settingsRowTitle}>Language</Text>
              <Text style={styles.settingsRowSub}>{currentLangName}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#4a7fa5" />
          </TouchableOpacity>
        </View>

        {/* ── GROUP 3: Calls + Ringtone ──────────────────────────────── */}
        <View style={styles.settingsGroup}>
          <View style={styles.settingsRow}>
            <View style={[styles.settingsIcon, { backgroundColor: '#00A86B' }]}>
              <Text style={{ fontSize: 18 }}>📞</Text>
            </View>
            <View style={styles.settingsRowText}>
              <Text style={styles.settingsRowTitle}>Calls</Text>
              <Text style={styles.settingsRowSub}>TURN server, audio settings</Text>
            </View>
            <Switch
              value={notifCalls}
              onValueChange={toggleNotifCalls}
              trackColor={{ false: 'rgba(255,255,255,0.07)', true: '#00A86B' }}
              thumbColor="#fff"
            />
          </View>
          <View style={styles.groupSep} />
          <TouchableOpacity
            style={styles.settingsRow}
            onPress={() => navigation.navigate('TonePicker', { mode: 'ringtone' })}
          >
            <View style={[styles.settingsIcon, { backgroundColor: '#e8c85c' }]}>
              <Text style={{ fontSize: 18 }}>🎵</Text>
            </View>
            <View style={styles.settingsRowText}>
              <Text style={styles.settingsRowTitle}>Ringtone</Text>
              <Text style={styles.settingsRowSub}>{ringtoneName || toneLabelFor(ringtone)}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#4a7fa5" />
          </TouchableOpacity>
        </View>

        {/* ── GROUP 4: Font Size ─────────────────────────────────────── */}
        <View style={styles.settingsGroup}>
          {[{ label: 'Small', size: 13 }, { label: 'Medium', size: 15 }, { label: 'Large', size: 17 }].map(opt => (
            <React.Fragment key={opt.size}>
              <TouchableOpacity style={styles.settingsRow} onPress={() => selectFontSize(opt.size)}>
                <View style={[styles.settingsIcon, { backgroundColor: '#4a7fa5' }]}>
                  <Ionicons
                    name={fontSize === opt.size ? 'radio-button-on' : 'radio-button-off'}
                    size={20}
                    color={fontSize === opt.size ? '#00A86B' : '#fff'}
                  />
                </View>
                <View style={styles.settingsRowText}>
                  <Text style={[styles.settingsRowTitle, fontSize === opt.size && { color: '#00A86B' }]}>
                    {opt.label} font
                  </Text>
                  <Text style={[styles.settingsRowSub, { fontSize: opt.size - 2 }]}>
                    Preview at {opt.size}px
                  </Text>
                </View>
                {fontSize === opt.size && <Ionicons name="checkmark" size={20} color="#00A86B" />}
              </TouchableOpacity>
              {opt.size !== 17 && <View style={styles.groupSep} />}
            </React.Fragment>
          ))}
        </View>

        {/* ── GROUP 5: About HowFar ──────────────────────────────────── */}
        <View style={styles.settingsGroup}>
          <TouchableOpacity
            style={styles.settingsRow}
            onPress={() => navigation.navigate('TonePicker', { mode: 'notification' })}
          >
            <View style={[styles.settingsIcon, { backgroundColor: '#e87c5c' }]}>
              <Ionicons name="notifications-outline" size={20} color="#fff" />
            </View>
            <View style={styles.settingsRowText}>
              <Text style={styles.settingsRowTitle}>Notification tone</Text>
              <Text style={styles.settingsRowSub}>{notificationToneName || toneLabelFor(notificationTone)}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#4a7fa5" />
          </TouchableOpacity>
          <View style={styles.groupSep} />
          <View style={styles.settingsRow}>
            <View style={[styles.settingsIcon, { backgroundColor: '#00A86B' }]}>
              <Text style={{ fontSize: 18 }}>ℹ️</Text>
            </View>
            <View style={styles.settingsRowText}>
              <Text style={styles.settingsRowTitle}>About HowFar</Text>
              <Text style={styles.settingsRowSub}>Version {APP_VERSION} · by Obosa</Text>
            </View>
          </View>
        </View>

        {/* Sign out */}
        <View style={[styles.settingsGroup, { marginBottom: 32 }]}>
          <TouchableOpacity style={styles.settingsRow} onPress={handleSignOut}>
            <View style={[styles.settingsIcon, { backgroundColor: '#c62828' }]}>
              <Ionicons name="log-out-outline" size={20} color="#fff" />
            </View>
            <View style={styles.settingsRowText}>
              <Text style={[styles.settingsRowTitle, { color: '#c62828' }]}>Sign Out</Text>
            </View>
          </TouchableOpacity>
        </View>

      </ScrollView>

      {/* Language Picker */}
      <Modal visible={showLangPicker} animationType="slide" transparent onRequestClose={() => setShowLangPicker(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxHeight: '80%' }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select Language</Text>
              <TouchableOpacity onPress={() => { setLangSearch(''); setShowLangPicker(false); }}>
                <Ionicons name="close" size={24} color="#4a7fa5" />
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.langSearch}
              placeholder="Search language..."
              placeholderTextColor="#4a7fa5"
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
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.toneName, selectedLanguage === item.code && styles.toneNameSelected]}>{item.name}</Text>
                    {item.region ? <Text style={{ fontSize: 12, color: '#4a7fa5' }}>{item.region}</Text> : null}
                  </View>
                  {selectedLanguage === item.code && <Ionicons name="checkmark-circle" size={22} color="#00A86B" />}
                </TouchableOpacity>
              )}
            />
          </View>
        </View>
      </Modal>

      {/* Two-Step Verification Modal */}
      <Modal visible={showTwoStepModal} animationType="slide" transparent onRequestClose={() => setShowTwoStepModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Two-Step Verification</Text>
              <TouchableOpacity onPress={() => setShowTwoStepModal(false)}>
                <Ionicons name="close" size={24} color="#4a7fa5" />
              </TouchableOpacity>
            </View>
            <Text style={styles.pinLabel}>
              {pinStep === 'enter'
                ? (existingPin ? 'Enter your new 6-digit PIN' : 'Set a 6-digit PIN')
                : 'Confirm your PIN'}
            </Text>
            <TextInput
              style={styles.pinInput}
              value={pinStep === 'enter' ? twoStepPin : confirmPin}
              onChangeText={pinStep === 'enter' ? setTwoStepPin : setConfirmPin}
              keyboardType="numeric"
              maxLength={6}
              secureTextEntry
              placeholder="••••••"
              placeholderTextColor="#4a7fa5"
              autoFocus
            />
            <TouchableOpacity style={styles.doneBtn} onPress={handleSavePin}>
              <Text style={styles.doneBtnText}>
                {pinStep === 'enter' ? 'Next' : 'Save PIN'}
              </Text>
            </TouchableOpacity>
            {existingPin && pinStep === 'enter' && (
              <TouchableOpacity
                style={[styles.doneBtn, { backgroundColor: '#c62828', marginTop: 8 }]}
                onPress={async () => {
                  try {
                    await updateDoc(doc(db, 'users', user.uid), { twoStepPin: null });
                    setExistingPin(null);
                    setShowTwoStepModal(false);
                    Alert.alert('Removed', 'Two-step verification has been disabled.');
                  } catch (_) {
                    Alert.alert('Error', 'Could not remove PIN.');
                  }
                }}
              >
                <Text style={styles.doneBtnText}>Remove PIN</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },

  // Header
  header: {
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 12,
    paddingHorizontal: 16,
    backgroundColor: '#0d1b2a',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: { color: '#E8F4F8', fontSize: 22, fontWeight: 'bold' },
  headerRight: { flexDirection: 'row', alignItems: 'center' },

  // Profile section (WhatsApp style: avatar left, text right)
  profileSection: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f2033',
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 16,
    marginBottom: 8,
  },
  avatarWrapper: { position: 'relative' },
  profileAvatarImg: { width: 80, height: 80, borderRadius: 40 },
  profileAvatar: {
    width: 80, height: 80, borderRadius: 40,
    backgroundColor: '#00A86B',
    justifyContent: 'center', alignItems: 'center',
  },
  profileAvatarText: { color: '#fff', fontSize: 32, fontWeight: 'bold' },
  cameraOverlay: {
    position: 'absolute', bottom: 0, right: 0,
    backgroundColor: '#00A86B', borderRadius: 12,
    width: 26, height: 26,
    justifyContent: 'center', alignItems: 'center',
    borderWidth: 2, borderColor: '#0f2033',
  },
  profileInfo: { flex: 1 },
  profileName: { fontSize: 20, fontWeight: 'bold', color: '#E8F4F8' },
  profileAbout: { fontSize: 13, color: '#4a7fa5', marginTop: 4, fontStyle: 'italic' },
  editRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nameInput: {
    flex: 1, borderBottomWidth: 1, borderBottomColor: '#00A86B',
    fontSize: 18, color: '#E8F4F8', paddingBottom: 4,
  },

  // Grouped settings rows
  settingsGroup: {
    backgroundColor: '#0f2033',
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 8,
    overflow: 'hidden',
  },
  settingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 14,
  },
  settingsIcon: {
    width: 36, height: 36, borderRadius: 10,
    justifyContent: 'center', alignItems: 'center',
  },
  settingsRowText: { flex: 1 },
  settingsRowTitle: { fontSize: 16, color: '#E8F4F8', fontWeight: '500' },
  settingsRowSub: { fontSize: 12, color: '#4a7fa5', marginTop: 2 },
  groupSep: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)', marginLeft: 64 },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  modalBox: { backgroundColor: '#0d1b2a', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  modalHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16,
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
  toneRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  toneName: { flex: 1, fontSize: 16, color: '#4a7fa5' },
  toneNameSelected: { color: '#00A86B', fontWeight: '700' },
  doneBtn: { backgroundColor: '#00A86B', borderRadius: 12, padding: 14, alignItems: 'center', marginTop: 16 },
  doneBtnText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  langSearch: {
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 8, fontSize: 15,
    color: '#E8F4F8', marginBottom: 12, backgroundColor: 'rgba(255,255,255,0.07)',
  },
  pinLabel: { fontSize: 14, color: '#4a7fa5', marginBottom: 12, textAlign: 'center' },
  pinInput: {
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 14, fontSize: 24,
    color: '#E8F4F8', backgroundColor: 'rgba(255,255,255,0.07)',
    textAlign: 'center', letterSpacing: 8, marginBottom: 8,
  },
});
