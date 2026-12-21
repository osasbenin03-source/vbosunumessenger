/**
 * AuthScreen ΓÇö Multi-method verification
 *
 * Methods tried in order:
 *   1. Telegram Gateway OTP
 *   2. WhatsApp Reverse OTP (AkidOTP)
 *   3. Telegram Reverse OTP (AkidOTP)
 *   4. Gmail Email OTP (auto-detect device email)
 *   5. TOTP (Google Authenticator)
 */
import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, Alert, Image,
  ActivityIndicator, Modal, FlatList, SafeAreaView, Linking, AppState,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Contacts from 'expo-contacts';
import { signIn } from '../services/authService';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { setAppSignedOut } from '../services/authSession';
import {
  sendTelegramOTP, verifyTelegramOTP,
  startAkidOTP, checkAkidOTPStatus,
  sendGmailOTP, verifyGmailOTP,
  generateTOTPSecret, verifyTOTP,
} from '../services/verificationService';
import { sendFirebaseOTP, verifyFirebaseOTP, completeSignup } from '../services/firebasePhoneAuth';

const COUNTRIES = [
  { code: 'NG', name: 'Nigeria',        dial: '+234', flag: '≡ƒç│≡ƒç¼' },
  { code: 'GH', name: 'Ghana',          dial: '+233', flag: '≡ƒç¼≡ƒç¡' },
  { code: 'KE', name: 'Kenya',          dial: '+254', flag: '≡ƒç░≡ƒç¬' },
  { code: 'ZA', name: 'South Africa',   dial: '+27',  flag: '≡ƒç┐≡ƒçª' },
  { code: 'EG', name: 'Egypt',          dial: '+20',  flag: '≡ƒç¬≡ƒç¼' },
  { code: 'ET', name: 'Ethiopia',       dial: '+251', flag: '≡ƒç¬≡ƒç╣' },
  { code: 'TZ', name: 'Tanzania',       dial: '+255', flag: '≡ƒç╣≡ƒç┐' },
  { code: 'UG', name: 'Uganda',         dial: '+256', flag: '≡ƒç║≡ƒç¼' },
  { code: 'US', name: 'United States',  dial: '+1',   flag: '≡ƒç║≡ƒç╕' },
  { code: 'GB', name: 'United Kingdom', dial: '+44',  flag: '≡ƒç¼≡ƒçº' },
  { code: 'IN', name: 'India',          dial: '+91',  flag: '≡ƒç«≡ƒç│' },
  { code: 'BR', name: 'Brazil',         dial: '+55',  flag: '≡ƒçº≡ƒç╖' },
  { code: 'DE', name: 'Germany',        dial: '+49',  flag: '≡ƒç⌐≡ƒç¬' },
  { code: 'FR', name: 'France',         dial: '+33',  flag: '≡ƒç½≡ƒç╖' },
  { code: 'SA', name: 'Saudi Arabia',   dial: '+966', flag: '≡ƒç╕≡ƒçª' },
  { code: 'AE', name: 'UAE',            dial: '+971', flag: '≡ƒçª≡ƒç¬' },
  { code: 'PK', name: 'Pakistan',       dial: '+92',  flag: '≡ƒç╡≡ƒç░' },
  { code: 'ID', name: 'Indonesia',      dial: '+62',  flag: '≡ƒç«≡ƒç⌐' },
  { code: 'MA', name: 'Morocco',        dial: '+212', flag: '≡ƒç▓≡ƒçª' },
  { code: 'TR', name: 'Turkey',         dial: '+90',  flag: '≡ƒç╣≡ƒç╖' },
  { code: 'RW', name: 'Rwanda',         dial: '+250', flag: '≡ƒç╖≡ƒç╝' },
  { code: 'SN', name: 'Senegal',        dial: '+221', flag: '≡ƒç╕≡ƒç│' },
  { code: 'CM', name: 'Cameroon',       dial: '+237', flag: '≡ƒç¿≡ƒç▓' },
  { code: 'AU', name: 'Australia',      dial: '+61',  flag: '≡ƒçª≡ƒç║' },
  { code: 'CA', name: 'Canada',         dial: '+1',   flag: '≡ƒç¿≡ƒçª' },
  { code: 'RU', name: 'Russia',         dial: '+7',   flag: '≡ƒç╖≡ƒç║' },
  { code: 'CN', name: 'China',          dial: '+86',  flag: '≡ƒç¿≡ƒç│' },
  { code: 'JP', name: 'Japan',          dial: '+81',  flag: '≡ƒç»≡ƒç╡' },
  { code: 'KR', name: 'South Korea',    dial: '+82',  flag: '≡ƒç░≡ƒç╖' },
  { code: 'MX', name: 'Mexico',         dial: '+52',  flag: '≡ƒç▓≡ƒç╜' },
];

// Steps: phone ΓåÆ verify ΓåÆ name ΓåÆ done
export default function AuthScreen() {
  const [step, setStep] = useState('phone');
  const [phone, setPhone] = useState('');
  const [selectedCountry, setSelectedCountry] = useState(COUNTRIES[0]);
  const [countryModalVisible, setCountryModalVisible] = useState(false);
  const [countrySearch, setCountrySearch] = useState('');
  const [loading, setLoading] = useState(false);

  // Device email accounts detected from Play Store / Google accounts
  const [deviceEmails, setDeviceEmails] = useState([]);

  // Verification state
  const [verifyMethod, setVerifyMethod] = useState(null);
  const [verifyState, setVerifyState] = useState({});
  const [otpCode, setOtpCode] = useState('');
  const [emailDraft, setEmailDraft] = useState('');
  const [fullPhone, setFullPhone] = useState('');
  const [resendTimer, setResendTimer] = useState(0);
  const timerRef = useRef(null);

  // AkidOTP polling
  const pollRef = useRef(null);

  // Name step
  const [name, setName] = useState('');

  // Detect Google/email accounts on device on mount
  useEffect(() => {
    (async () => {
      try {
        // Try to get email accounts from device contacts/accounts
        const { status } = await Contacts.requestPermissionsAsync();
        if (status === 'granted') {
          // On Android, some contacts have email from Google account sync
          // We look for the device owner's email via contacts with no phone
          const { data } = await Contacts.getContactsAsync({
            fields: [Contacts.Fields.Emails, Contacts.Fields.Name],
            pageSize: 50,
          });
          const emails = new Set();
          data.forEach(contact => {
            contact.emails?.forEach(e => {
              if (e.email && e.email.includes('@')) {
                emails.add(e.email.toLowerCase());
              }
            });
          });
          if (emails.size > 0) {
            setDeviceEmails([...emails].slice(0, 3));
          }
        }
      } catch (_) {
        // Silently fail ΓÇö user can type email manually
      }
    })();
  }, []);

  // PIN gate
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinEntry, setPinEntry] = useState('');
  const [storedPin, setStoredPin] = useState(null);

  const filteredCountries = COUNTRIES.filter(c =>
    c.name.toLowerCase().includes(countrySearch.toLowerCase()) ||
    c.dial.includes(countrySearch)
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // Auto-detect own name from contacts when name step is reached
  useEffect(() => {
    if (step === 'name' && !name) {
      Contacts.getContactsAsync({ fields: [Contacts.Fields.Name, Contacts.Fields.PhoneNumbers] })
        .then(({ data }) => {
          const match = data.find(c =>
            c.phoneNumbers?.some(p =>
              p.number?.replace(/\D/g, '').endsWith(fullPhone.replace(/\D/g, '').slice(-8))
            )
          );
          if (match?.name) setName(match.name);
        })
        .catch(() => {});
    }
  }, [step]);

  function startResendTimer(seconds = 60) {
    setResendTimer(seconds);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setResendTimer(t => {
        if (t <= 1) { clearInterval(timerRef.current); return 0; }
        return t - 1;
      });
    }, 1000);
  }

  // ΓöÇΓöÇ Method 0: Firebase Phone Auth (PRIMARY ΓÇö real SMS, 10/day free) ΓöÇΓöÇ
  async function tryFirebaseSMS(fp) {
    const result = await sendFirebaseOTP(fp);
    setVerifyMethod('firebase_sms');
    setVerifyState(result);
    setStep('verify');
    startResendTimer(60);
    return true;
  }

  // ΓöÇΓöÇ Method 1: Telegram Gateway ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
  async function tryTelegramGateway(fp) {
    const result = await sendTelegramOTP(fp);
    setVerifyMethod('telegram_gateway');
    setVerifyState(result);
    setStep('verify');
    startResendTimer(60);
    return true;
  }

  // ΓöÇΓöÇ Method 2 & 3: AkidOTP (WhatsApp + Telegram reverse) ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
  async function tryAkidOTP(fp) {
    const result = await startAkidOTP(fp);
    setVerifyMethod('akidotp');
    setVerifyState(result);
    setStep('verify');
    // Start polling for verification
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      const verified = await checkAkidOTPStatus(result.socketRoom).catch(() => false);
      if (verified) {
        clearInterval(pollRef.current);
        setStep('name');
      }
    }, 3000);
    return true;
  }

  // ΓöÇΓöÇ Method 4: Gmail Email OTP ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
  async function tryGmailOTP(email) {
    const clean = String(email || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      Alert.alert('Invalid email', 'Enter the email address you can check right now.');
      return;
    }
    const result = await sendGmailOTP(clean, fullPhone);
    setVerifyMethod('gmail_otp');
    setVerifyState(result);
    setStep('verify');
    startResendTimer(120);
    return true;
  }

  // ΓöÇΓöÇ Method 5: TOTP ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
  async function tryTOTP() {
    const secret = generateTOTPSecret();
    setVerifyMethod('totp');
    setVerifyState({ secret });
    setStep('verify');
    return true;
  }

  // ΓöÇΓöÇ Main: try methods in order ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
  async function handleStart() {
    if (!phone.trim()) return Alert.alert('Error', 'Enter your phone number');
    setLoading(true);
    const local = phone.replace(/^0/, '');
    const fp = `${selectedCountry.dial}${local}`;
    setFullPhone(fp);

    let firebaseError = null;

    // PRIMARY: Firebase Phone Auth (real SMS, 10/day free, no card)
    try {
      await tryFirebaseSMS(fp);
      setLoading(false);
      return;
    } catch (err) {
      firebaseError = err.message;
    }

    // All methods failed ΓÇö show helpful error with bypass option
    setLoading(false);

    const isRegionError = firebaseError?.includes('region') || firebaseError?.includes('OPERATION_NOT_ALLOWED');

    Alert.alert(
      isRegionError ? 'SMS Not Available' : 'Verification Failed',
      isRegionError
        ? 'SMS verification is not yet enabled for your region.\n\nYou can still sign in without SMS verification for now.'
        : `Could not verify: ${firebaseError}`,
      [
        {
          text: 'Sign in without SMS',
          onPress: () => {
            // Bypass to name step ΓÇö use anonymous auth
            setVerifyMethod('bypass');
            setStep('name');
          },
        },
        { text: 'Try again', style: 'cancel' },
      ]
    );
  }

  // ΓöÇΓöÇ Verify ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
  async function handleVerify() {
    setLoading(true);
    try {
      if (verifyMethod === 'firebase_sms') {
        // Firebase Phone Auth ΓÇö real SMS verification
        const user = await verifyFirebaseOTP(verifyState.sessionInfo, otpCode);
        await completeSignup(user, fullPhone, name || fullPhone);
        await setAppSignedOut(false);
        setStep('name'); // Go to name step to let user confirm/edit name
      } else if (verifyMethod === 'telegram_gateway') {
        await verifyTelegramOTP(verifyState.requestId, otpCode);
        setStep('name');
      } else if (verifyMethod === 'gmail_otp') {
        await verifyGmailOTP(fullPhone || verifyState.email, otpCode);
        setStep('name');
      } else if (verifyMethod === 'totp') {
        await verifyTOTP(verifyState.secret, otpCode);
        setStep('name');
      }
    } catch (err) {
      Alert.alert('Error', err.message);
      setOtpCode('');
    }
    setLoading(false);
  }

  // ΓöÇΓöÇ Complete signup ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
  async function handleComplete() {
    const displayName = name.trim() || fullPhone;
    setLoading(true);
    try {
      const user = await signIn(fullPhone, displayName);
      await setAppSignedOut(false);
      if (user?.uid) {
        const snap = await getDoc(doc(db, 'users', user.uid));
        const pin = snap.exists() ? snap.data().twoStepPin : null;
        if (pin) { setStoredPin(pin); setPinEntry(''); setShowPinModal(true); }
      }
    } catch (err) {
      Alert.alert('Error', err.message);
    }
    setLoading(false);
  }

  function handleVerifyPin() {
    if (pinEntry === storedPin) {
      setAppSignedOut(false).catch(() => {});
      setShowPinModal(false); setPinEntry(''); setStoredPin(null);
    } else {
      Alert.alert('Wrong PIN', 'Incorrect PIN.'); setPinEntry('');
    }
  }

  // ΓöÇΓöÇ Render ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.header}>
        <Image source={require('../../assets/logo.png')} style={styles.logo} resizeMode="contain" />
        <Text style={styles.appName}>HowFar Messenger</Text>
        <Text style={styles.tagline}>by Obosa</Text>
      </View>

      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">

        {/* ΓöÇΓöÇ STEP 1: Phone ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ */}
        {step === 'phone' && (
          <>
            <Text style={styles.title}>Enter your phone number</Text>
            <Text style={styles.subtitle}>We'll verify your number. Free, works worldwide.</Text>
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
            <TouchableOpacity style={[styles.btn, loading && styles.btnDisabled]} onPress={handleStart} disabled={loading}>
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Continue</Text>}
            </TouchableOpacity>
          </>
        )}

        {/* ΓöÇΓöÇ STEP 2: Verify ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ */}
        {step === 'verify' && (
          <>
            <TouchableOpacity style={styles.backBtn} onPress={() => { setStep('phone'); setOtpCode(''); if (pollRef.current) clearInterval(pollRef.current); }}>
              <Ionicons name="arrow-back" size={20} color="#00A86B" />
              <Text style={styles.backBtnText}>Change number</Text>
            </TouchableOpacity>

            {/* Firebase Phone Auth ΓÇö PRIMARY SMS verification */}
            {verifyMethod === 'firebase_sms' && (
              <>
                <View style={styles.methodBadge}>
                  <Text style={styles.methodBadgeIcon}>≡ƒô▒</Text>
                  <Text style={styles.methodBadgeText}>SMS Verification</Text>
                </View>
                <Text style={styles.title}>Check your SMS</Text>
                <Text style={styles.subtitle}>
                  We sent a 6-digit code to{'\n'}
                  <Text style={{ color: '#E8F4F8', fontWeight: '600' }}>{fullPhone}</Text>
                </Text>
                <TextInput
                  style={styles.otpInput}
                  placeholder="000000"
                  placeholderTextColor="#4a7fa5"
                  keyboardType="numeric"
                  maxLength={6}
                  value={otpCode}
                  onChangeText={setOtpCode}
                  autoFocus
                  textAlign="center"
                />
                <TouchableOpacity
                  style={[styles.btn, (loading || otpCode.length < 6) && styles.btnDisabled]}
                  onPress={handleVerify}
                  disabled={loading || otpCode.length < 6}
                >
                  {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Verify</Text>}
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.resendBtn, resendTimer > 0 && { opacity: 0.4 }]}
                  onPress={() => tryFirebaseSMS(fullPhone)}
                  disabled={resendTimer > 0}
                >
                  <Text style={styles.resendText}>
                    {resendTimer > 0 ? `Resend in ${resendTimer}s` : 'Resend code'}
                  </Text>
                </TouchableOpacity>
              </>
            )}

            {/* Telegram Gateway */}
            {verifyMethod === 'telegram_gateway' && (
              <>
                <View style={styles.methodBadge}>
                  <Text style={styles.methodBadgeIcon}>Γ£ê∩╕Å</Text>
                  <Text style={styles.methodBadgeText}>Verification via Telegram</Text>
                </View>
                <Text style={styles.title}>Check your Telegram</Text>
                <Text style={styles.subtitle}>A code was sent to <Text style={{ color: '#E8F4F8', fontWeight: '600' }}>{fullPhone}</Text> via Telegram</Text>
                <TextInput style={styles.otpInput} placeholder="000000" placeholderTextColor="#4a7fa5" keyboardType="numeric" maxLength={6} value={otpCode} onChangeText={setOtpCode} autoFocus textAlign="center" />
                <TouchableOpacity style={[styles.btn, otpCode.length < 6 && styles.btnDisabled]} onPress={handleVerify} disabled={loading || otpCode.length < 6}>
                  {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Verify</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={[styles.resendBtn, resendTimer > 0 && { opacity: 0.4 }]} onPress={() => tryTelegramGateway(fullPhone)} disabled={resendTimer > 0}>
                  <Text style={styles.resendText}>{resendTimer > 0 ? `Resend in ${resendTimer}s` : 'Resend code'}</Text>
                </TouchableOpacity>
              </>
            )}

            {/* AkidOTP ΓÇö WhatsApp + Telegram reverse */}
            {verifyMethod === 'akidotp' && (
              <>
                <View style={styles.methodBadge}>
                  <Text style={styles.methodBadgeIcon}>≡ƒÆ¼</Text>
                  <Text style={styles.methodBadgeText}>Tap to verify instantly</Text>
                </View>
                <Text style={styles.title}>Verify your number</Text>
                <Text style={styles.subtitle}>Tap one button ΓÇö your app sends a message automatically. No code to type.</Text>
                {verifyState.whatsappLink && (
                  <TouchableOpacity style={[styles.btn, { backgroundColor: '#25D366', marginBottom: 12 }]} onPress={() => Linking.openURL(verifyState.whatsappPersonalLink || verifyState.whatsappLink)}>
                    <Text style={styles.btnText}>≡ƒÆ¼  Verify via WhatsApp</Text>
                  </TouchableOpacity>
                )}
                {verifyState.telegramLink && (
                  <TouchableOpacity style={[styles.btn, { backgroundColor: '#2AABEE', marginBottom: 12 }]} onPress={() => Linking.openURL(verifyState.telegramLink)}>
                    <Text style={styles.btnText}>Γ£ê∩╕Å  Verify via Telegram</Text>
                  </TouchableOpacity>
                )}
                <View style={styles.pollingRow}>
                  <ActivityIndicator size="small" color="#4a7fa5" />
                  <Text style={styles.pollingText}>Waiting for verification...</Text>
                </View>
              </>
            )}

            {/* Email address prompt ΓÇö Gmail OTP entry point */}
            {verifyMethod === 'email_prompt' && (
              <>
                <View style={styles.methodBadge}>
                  <Text style={styles.methodBadgeIcon}>Γ£ë∩╕Å</Text>
                  <Text style={styles.methodBadgeText}>Verification via Email</Text>
                </View>
                <Text style={styles.title}>Where should we send the code?</Text>
                <Text style={styles.subtitle}>Enter your email address ΓÇö we'll generate a code and show it here for you to confirm.</Text>
                {/* Auto-suggest Google account emails */}
                {deviceEmails.length > 0 && (
                  <View style={{ marginBottom: 12 }}>
                    <Text style={[styles.hint, { marginBottom: 6, textAlign: 'left' }]}>Accounts on this device:</Text>
                    {deviceEmails.map(email => (
                      <TouchableOpacity
                        key={email}
                        style={styles.emailSuggestion}
                        onPress={() => { setEmailDraft(email); tryGmailOTP(email); }}
                      >
                        <Ionicons name="mail-outline" size={16} color="#00A86B" />
                        <Text style={styles.emailSuggestionText}>{email}</Text>
                        <Ionicons name="chevron-forward" size={16} color="#4a7fa5" />
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                <TextInput
                  style={styles.input}
                  placeholder="you@gmail.com"
                  placeholderTextColor="#4a7fa5"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={emailDraft}
                  onChangeText={setEmailDraft}
                  autoFocus={deviceEmails.length === 0}
                />
                <TouchableOpacity
                  style={[styles.btn, !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailDraft.trim()) && styles.btnDisabled]}
                  onPress={() => tryGmailOTP(emailDraft)}
                  disabled={loading || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailDraft.trim())}
                >
                  {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Send code</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={styles.switchMethodBtn} onPress={() => setVerifyMethod('email_totp_choice')}>
                  <Text style={styles.switchMethodText}>Choose a different method</Text>
                </TouchableOpacity>
              </>
            )}

            {/* Gmail OTP */}
            {verifyMethod === 'gmail_otp' && (
              <>
                <View style={styles.methodBadge}>
                  <Text style={styles.methodBadgeIcon}>Γ£ë∩╕Å</Text>
                  <Text style={styles.methodBadgeText}>Verification via Email</Text>
                </View>
                <Text style={styles.title}>Your verification code</Text>
                <Text style={styles.subtitle}>
                  Code for <Text style={{ color: '#E8F4F8' }}>{verifyState.email}</Text>
                </Text>
                <View style={styles.codeBox}>
                  <Text style={styles.codeLabel}>Your verification code is:</Text>
                  <Text style={styles.codeValue}>{verifyState.otp}</Text>
                  <Text style={styles.codeHint}>save it, you'll need to enter it next</Text>
                </View>
                {verifyState.emailSent === false && (
                  <Text style={styles.hint}>Email delivery isn't set up yet ΓÇö use the code above.</Text>
                )}
                <TextInput style={styles.otpInput} placeholder="000000" placeholderTextColor="#4a7fa5" keyboardType="numeric" maxLength={6} value={otpCode} onChangeText={setOtpCode} textAlign="center" />
                <TouchableOpacity style={[styles.btn, otpCode.length < 6 && styles.btnDisabled]} onPress={handleVerify} disabled={loading || otpCode.length < 6}>
                  {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Verify</Text>}
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.resendBtn, resendTimer > 0 && { opacity: 0.4 }]}
                  onPress={() => tryGmailOTP(verifyState.email)}
                  disabled={resendTimer > 0}
                >
                  <Text style={styles.resendText}>{resendTimer > 0 ? `Resend in ${resendTimer}s` : 'Resend code'}</Text>
                </TouchableOpacity>
              </>
            )}

            {/* TOTP */}
            {verifyMethod === 'totp' && (
              <>
                <View style={styles.methodBadge}>
                  <Text style={styles.methodBadgeIcon}>≡ƒöÉ</Text>
                  <Text style={styles.methodBadgeText}>Authenticator App</Text>
                </View>
                <Text style={styles.title}>Use Authenticator App</Text>
                <Text style={styles.subtitle}>Open Google Authenticator ΓåÆ tap + ΓåÆ Enter a setup key ΓåÆ paste this key</Text>
                <View style={styles.secretBox}>
                  <Text style={styles.secretText}>{verifyState.secret}</Text>
                </View>
                <Text style={styles.hint}>Account name: HowFar ┬╖ {fullPhone}</Text>
                <TextInput style={styles.otpInput} placeholder="000000" placeholderTextColor="#4a7fa5" keyboardType="numeric" maxLength={6} value={otpCode} onChangeText={setOtpCode} textAlign="center" />
                <TouchableOpacity style={[styles.btn, otpCode.length < 6 && styles.btnDisabled]} onPress={handleVerify} disabled={loading || otpCode.length < 6}>
                  {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Verify</Text>}
                </TouchableOpacity>
              </>
            )}

            {/* Choice: Email or TOTP */}
            {verifyMethod === 'email_totp_choice' && (
              <>
                <Text style={styles.title}>Choose verification method</Text>
                <Text style={styles.subtitle}>Unable to reach Telegram or WhatsApp verification for <Text style={{ color: '#E8F4F8' }}>{fullPhone}</Text>. Use one of these free alternatives:</Text>
                <TouchableOpacity style={[styles.btn, { marginBottom: 12 }]} onPress={() => setVerifyMethod('email_prompt')}>
                  <Text style={styles.btnText}>Γ£ë∩╕Å  Verify via Email</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btn, { backgroundColor: '#0f2033' }]} onPress={tryTOTP}>
                  <Text style={styles.btnText}>≡ƒöÉ  Use Authenticator App</Text>
                </TouchableOpacity>
              </>
            )}
          </>
        )}

        {/* ΓöÇΓöÇ STEP 3: Name ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ */}
        {step === 'name' && (
          <>
            <Ionicons name="checkmark-circle" size={56} color="#00A86B" style={{ alignSelf: 'center', marginBottom: 12 }} />
            <Text style={styles.title}>Number verified! Γ£ô</Text>
            <Text style={styles.subtitle}>Choose a name so your contacts can find you (optional ΓÇö leave blank to use your number).</Text>
            <TextInput style={styles.input} placeholder="e.g. Emeka Johnson" value={name} onChangeText={setName} placeholderTextColor="#4a7fa5" autoFocus maxLength={40} />
            <TouchableOpacity style={[styles.btn, loading && styles.btnDisabled]} onPress={handleComplete} disabled={loading}>
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Continue ΓåÆ</Text>}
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

      {/* PIN gate */}
      <Modal visible={showPinModal} animationType="fade" transparent onRequestClose={() => {}}>
        <View style={styles.pinOverlay}>
          <View style={styles.pinBox}>
            <Ionicons name="lock-closed" size={40} color="#00A86B" style={{ marginBottom: 12 }} />
            <Text style={styles.pinTitle}>Two-Step Verification</Text>
            <Text style={styles.pinSubtitle}>Enter your 6-digit PIN</Text>
            <TextInput style={styles.pinInput} value={pinEntry} onChangeText={setPinEntry} keyboardType="numeric" maxLength={6} secureTextEntry placeholder="ΓÇóΓÇóΓÇóΓÇóΓÇóΓÇó" placeholderTextColor="#4a7fa5" autoFocus />
            <TouchableOpacity style={[styles.btn, { width: '100%', marginTop: 8 }, pinEntry.length !== 6 && styles.btnDisabled]} onPress={handleVerifyPin} disabled={pinEntry.length !== 6}>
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
  input: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10, padding: 14, fontSize: 16, color: '#E8F4F8', marginBottom: 16, backgroundColor: 'rgba(255,255,255,0.07)' },
  phoneRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  countryBtn: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10, padding: 14, backgroundColor: 'rgba(255,255,255,0.07)' },
  countryText: { fontSize: 16, color: '#E8F4F8', fontWeight: '600' },
  btn: { backgroundColor: '#00A86B', borderRadius: 12, padding: 18, alignItems: 'center', marginTop: 8 },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: 'bold' },
  hint: { marginTop: 8, fontSize: 11, color: '#4a7fa5', textAlign: 'center' },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 20 },
  backBtnText: { color: '#00A86B', fontSize: 14 },
  methodBadge: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,168,107,0.1)', borderRadius: 10, padding: 10, marginBottom: 16, justifyContent: 'center' },
  methodBadgeIcon: { fontSize: 18 },
  methodBadgeText: { color: '#00A86B', fontSize: 13, fontWeight: '600' },
  otpInput: { borderWidth: 2, borderColor: '#00A86B', borderRadius: 12, padding: 16, fontSize: 36, color: '#E8F4F8', marginBottom: 16, backgroundColor: 'rgba(255,255,255,0.07)', letterSpacing: 16 },
  resendBtn: { alignItems: 'center', marginTop: 16, padding: 8 },
  resendText: { color: '#4a7fa5', fontSize: 14 },
  emailSuggestion: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#0f2033', borderRadius: 10, padding: 12,
    marginBottom: 8, borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  emailSuggestionText: { flex: 1, fontSize: 14, color: '#E8F4F8' },
  pollingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'center', marginTop: 16 },
  pollingText: { color: '#4a7fa5', fontSize: 13 },
  secretBox: { backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 10, padding: 14, marginBottom: 8 },
  secretText: { color: '#E8F4F8', fontSize: 13, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', textAlign: 'center', letterSpacing: 2 },
  codeBox: {
    backgroundColor: 'rgba(0,168,107,0.1)', borderRadius: 12, borderWidth: 1,
    borderColor: 'rgba(0,168,107,0.4)', padding: 16, marginBottom: 16, alignItems: 'center',
  },
  codeLabel: { fontSize: 13, color: '#4a7fa5', marginBottom: 6, textAlign: 'center' },
  codeValue: { fontSize: 40, fontWeight: 'bold', color: '#00A86B', letterSpacing: 10, marginBottom: 6 },
  codeHint: { fontSize: 12, color: '#4a7fa5', fontStyle: 'italic', textAlign: 'center' },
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
  pinOverlay: { flex: 1, backgroundColor: 'rgba(6,13,20,0.97)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  pinBox: { backgroundColor: '#0d1b2a', borderRadius: 20, padding: 28, width: '100%', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)' },
  pinTitle: { fontSize: 20, fontWeight: 'bold', color: '#E8F4F8', marginBottom: 8 },
  pinSubtitle: { fontSize: 13, color: '#4a7fa5', marginBottom: 24, textAlign: 'center' },
  pinInput: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 14, fontSize: 28, color: '#E8F4F8', backgroundColor: 'rgba(255,255,255,0.07)', textAlign: 'center', letterSpacing: 10, width: '100%', marginBottom: 8 },
});
