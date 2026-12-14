import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, Alert, Image, ActivityIndicator,
  Modal, FlatList, SafeAreaView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { signIn } from '../services/authService';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { sendTelegramOTP, verifyTelegramOTP, revokeTelegramOTP } from '../services/telegramGateway';
import { setAppSignedOut } from '../services/authSession';

const COUNTRIES = [
  { code: 'NG', name: 'Nigeria',              dial: '+234', flag: '🇳🇬' },
  { code: 'GH', name: 'Ghana',               dial: '+233', flag: '🇬🇭' },
  { code: 'KE', name: 'Kenya',               dial: '+254', flag: '🇰🇪' },
  { code: 'ZA', name: 'South Africa',        dial: '+27',  flag: '🇿🇦' },
  { code: 'EG', name: 'Egypt',               dial: '+20',  flag: '🇪🇬' },
  { code: 'ET', name: 'Ethiopia',            dial: '+251', flag: '🇪🇹' },
  { code: 'TZ', name: 'Tanzania',            dial: '+255', flag: '🇹🇿' },
  { code: 'UG', name: 'Uganda',              dial: '+256', flag: '🇺🇬' },
  { code: 'RW', name: 'Rwanda',              dial: '+250', flag: '🇷🇼' },
  { code: 'SN', name: 'Senegal',             dial: '+221', flag: '🇸🇳' },
  { code: 'CI', name: "Côte d'Ivoire",       dial: '+225', flag: '🇨🇮' },
  { code: 'CM', name: 'Cameroon',            dial: '+237', flag: '🇨🇲' },
  { code: 'ZM', name: 'Zambia',              dial: '+260', flag: '🇿🇲' },
  { code: 'ZW', name: 'Zimbabwe',            dial: '+263', flag: '🇿🇼' },
  { code: 'AO', name: 'Angola',              dial: '+244', flag: '🇦🇴' },
  { code: 'MA', name: 'Morocco',             dial: '+212', flag: '🇲🇦' },
  { code: 'DZ', name: 'Algeria',             dial: '+213', flag: '🇩🇿' },
  { code: 'TN', name: 'Tunisia',             dial: '+216', flag: '🇹🇳' },
  { code: 'LY', name: 'Libya',              dial: '+218', flag: '🇱🇾' },
  { code: 'SD', name: 'Sudan',               dial: '+249', flag: '🇸🇩' },
  { code: 'SS', name: 'South Sudan',         dial: '+211', flag: '🇸🇸' },
  { code: 'SO', name: 'Somalia',             dial: '+252', flag: '🇸🇴' },
  { code: 'US', name: 'United States',       dial: '+1',   flag: '🇺🇸' },
  { code: 'GB', name: 'United Kingdom',      dial: '+44',  flag: '🇬🇧' },
  { code: 'CA', name: 'Canada',              dial: '+1',   flag: '🇨🇦' },
  { code: 'AU', name: 'Australia',           dial: '+61',  flag: '🇦🇺' },
  { code: 'IN', name: 'India',               dial: '+91',  flag: '🇮🇳' },
  { code: 'BR', name: 'Brazil',              dial: '+55',  flag: '🇧🇷' },
  { code: 'DE', name: 'Germany',             dial: '+49',  flag: '🇩🇪' },
  { code: 'FR', name: 'France',              dial: '+33',  flag: '🇫🇷' },
  { code: 'SA', name: 'Saudi Arabia',        dial: '+966', flag: '🇸🇦' },
  { code: 'AE', name: 'UAE',                 dial: '+971', flag: '🇦🇪' },
  { code: 'PK', name: 'Pakistan',            dial: '+92',  flag: '🇵🇰' },
  { code: 'ID', name: 'Indonesia',           dial: '+62',  flag: '🇮🇩' },
  { code: 'PH', name: 'Philippines',         dial: '+63',  flag: '🇵🇭' },
  { code: 'TR', name: 'Turkey',              dial: '+90',  flag: '🇹🇷' },
];

// Steps: 'phone' → 'otp' → 'name' → done
export default function AuthScreen() {
  const [step, setStep] = useState('phone');

  // Phone step
  const [phone, setPhone] = useState('');
  const [selectedCountry, setSelectedCountry] = useState(COUNTRIES[0]);
  const [countryModalVisible, setCountryModalVisible] = useState(false);
  const [countrySearch, setCountrySearch] = useState('');

  // OTP step
  const [otpCode, setOtpCode] = useState('');
  const [requestId, setRequestId] = useState(null);
  const [fullPhone, setFullPhone] = useState('');
  const [codeLength, setCodeLength] = useState(6);
  const [resendTimer, setResendTimer] = useState(0);

  // Name step (after OTP verified)
  const [name, setName] = useState('');

  const [loading, setLoading] = useState(false);

  // 2-step PIN gate
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinEntry, setPinEntry] = useState('');
  const [storedPin, setStoredPin] = useState(null);

  const filteredCountries = COUNTRIES.filter(c =>
    c.name.toLowerCase().includes(countrySearch.toLowerCase()) ||
    c.dial.includes(countrySearch)
  );

  // ── Step 1: Send OTP ───────────────────────────────────────────────────
  async function handleSendOTP() {
    if (!phone.trim()) return Alert.alert('Error', 'Enter your phone number');
    setLoading(true);
    try {
      const local = phone.replace(/^0/, '');
      const fp = `${selectedCountry.dial}${local}`;
      setFullPhone(fp);

      const result = await sendTelegramOTP(fp);
      setRequestId(result.requestId);
      setCodeLength(result.codeLength || 6);
      setStep('otp');

      // Start resend countdown
      setResendTimer(result.timeout || 60);
      const interval = setInterval(() => {
        setResendTimer(t => {
          if (t <= 1) { clearInterval(interval); return 0; }
          return t - 1;
        });
      }, 1000);
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not send OTP');
    } finally {
      setLoading(false);
    }
  }

  // ── Step 2: Verify OTP ─────────────────────────────────────────────────
  async function handleVerifyOTP() {
    if (otpCode.length < codeLength) return Alert.alert('Error', `Enter the ${codeLength}-digit code`);
    setLoading(true);
    try {
      await verifyTelegramOTP(requestId, otpCode);
      // OTP verified — go to name step
      setStep('name');
    } catch (err) {
      Alert.alert('Wrong code', err.message || 'Invalid code');
      setOtpCode('');
    } finally {
      setLoading(false);
    }
  }

  async function handleResendOTP() {
    if (resendTimer > 0) return;
    setOtpCode('');
    setLoading(true);
    try {
      if (requestId) await revokeTelegramOTP(requestId).catch(() => {});
      const result = await sendTelegramOTP(fullPhone);
      setRequestId(result.requestId);
      setResendTimer(result.timeout || 60);
      const interval = setInterval(() => {
        setResendTimer(t => {
          if (t <= 1) { clearInterval(interval); return 0; }
          return t - 1;
        });
      }, 1000);
      Alert.alert('Sent', 'A new code has been sent to your Telegram.');
    } catch (err) {
      Alert.alert('Error', err.message);
    } finally {
      setLoading(false);
    }
  }

  // ── Step 3: Set name and complete sign-in ──────────────────────────────
  async function handleCompleteName() {
    if (!name.trim()) return Alert.alert('Error', 'Please enter your name');
    setLoading(true);
    try {
      const signedInUser = await signIn(fullPhone, name.trim());
      const uid = signedInUser?.uid;
      if (uid) {
        await setAppSignedOut(false);
        const snap = await getDoc(doc(db, 'users', uid));
        const pin = snap.exists() ? snap.data().twoStepPin : null;
        if (pin) {
          setStoredPin(pin);
          setPinEntry('');
          setShowPinModal(true);
        }
      }
    } catch (err) {
      Alert.alert('Error', err.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  }

  function handleVerifyPin() {
    if (pinEntry === storedPin) {
      setAppSignedOut(false).catch(() => {});
      setShowPinModal(false);
      setPinEntry('');
      setStoredPin(null);
    } else {
      Alert.alert('Wrong PIN', 'Incorrect PIN. Please try again.');
      setPinEntry('');
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────
  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.header}>
        <Image source={require('../../assets/logo.png')} style={styles.logo} resizeMode="contain" />
        <Text style={styles.appName}>HowFar Messenger</Text>
        <Text style={styles.tagline}>by Obosa</Text>
      </View>

      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">

        {/* ── STEP 1: Phone number ──────────────────────────────────── */}
        {step === 'phone' && (
          <>
            <Text style={styles.title}>Enter your phone number</Text>
            <Text style={styles.subtitle}>We'll send you a verification code via Telegram.</Text>

            <Text style={styles.label}>Phone Number</Text>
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
              />
            </View>

            <TouchableOpacity
              style={[styles.btn, loading && styles.btnDisabled]}
              onPress={handleSendOTP}
              disabled={loading}
            >
              {loading
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.btnText}>Send Code via Telegram</Text>}
            </TouchableOpacity>

            <Text style={styles.hint}>
              A verification code will be sent to your Telegram app.{'\n'}
              Make sure you have Telegram installed.
            </Text>
          </>
        )}

        {/* ── STEP 2: OTP verification ──────────────────────────────── */}
        {step === 'otp' && (
          <>
            <TouchableOpacity style={styles.backBtn} onPress={() => { setStep('phone'); setOtpCode(''); }}>
              <Ionicons name="arrow-back" size={20} color="#00A86B" />
              <Text style={styles.backBtnText}>Change number</Text>
            </TouchableOpacity>

            <Text style={styles.title}>Enter verification code</Text>
            <Text style={styles.subtitle}>
              We sent a {codeLength}-digit code to your Telegram app for{'\n'}
              <Text style={{ color: '#E8F4F8', fontWeight: '600' }}>{fullPhone}</Text>
            </Text>

            <View style={styles.otpHint}>
              <Ionicons name="logo-telegram" size={20} color="#2AABEE" />
              <Text style={styles.otpHintText}>Open Telegram to see your code</Text>
            </View>

            <TextInput
              style={styles.otpInput}
              placeholder={'— '.repeat(codeLength).trim()}
              placeholderTextColor="#4a7fa5"
              keyboardType="numeric"
              maxLength={codeLength}
              value={otpCode}
              onChangeText={setOtpCode}
              autoFocus
              textAlign="center"
            />

            <TouchableOpacity
              style={[styles.btn, (loading || otpCode.length < codeLength) && styles.btnDisabled]}
              onPress={handleVerifyOTP}
              disabled={loading || otpCode.length < codeLength}
            >
              {loading
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.btnText}>Verify Code</Text>}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.resendBtn, resendTimer > 0 && { opacity: 0.4 }]}
              onPress={handleResendOTP}
              disabled={resendTimer > 0}
            >
              <Text style={styles.resendText}>
                {resendTimer > 0
                  ? `Resend code in ${resendTimer}s`
                  : 'Resend code'}
              </Text>
            </TouchableOpacity>
          </>
        )}

        {/* ── STEP 3: Display name ──────────────────────────────────── */}
        {step === 'name' && (
          <>
            <Ionicons name="checkmark-circle" size={48} color="#00A86B" style={{ alignSelf: 'center', marginBottom: 12 }} />
            <Text style={styles.title}>Phone verified! ✓</Text>
            <Text style={styles.subtitle}>Now choose a display name so your contacts can find you.</Text>

            <Text style={styles.label}>Your Name</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Emeka Johnson"
              value={name}
              onChangeText={setName}
              placeholderTextColor="#4a7fa5"
              autoFocus
              maxLength={40}
            />

            <TouchableOpacity
              style={[styles.btn, (loading || !name.trim()) && styles.btnDisabled]}
              onPress={handleCompleteName}
              disabled={loading || !name.trim()}
            >
              {loading
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.btnText}>Continue</Text>}
            </TouchableOpacity>
          </>
        )}

      </ScrollView>

      {/* Country picker modal */}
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
            <TextInput
              style={styles.modalSearchInput}
              placeholder="Search country or dial code..."
              placeholderTextColor="#4a7fa5"
              value={countrySearch}
              onChangeText={setCountrySearch}
              autoFocus
            />
            {countrySearch.length > 0 && (
              <TouchableOpacity onPress={() => setCountrySearch('')}>
                <Ionicons name="close-circle" size={18} color="#4a7fa5" />
              </TouchableOpacity>
            )}
          </View>
          <FlatList
            data={filteredCountries}
            keyExtractor={item => item.code}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.countryRow}
                onPress={() => { setSelectedCountry(item); setCountrySearch(''); setCountryModalVisible(false); }}
              >
                <Text style={styles.countryFlag}>{item.flag}</Text>
                <Text style={styles.countryName}>{item.name}</Text>
                <Text style={styles.countryDial}>{item.dial}</Text>
              </TouchableOpacity>
            )}
            ItemSeparatorComponent={() => <View style={styles.rowSep} />}
          />
        </SafeAreaView>
      </Modal>

      {/* Two-step PIN gate */}
      <Modal visible={showPinModal} animationType="fade" transparent onRequestClose={() => {}}>
        <View style={styles.pinOverlay}>
          <View style={styles.pinBox}>
            <Ionicons name="lock-closed" size={40} color="#00A86B" style={{ marginBottom: 12 }} />
            <Text style={styles.pinTitle}>Two-Step Verification</Text>
            <Text style={styles.pinSubtitle}>Enter your 6-digit PIN to continue</Text>
            <TextInput
              style={styles.pinInput}
              value={pinEntry}
              onChangeText={setPinEntry}
              keyboardType="numeric"
              maxLength={6}
              secureTextEntry
              placeholder="••••••"
              placeholderTextColor="#4a7fa5"
              autoFocus
            />
            <TouchableOpacity
              style={[styles.btn, { marginTop: 8, width: '100%' }]}
              onPress={handleVerifyPin}
              disabled={pinEntry.length !== 6}
            >
              <Text style={styles.btnText}>Verify</Text>
            </TouchableOpacity>
          </View>
        </View>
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
  label: { fontSize: 13, fontWeight: '600', color: '#4a7fa5', marginBottom: 6 },
  input: {
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10,
    padding: 14, fontSize: 16, color: '#E8F4F8', marginBottom: 16,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  phoneRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  countryBtn: {
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10,
    padding: 14, backgroundColor: 'rgba(255,255,255,0.07)',
  },
  countryText: { fontSize: 16, color: '#E8F4F8', fontWeight: '600' },
  btn: { backgroundColor: '#00A86B', borderRadius: 12, padding: 18, alignItems: 'center', marginTop: 8 },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: 'bold' },
  hint: { marginTop: 20, fontSize: 12, color: '#4a7fa5', textAlign: 'center', lineHeight: 18 },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 20 },
  backBtnText: { color: '#00A86B', fontSize: 14 },
  otpHint: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(42,171,238,0.1)', borderRadius: 10,
    padding: 12, marginBottom: 20, justifyContent: 'center',
  },
  otpHintText: { color: '#2AABEE', fontSize: 14 },
  otpInput: {
    borderWidth: 2, borderColor: '#00A86B', borderRadius: 12,
    padding: 16, fontSize: 32, color: '#E8F4F8', marginBottom: 16,
    backgroundColor: 'rgba(255,255,255,0.07)', letterSpacing: 12,
  },
  resendBtn: { alignItems: 'center', marginTop: 16, padding: 8 },
  resendText: { color: '#4a7fa5', fontSize: 14 },
  // Country modal
  modalRoot: { flex: 1, backgroundColor: '#060d14' },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)',
    backgroundColor: '#0d1b2a',
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
  modalSearchBox: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.07)', margin: 12,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10,
  },
  modalSearchInput: { flex: 1, fontSize: 15, color: '#E8F4F8' },
  countryRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  countryFlag: { fontSize: 24, marginRight: 12 },
  countryName: { flex: 1, fontSize: 15, color: '#E8F4F8' },
  countryDial: { fontSize: 14, color: '#4a7fa5', fontWeight: '600' },
  rowSep: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)', marginLeft: 56 },
  // PIN
  pinOverlay: { flex: 1, backgroundColor: 'rgba(6,13,20,0.97)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  pinBox: { backgroundColor: '#0d1b2a', borderRadius: 20, padding: 28, width: '100%', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)' },
  pinTitle: { fontSize: 20, fontWeight: 'bold', color: '#E8F4F8', marginBottom: 8 },
  pinSubtitle: { fontSize: 13, color: '#4a7fa5', marginBottom: 24, textAlign: 'center' },
  pinInput: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 14, fontSize: 28, color: '#E8F4F8', backgroundColor: 'rgba(255,255,255,0.07)', textAlign: 'center', letterSpacing: 10, width: '100%', marginBottom: 8 },
});
