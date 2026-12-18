/**
 * AuthScreen — Google Sign-In authentication
 *
 * Two-step flow managed with local state:
 *   1. "Continue with Google" (expo-auth-session Google provider → Firebase)
 *   2. Link the Google account to one phone number (one-gmail-one-phone)
 *
 * Navigating away after successful auth keeps the existing contract:
 * writing users/{uid} makes the useAuth() hook in AppNavigator switch from
 * the Auth screen to the main app automatically, and setAppSignedOut(false)
 * keeps the persisted signed-out flag in sync.
 */
import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView,
  ActivityIndicator, Modal, FlatList, SafeAreaView, Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  useGoogleAuth, signInWithGoogle, linkPhoneToCurrentUser,
  signOutGoogle, isGoogleAuthConfigured, getGoogleAuthSetupMessage,
  describeAuthError,
} from '../services/googleAuthService';

const COUNTRIES = [
  { code: 'NG', name: 'Nigeria',        dial: '+234', flag: '🇳🇬' },
  { code: 'GH', name: 'Ghana',          dial: '+233', flag: '🇬🇭' },
  { code: 'KE', name: 'Kenya',          dial: '+254', flag: '🇰🇪' },
  { code: 'ZA', name: 'South Africa',   dial: '+27',  flag: '🇿🇦' },
  { code: 'EG', name: 'Egypt',          dial: '+20',  flag: '🇪🇬' },
  { code: 'ET', name: 'Ethiopia',       dial: '+251', flag: '🇪🇹' },
  { code: 'TZ', name: 'Tanzania',       dial: '+255', flag: '🇹🇿' },
  { code: 'UG', name: 'Uganda',        dial: '+256', flag: '🇺🇬' },
  { code: 'US', name: 'United States',  dial: '+1',   flag: '🇺🇸' },
  { code: 'GB', name: 'United Kingdom', dial: '+44',  flag: '🇬🇧' },
  { code: 'IN', name: 'India',          dial: '+91',  flag: '🇮🇳' },
  { code: 'BR', name: 'Brazil',         dial: '+55',  flag: '🇧🇷' },
  { code: 'DE', name: 'Germany',        dial: '+49',  flag: '🇩🇪' },
  { code: 'FR', name: 'France',         dial: '+33',  flag: '🇫🇷' },
  { code: 'SA', name: 'Saudi Arabia',   dial: '+966', flag: '🇸🇦' },
  { code: 'AE', name: 'UAE',            dial: '+971', flag: '🇦🇪' },
  { code: 'PK', name: 'Pakistan',       dial: '+92',  flag: '🇵🇰' },
  { code: 'ID', name: 'Indonesia',      dial: '+62',  flag: '🇮🇩' },
  { code: 'MA', name: 'Morocco',        dial: '+212', flag: '🇲🇦' },
  { code: 'TR', name: 'Turkey',         dial: '+90',  flag: '🇹🇷' },
  { code: 'RW', name: 'Rwanda',         dial: '+250', flag: '🇷🇼' },
  { code: 'SN', name: 'Senegal',        dial: '+221', flag: '🇸🇳' },
  { code: 'CM', name: 'Cameroon',       dial: '+237', flag: '🇨🇲' },
  { code: 'AU', name: 'Australia',      dial: '+61',  flag: '🇦🇺' },
  { code: 'CA', name: 'Canada',         dial: '+1',   flag: '🇨🇦' },
  { code: 'RU', name: 'Russia',        dial: '+7',   flag: '🇷🇺' },
  { code: 'CN', name: 'China',          dial: '+86',  flag: '🇨🇳' },
  { code: 'JP', name: 'Japan',          dial: '+81',  flag: '🇯🇵' },
  { code: 'KR', name: 'South Korea',    dial: '+82',  flag: '🇰🇷' },
  { code: 'MX', name: 'Mexico',         dial: '+52',  flag: '🇲🇽' },
];

// Names every client id that is still a placeholder (Web first, then any
// of Android/iOS), pulled from the service so screen and banner never drift.
const NOT_CONFIGURED_MESSAGE = getGoogleAuthSetupMessage();

// Steps: google → phone (phone step only shown for accounts with no linked number)
export default function AuthScreen() {
  const [step, setStep] = useState('google');
  const [phone, setPhone] = useState('');
  const [selectedCountry, setSelectedCountry] = useState(COUNTRIES[0]);
  const [countryModalVisible, setCountryModalVisible] = useState(false);
  const [countrySearch, setCountrySearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // True between the browser returning from the Google prompt and the
  // provider delivering the response (including its background code/token
  // exchange). If it stalls, the timer below surfaces a message.
  const [awaitingResponse, setAwaitingResponse] = useState(false);

  // Google profile data for the account that just signed in
  const [profile, setProfile] = useState({ displayName: '', email: '', photoURL: '' });

  const configured = isGoogleAuthConfigured();
  const [request, response, promptAsync] = useGoogleAuth();

  const filteredCountries = COUNTRIES.filter(c =>
    c.name.toLowerCase().includes(countrySearch.toLowerCase()) ||
    c.dial.includes(countrySearch)
  );

  async function handleGoogleResponse(res) {
    setAwaitingResponse(false);
    setError('');
    if (res.type === 'dismiss' || res.type === 'cancel') {
      setError('Google sign-in was cancelled.');
      return;
    }
    if (res.type === 'error') {
      setError(describeAuthError(res.error || new Error('Google sign-in failed.')));
      return;
    }
    setLoading(true);
    try {
      const result = await signInWithGoogle(res);
      setProfile({
        displayName: result.profile.displayName,
        email: result.profile.email,
        photoURL: result.profile.photoURL,
      });
      if (result.needsPhone) {
        setPhone('');
        setStep('phone');
      }
      // needsPhone === false → users/{uid} already exists with a linked
      // phone; useAuth() in AppNavigator swaps this screen for the app.
    } catch (err) {
      setError(describeAuthError(err));
    } finally {
      setLoading(false);
    }
  }

  function handleGooglePress() {
    setError('');
    if (!configured) {
      setError(NOT_CONFIGURED_MESSAGE);
      return;
    }
    if (!request) {
      setError('Google sign-in is still loading — tap again in a moment.');
      return;
    }
    promptAsync()
      .then(() => {
        // The browser session returned; the hook's response (and the token
        // exchange behind it) should follow. Track it so a stalled exchange
        // cannot leave the screen idle and silent forever.
        setAwaitingResponse(true);
      })
      .catch(err => setError(describeAuthError(err)));
  }

  // React to the OAuth response coming back from the Google prompt
  useEffect(() => {
    if (!response) return;
    handleGoogleResponse(response);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [response]);

  // Fallback: if we're in the loading state but the OAuth background exchange
  // never resolves (network cut after the browser step), unblock the UI after 30s.
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => {
      setLoading(false);
      setError('Sign-in timed out — please check your connection and try again.');
    }, 30000);
    return () => clearTimeout(timer);
  }, [loading]);

  // Fallback: the provider only fulfills `response` after its background token
  // exchange finishes. If that fetch dies (offline right after the browser
  // step), response never arrives — surface a message instead of idling.
  useEffect(() => {
    if (!awaitingResponse) return;
    const timer = setTimeout(() => {
      setAwaitingResponse(false);
      setError('Google sign-in did not finish — check your connection and tap Continue again.');
    }, 30000);
    return () => clearTimeout(timer);
  }, [awaitingResponse]);

  async function handleLinkPhone() {
    if (!phone.trim()) {
      setError('Enter your phone number');
      return;
    }
    setError('');
    setLoading(true);
    const local = phone.replace(/^0/, '');
    const fullPhone = `${selectedCountry.dial}${local}`;
    try {
      await linkPhoneToCurrentUser(fullPhone);
      // users/{uid} now exists with the linked phone → AppNavigator
      // switches to the main app automatically.
    } catch (err) {
      setError(describeAuthError(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleSwitchGoogleAccount() {
    setLoading(true);
    try {
      await signOutGoogle();
      setProfile({ displayName: '', email: '', photoURL: '' });
      setPhone('');
      setError('');
      setStep('google');
    } catch (err) {
      setError(describeAuthError(err));
    } finally {
      setLoading(false);
    }
  }

  // ── Render ────────────────────────────────────────────────────────────
  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.header}>
        <Image source={require('../../assets/logo.png')} style={styles.logo} resizeMode="contain" />
        <Text style={styles.appName}>HowFar Messenger</Text>
        <Text style={styles.tagline}>by Obosa</Text>
      </View>

      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">

        {/* ── STEP 1: Google ─────────────────────────────────────────── */}
        {step === 'google' && (
          <>
            <Text style={styles.title}>Sign in to HowFar</Text>
            <Text style={styles.subtitle}>
              Continue with your Google account — free, no SMS codes.{'\n'}
              Your account is linked to one phone number.
            </Text>

            {!configured && (
              <View style={styles.warnBox}>
                <Ionicons name="alert-circle" size={16} color="#ffb84d" />
                <Text style={styles.warnText}>{NOT_CONFIGURED_MESSAGE}</Text>
              </View>
            )}

            <TouchableOpacity
              style={[styles.googleBtn, (loading || !configured) && styles.btnDisabled]}
              onPress={handleGooglePress}
              disabled={loading}
            >
              <Ionicons name="logo-google" size={22} color="#E8F4F8" />
              {loading
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.btnText}>Continue with Google</Text>}
            </TouchableOpacity>

            {!!error && (
              <Text style={styles.errorText}>{error}</Text>
            )}
          </>
        )}

        {/* ── STEP 2: Link phone ────────────────────────────────────── */}
        {step === 'phone' && (
          <>
            <View style={styles.profileBox}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {(profile.displayName || 'U').slice(0, 1).toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.profileName}>{profile.displayName}</Text>
                <Text style={styles.profileEmail}>{profile.email}</Text>
              </View>
              <Ionicons name="checkmark-circle" size={22} color="#00A86B" />
            </View>

            <Text style={styles.title}>Link your phone number</Text>
            <Text style={styles.subtitle}>
              Signed in as {profile.email || 'your Google account'}. Now link the{'\n'}
              phone number contacts will use to reach you — one number per account.
            </Text>

            <View style={styles.phoneRow}>
              <TouchableOpacity style={styles.countryBtn} onPress={() => setCountryModalVisible(true)}>
                <Text style={styles.countryText}>{selectedCountry.flag} {selectedCountry.dial}</Text>
              </TouchableOpacity>
              <TextInput
                style={[styles.input, { flex: 1, marginLeft: 8, marginBottom: 0 }]}
                placeholder="8012345678"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
                placeholderTextColor="#4a7fa5"
                autoFocus
              />
            </View>

            <TouchableOpacity
              style={[styles.btn, loading && styles.btnDisabled]}
              onPress={handleLinkPhone}
              disabled={loading}
            >
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Link number & continue</Text>}
            </TouchableOpacity>

            {!!error && (
              <Text style={styles.errorText}>{error}</Text>
            )}

            <TouchableOpacity style={styles.switchMethodBtn} onPress={handleSwitchGoogleAccount} disabled={loading}>
              <Text style={styles.switchMethodText}>Use a different Google account</Text>
            </TouchableOpacity>
          </>
        )}

      </ScrollView>

      {/* Country picker */}
      <Modal visible={countryModalVisible} animationType="slide" onRequestClose={() => setCountryModalVisible(false)}>
        <SafeAreaView style={styles.modalRoot}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Select Country</Text>
            <TouchableOpacity onPress={() => { setCountryModalVisible(false); setCountrySearch(''); }}>
              <Ionicons name="close" size={24} color="#E8F4F8" />
            </TouchableOpacity>
          </View>
          <View style={styles.modalSearchBox}>
            <Ionicons name="search" size={18} color="#4a7fa5" style={{ marginRight: 8 }} />
            <TextInput style={styles.modalSearchInput} placeholder="Search country..." placeholderTextColor="#4a7fa5" value={countrySearch} onChangeText={setCountrySearch} autoFocus />
          </View>
          <FlatList
            data={filteredCountries}
            keyExtractor={i => i.code}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <TouchableOpacity style={styles.countryRow} onPress={() => { setSelectedCountry(item); setCountrySearch(''); setCountryModalVisible(false); }}>
                <Text style={styles.countryFlag}>{item.flag}</Text>
                <Text style={styles.countryName}>{item.name}</Text>
                <Text style={styles.countryDial}>{item.dial}</Text>
              </TouchableOpacity>
            )}
            ItemSeparatorComponent={() => <View style={styles.rowSep} />}
          />
        </SafeAreaView>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },
  header: { backgroundColor: '#0d1b2a', paddingTop: 60, paddingBottom: 24, alignItems: 'center' },
  logo: { width: 100, height: 100, marginBottom: 10 },
  appName: { fontSize: 22, fontWeight: 'bold', color: '#E8F4F8' },
  tagline: { fontSize: 12, color: '#4a7fa5', fontStyle: 'italic' },
  form: { padding: 24, flexGrow: 1 },
  title: { fontSize: 20, fontWeight: 'bold', color: '#E8F4F8', marginBottom: 6, textAlign: 'center' },
  subtitle: { fontSize: 13, color: '#4a7fa5', marginBottom: 24, textAlign: 'center', lineHeight: 20 },
  input: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10, padding: 14, fontSize: 16, color: '#E8F4F8', marginBottom: 16, backgroundColor: 'rgba(255,255,255,0.07)' },
  phoneRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  countryBtn: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10, padding: 14, backgroundColor: 'rgba(255,255,255,0.07)' },
  countryText: { fontSize: 16, color: '#E8F4F8', fontWeight: '600' },
  btn: { backgroundColor: '#00A86B', borderRadius: 12, padding: 18, alignItems: 'center', marginTop: 8 },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: 'bold' },
  googleBtn: {
    backgroundColor: '#0f2033', borderWidth: 1, borderColor: 'rgba(0,168,107,0.4)',
    borderRadius: 12, padding: 18, alignItems: 'center', marginTop: 8,
    flexDirection: 'row', justifyContent: 'center', gap: 12,
  },
  warnBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(255,184,77,0.1)', borderWidth: 1, borderColor: 'rgba(255,184,77,0.4)',
    borderRadius: 10, padding: 12, marginBottom: 16,
  },
  warnText: { flex: 1, color: '#ffb84d', fontSize: 12, lineHeight: 17 },
  errorText: { marginTop: 14, fontSize: 13, color: '#ff6b6b', textAlign: 'center', lineHeight: 18 },
  profileBox: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#0d1b2a', borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
    borderRadius: 14, padding: 14, marginBottom: 24,
  },
  avatar: {
    width: 46, height: 46, borderRadius: 23, backgroundColor: '#00A86B',
    alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  profileName: { fontSize: 16, fontWeight: 'bold', color: '#E8F4F8' },
  profileEmail: { fontSize: 12, color: '#4a7fa5', marginTop: 2 },
  switchMethodBtn: { alignItems: 'center', marginTop: 16, padding: 8 },
  switchMethodText: { color: '#4a7fa5', fontSize: 14 },
  modalRoot: { flex: 1, backgroundColor: '#060d14' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)', backgroundColor: '#0d1b2a' },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
  modalSearchBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.07)', margin: 12, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  modalSearchInput: { flex: 1, fontSize: 15, color: '#E8F4F8' },
  countryRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  countryFlag: { fontSize: 24, marginRight: 12 },
  countryName: { flex: 1, fontSize: 15, color: '#E8F4F8' },
  countryDial: { fontSize: 14, color: '#4a7fa5', fontWeight: '600' },
  rowSep: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)', marginLeft: 56 },
});
