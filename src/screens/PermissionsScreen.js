/**
 * PermissionsScreen — shown once after signup before entering the app.
 * Requests ALL permissions needed for HowFar to work like WhatsApp:
 * - Microphone (calls)
 * - Camera (video calls, photos)
 * - Gallery (send images)
 * - Contacts (find friends)
 * - Location (share location)
 * - Notifications (messages & calls)
 * - Battery optimization exemption (ring even when app is killed)
 * - Full-screen intent (show on lock screen)
 */

import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView,
  Alert, Linking, Platform, Image, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Audio from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import * as Contacts from 'expo-contacts';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAuth } from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../config/firebase';

const PERMISSIONS = [
  {
    id: 'microphone',
    icon: 'mic-outline',
    color: '#00A86B',
    title: 'Microphone',
    description: 'Required for voice and video calls. Without this, you cannot make or receive calls.',
    critical: true,
  },
  {
    id: 'camera',
    icon: 'camera-outline',
    color: '#2AABEE',
    title: 'Camera',
    description: 'For video calls and sending photos directly from camera.',
    critical: true,
  },
  {
    id: 'gallery',
    icon: 'images-outline',
    color: '#FF9500',
    title: 'Photos & Videos',
    description: 'To send images, videos and documents from your device.',
    critical: false,
  },
  {
    id: 'contacts',
    icon: 'people-outline',
    color: '#9B59B6',
    title: 'Contacts',
    description: 'To find which of your contacts are on HowFar.',
    critical: false,
  },
  {
    id: 'location',
    icon: 'location-outline',
    color: '#E74C3C',
    title: 'Location',
    description: 'To share your live location in chats.',
    critical: false,
  },
  {
    id: 'notifications',
    icon: 'notifications-outline',
    color: '#F39C12',
    title: 'Notifications',
    description: 'REQUIRED — Without this, you will NOT know when someone calls or messages you.',
    critical: true,
  },
  {
    id: 'battery',
    icon: 'battery-charging-outline',
    color: '#00A86B',
    title: 'Background Activity',
    description: 'Allows HowFar to ring even when the app is closed. This is how WhatsApp works.',
    critical: true,
    system: true,
  },
  {
    id: 'fullscreen',
    icon: 'phone-portrait-outline',
    color: '#E91E63',
    title: 'Show on Lock Screen',
    description: 'Allows incoming calls to show and ring on your locked screen — just like phone calls.',
    critical: true,
    system: true,
  },
];

export default function PermissionsScreen({ navigation }) {
  const [granted, setGranted] = useState({});
  const [loading, setLoading] = useState(false);

  async function requestAll() {
    setLoading(true);
    const results = { ...granted };

    // Microphone
    try {
      const { status } = await Audio.Audio.requestPermissionsAsync();
      results.microphone = status === 'granted';
    } catch (_) { results.microphone = false; }

    // Camera
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      results.camera = status === 'granted';
    } catch (_) { results.camera = false; }

    // Gallery
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      results.gallery = status === 'granted';
    } catch (_) { results.gallery = false; }

    // Contacts
    try {
      const { status } = await Contacts.requestPermissionsAsync();
      results.contacts = status === 'granted';
    } catch (_) { results.contacts = false; }

    // Location
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      results.location = status === 'granted';
    } catch (_) { results.location = false; }

    // Notifications
    try {
      const { status } = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
      results.notifications = status === 'granted';
    } catch (_) { results.notifications = false; }

    setGranted(results);

    // Battery optimization — open system settings
    if (Platform.OS === 'android') {
      Alert.alert(
        'Background Activity',
        'To receive calls when HowFar is closed:\n\n1. Tap "Open Settings"\n2. Find HowFar\n3. Set to "Unrestricted" or "Don\'t optimize"\n\nThis is the same setting WhatsApp uses.',
        [
          { text: 'Skip for now', style: 'cancel', onPress: () => { results.battery = false; setGranted({...results}); } },
          {
            text: 'Open Settings',
            onPress: () => {
              Linking.openSettings().catch(() => {});
              results.battery = true;
              setGranted({ ...results });
            },
          },
        ]
      );
    } else {
      results.battery = true;
      setGranted({ ...results });
    }

    // Full-screen intent (Android 14+)
    if (Platform.OS === 'android' && Platform.Version >= 34) {
      setTimeout(() => {
        Alert.alert(
          'Show on Lock Screen',
          'To show calls on your locked screen, allow HowFar to display over other apps.\n\nTap "Open Settings" then enable "Display over other apps" for HowFar.',
          [
            { text: 'Skip', style: 'cancel', onPress: () => { results.fullscreen = false; setGranted({...results}); }},
            {
              text: 'Open Settings',
              onPress: () => {
                Linking.openURL('android.settings.MANAGE_OVERLAY_PERMISSION').catch(() => Linking.openSettings());
                results.fullscreen = true;
                setGranted({ ...results });
              },
            },
          ]
        );
      }, 2000);
    } else {
      results.fullscreen = true;
      setGranted({ ...results });
    }

    setLoading(false);
  }

  async function handleContinue() {
    // Check critical permissions
    const criticalMissing = PERMISSIONS
      .filter(p => p.critical && !p.system && !granted[p.id])
      .map(p => p.title);

    if (criticalMissing.length > 0 && !granted.notifications) {
      Alert.alert(
        'Notifications Required',
        'Without notification permission, you will not receive calls or messages when the app is closed. Please allow notifications.',
        [
          { text: 'Continue anyway', onPress: () => proceed() },
          { text: 'Allow Notifications', onPress: () => requestAll() },
        ]
      );
      return;
    }
    proceed();
  }

  async function proceed() {
    await AsyncStorage.setItem('permissionsRequested', 'true').catch(() => {});

    // If the user's displayName is currently their phone number, try to find
    // their real name from contacts and update it.
    try {
      const auth = getAuth();
      const user = auth.currentUser;
      if (user) {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (snap.exists()) {
          const { displayName, phoneNumber } = snap.data();
          const phone = phoneNumber || '';
          const isPhoneAsName = displayName && phone && displayName.replace(/\D/g, '').endsWith(phone.replace(/\D/g, '').slice(-8));
          if (isPhoneAsName) {
            const { status } = await Contacts.getPermissionsAsync();
            if (status === 'granted') {
              const { data } = await Contacts.getContactsAsync({
                fields: [Contacts.Fields.Name, Contacts.Fields.PhoneNumbers],
              });
              const match = data.find(c =>
                c.phoneNumbers?.some(p =>
                  p.number?.replace(/\D/g, '').endsWith(phone.replace(/\D/g, '').slice(-8))
                )
              );
              if (match?.name) {
                await setDoc(doc(db, 'users', user.uid), { displayName: match.name }, { merge: true });
                await setDoc(doc(db, 'publicProfiles', user.uid), { displayName: match.name }, { merge: true });
              }
            }
          }
        }
      }
    } catch (_) {}

    navigation.replace('Main');
  }

  const allCriticalGranted = PERMISSIONS
    .filter(p => p.critical && !p.system)
    .every(p => granted[p.id]);

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Image source={require('../../assets/logo.png')} style={styles.logo} resizeMode="contain" />
        <Text style={styles.title}>Allow HowFar to work</Text>
        <Text style={styles.subtitle}>
          These permissions let HowFar ring your phone, show calls on your lock screen, and deliver messages — just like WhatsApp.
        </Text>
      </View>

      <ScrollView style={styles.list} contentContainerStyle={{ paddingBottom: 20 }}>
        {PERMISSIONS.map(perm => (
          <View key={perm.id} style={styles.permRow}>
            <View style={[styles.iconCircle, { backgroundColor: perm.color + '22' }]}>
              <Ionicons name={perm.icon} size={24} color={perm.color} />
            </View>
            <View style={styles.permInfo}>
              <View style={styles.permTitleRow}>
                <Text style={styles.permTitle}>{perm.title}</Text>
                {perm.critical && <Text style={styles.required}>Required</Text>}
              </View>
              <Text style={styles.permDesc}>{perm.description}</Text>
            </View>
            <View style={styles.permStatus}>
              {granted[perm.id] === true
                ? <Ionicons name="checkmark-circle" size={24} color="#00A86B" />
                : granted[perm.id] === false
                  ? <Ionicons name="close-circle" size={24} color="#c62828" />
                  : <View style={styles.pendingDot} />
              }
            </View>
          </View>
        ))}
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.btn, loading && styles.btnDisabled]}
          onPress={requestAll}
          disabled={loading}
        >
          {loading
            ? <ActivityIndicator color="#fff" />
            : <Text style={styles.btnText}>Grant All Permissions</Text>}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.continueBtn, !allCriticalGranted && styles.continueBtnDim]}
          onPress={handleContinue}
        >
          <Text style={styles.continueBtnText}>
            {allCriticalGranted ? 'Continue to HowFar →' : 'Continue with limited features →'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },
  header: {
    backgroundColor: '#0d1b2a',
    paddingTop: 50, paddingBottom: 20, paddingHorizontal: 20,
    alignItems: 'center',
  },
  logo: { width: 70, height: 70, marginBottom: 12 },
  title: { fontSize: 22, fontWeight: 'bold', color: '#E8F4F8', textAlign: 'center', marginBottom: 8 },
  subtitle: { fontSize: 13, color: '#4a7fa5', textAlign: 'center', lineHeight: 20 },
  list: { flex: 1, paddingHorizontal: 16, paddingTop: 12 },
  permRow: {
    flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)', gap: 12,
  },
  iconCircle: {
    width: 44, height: 44, borderRadius: 22,
    justifyContent: 'center', alignItems: 'center', flexShrink: 0,
  },
  permInfo: { flex: 1 },
  permTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 3 },
  permTitle: { fontSize: 15, fontWeight: '600', color: '#E8F4F8' },
  required: {
    fontSize: 10, color: '#00A86B', backgroundColor: 'rgba(0,168,107,0.15)',
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, fontWeight: '700',
  },
  permDesc: { fontSize: 12, color: '#4a7fa5', lineHeight: 17 },
  permStatus: { justifyContent: 'center', paddingTop: 4 },
  pendingDot: {
    width: 20, height: 20, borderRadius: 10,
    borderWidth: 2, borderColor: '#4a7fa5',
  },
  footer: { padding: 16, paddingBottom: 32, gap: 10 },
  btn: {
    backgroundColor: '#00A86B', borderRadius: 12,
    padding: 16, alignItems: 'center',
  },
  btnDisabled: { opacity: 0.6 },
  btnText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  continueBtn: { alignItems: 'center', padding: 10 },
  continueBtnDim: { opacity: 0.6 },
  continueBtnText: { color: '#4a7fa5', fontSize: 14 },
});
