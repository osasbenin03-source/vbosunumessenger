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
import { setAppSignedOut } from '../services/authSession';

const COUNTRIES = [
  // Africa
  { code: 'NG', name: 'Nigeria', dial: '+234', flag: '🇳🇬' },
  { code: 'GH', name: 'Ghana', dial: '+233', flag: '🇬🇭' },
  { code: 'KE', name: 'Kenya', dial: '+254', flag: '🇰🇪' },
  { code: 'ZA', name: 'South Africa', dial: '+27', flag: '🇿🇦' },
  { code: 'EG', name: 'Egypt', dial: '+20', flag: '🇪🇬' },
  { code: 'ET', name: 'Ethiopia', dial: '+251', flag: '🇪🇹' },
  { code: 'TZ', name: 'Tanzania', dial: '+255', flag: '🇹🇿' },
  { code: 'UG', name: 'Uganda', dial: '+256', flag: '🇺🇬' },
  { code: 'RW', name: 'Rwanda', dial: '+250', flag: '🇷🇼' },
  { code: 'SN', name: 'Senegal', dial: '+221', flag: '🇸🇳' },
  { code: 'CI', name: "Côte d'Ivoire", dial: '+225', flag: '🇨🇮' },
  { code: 'CM', name: 'Cameroon', dial: '+237', flag: '🇨🇲' },
  { code: 'ZM', name: 'Zambia', dial: '+260', flag: '🇿🇲' },
  { code: 'ZW', name: 'Zimbabwe', dial: '+263', flag: '🇿🇼' },
  { code: 'MZ', name: 'Mozambique', dial: '+258', flag: '🇲🇿' },
  { code: 'AO', name: 'Angola', dial: '+244', flag: '🇦🇴' },
  { code: 'MG', name: 'Madagascar', dial: '+261', flag: '🇲🇬' },
  { code: 'BF', name: 'Burkina Faso', dial: '+226', flag: '🇧🇫' },
  { code: 'ML', name: 'Mali', dial: '+223', flag: '🇲🇱' },
  { code: 'NE', name: 'Niger', dial: '+227', flag: '🇳🇪' },
  { code: 'TD', name: 'Chad', dial: '+235', flag: '🇹🇩' },
  { code: 'SO', name: 'Somalia', dial: '+252', flag: '🇸🇴' },
  { code: 'SS', name: 'South Sudan', dial: '+211', flag: '🇸🇸' },
  { code: 'SD', name: 'Sudan', dial: '+249', flag: '🇸🇩' },
  { code: 'ER', name: 'Eritrea', dial: '+291', flag: '🇪🇷' },
  { code: 'DJ', name: 'Djibouti', dial: '+253', flag: '🇩🇯' },
  { code: 'MR', name: 'Mauritania', dial: '+222', flag: '🇲🇷' },
  { code: 'GM', name: 'Gambia', dial: '+220', flag: '🇬🇲' },
  { code: 'GW', name: 'Guinea-Bissau', dial: '+245', flag: '🇬🇼' },
  { code: 'GN', name: 'Guinea', dial: '+224', flag: '🇬🇳' },
  { code: 'SL', name: 'Sierra Leone', dial: '+232', flag: '🇸🇱' },
  { code: 'LR', name: 'Liberia', dial: '+231', flag: '🇱🇷' },
  { code: 'TG', name: 'Togo', dial: '+228', flag: '🇹🇬' },
  { code: 'BJ', name: 'Benin', dial: '+229', flag: '🇧🇯' },
  { code: 'GA', name: 'Gabon', dial: '+241', flag: '🇬🇦' },
  { code: 'CG', name: 'Congo', dial: '+242', flag: '🇨🇬' },
  { code: 'CD', name: 'DR Congo', dial: '+243', flag: '🇨🇩' },
  { code: 'CF', name: 'Central African Republic', dial: '+236', flag: '🇨🇫' },
  { code: 'GQ', name: 'Equatorial Guinea', dial: '+240', flag: '🇬🇶' },
  { code: 'ST', name: 'São Tomé and Príncipe', dial: '+239', flag: '🇸🇹' },
  { code: 'CV', name: 'Cape Verde', dial: '+238', flag: '🇨🇻' },
  { code: 'MU', name: 'Mauritius', dial: '+230', flag: '🇲🇺' },
  { code: 'SC', name: 'Seychelles', dial: '+248', flag: '🇸🇨' },
  { code: 'KM', name: 'Comoros', dial: '+269', flag: '🇰🇲' },
  { code: 'LS', name: 'Lesotho', dial: '+266', flag: '🇱🇸' },
  { code: 'SZ', name: 'Eswatini', dial: '+268', flag: '🇸🇿' },
  { code: 'BW', name: 'Botswana', dial: '+267', flag: '🇧🇼' },
  { code: 'NA', name: 'Namibia', dial: '+264', flag: '🇳🇦' },
  { code: 'MW', name: 'Malawi', dial: '+265', flag: '🇲🇼' },
  { code: 'LY', name: 'Libya', dial: '+218', flag: '🇱🇾' },
  { code: 'TN', name: 'Tunisia', dial: '+216', flag: '🇹🇳' },
  { code: 'DZ', name: 'Algeria', dial: '+213', flag: '🇩🇿' },
  { code: 'MA', name: 'Morocco', dial: '+212', flag: '🇲🇦' },
  // Rest of World
  { code: 'US', name: 'United States', dial: '+1', flag: '🇺🇸' },
  { code: 'GB', name: 'United Kingdom', dial: '+44', flag: '🇬🇧' },
  { code: 'CA', name: 'Canada', dial: '+1', flag: '🇨🇦' },
  { code: 'AU', name: 'Australia', dial: '+61', flag: '🇦🇺' },
  { code: 'IN', name: 'India', dial: '+91', flag: '🇮🇳' },
  { code: 'CN', name: 'China', dial: '+86', flag: '🇨🇳' },
  { code: 'JP', name: 'Japan', dial: '+81', flag: '🇯🇵' },
  { code: 'KR', name: 'South Korea', dial: '+82', flag: '🇰🇷' },
  { code: 'DE', name: 'Germany', dial: '+49', flag: '🇩🇪' },
  { code: 'FR', name: 'France', dial: '+33', flag: '🇫🇷' },
  { code: 'IT', name: 'Italy', dial: '+39', flag: '🇮🇹' },
  { code: 'ES', name: 'Spain', dial: '+34', flag: '🇪🇸' },
  { code: 'PT', name: 'Portugal', dial: '+351', flag: '🇵🇹' },
  { code: 'BR', name: 'Brazil', dial: '+55', flag: '🇧🇷' },
  { code: 'MX', name: 'Mexico', dial: '+52', flag: '🇲🇽' },
  { code: 'AR', name: 'Argentina', dial: '+54', flag: '🇦🇷' },
  { code: 'RU', name: 'Russia', dial: '+7', flag: '🇷🇺' },
  { code: 'TR', name: 'Turkey', dial: '+90', flag: '🇹🇷' },
  { code: 'SA', name: 'Saudi Arabia', dial: '+966', flag: '🇸🇦' },
  { code: 'AE', name: 'UAE', dial: '+971', flag: '🇦🇪' },
  { code: 'PK', name: 'Pakistan', dial: '+92', flag: '🇵🇰' },
  { code: 'BD', name: 'Bangladesh', dial: '+880', flag: '🇧🇩' },
  { code: 'ID', name: 'Indonesia', dial: '+62', flag: '🇮🇩' },
  { code: 'PH', name: 'Philippines', dial: '+63', flag: '🇵🇭' },
  { code: 'VN', name: 'Vietnam', dial: '+84', flag: '🇻🇳' },
  { code: 'TH', name: 'Thailand', dial: '+66', flag: '🇹🇭' },
  { code: 'MY', name: 'Malaysia', dial: '+60', flag: '🇲🇾' },
  { code: 'SG', name: 'Singapore', dial: '+65', flag: '🇸🇬' },
  { code: 'NZ', name: 'New Zealand', dial: '+64', flag: '🇳🇿' },
  { code: 'NL', name: 'Netherlands', dial: '+31', flag: '🇳🇱' },
  { code: 'BE', name: 'Belgium', dial: '+32', flag: '🇧🇪' },
  { code: 'CH', name: 'Switzerland', dial: '+41', flag: '🇨🇭' },
  { code: 'SE', name: 'Sweden', dial: '+46', flag: '🇸🇪' },
  { code: 'NO', name: 'Norway', dial: '+47', flag: '🇳🇴' },
  { code: 'DK', name: 'Denmark', dial: '+45', flag: '🇩🇰' },
  { code: 'FI', name: 'Finland', dial: '+358', flag: '🇫🇮' },
  { code: 'PL', name: 'Poland', dial: '+48', flag: '🇵🇱' },
  { code: 'UA', name: 'Ukraine', dial: '+380', flag: '🇺🇦' },
  { code: 'IR', name: 'Iran', dial: '+98', flag: '🇮🇷' },
  { code: 'IQ', name: 'Iraq', dial: '+964', flag: '🇮🇶' },
  { code: 'IL', name: 'Israel', dial: '+972', flag: '🇮🇱' },
  { code: 'JO', name: 'Jordan', dial: '+962', flag: '🇯🇴' },
  { code: 'LB', name: 'Lebanon', dial: '+961', flag: '🇱🇧' },
  { code: 'QA', name: 'Qatar', dial: '+974', flag: '🇶🇦' },
  { code: 'KW', name: 'Kuwait', dial: '+965', flag: '🇰🇼' },
  { code: 'BH', name: 'Bahrain', dial: '+973', flag: '🇧🇭' },
  { code: 'OM', name: 'Oman', dial: '+968', flag: '🇴🇲' },
  { code: 'YE', name: 'Yemen', dial: '+967', flag: '🇾🇪' },
];

export default function AuthScreen() {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [selectedCountry, setSelectedCountry] = useState(COUNTRIES[0]);
  const [countryModalVisible, setCountryModalVisible] = useState(false);
  const [countrySearch, setCountrySearch] = useState('');
  const [loading, setLoading] = useState(false);

  // Two-step PIN gate
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinEntry, setPinEntry] = useState('');
  const [pendingUid, setPendingUid] = useState(null);
  const [storedPin, setStoredPin] = useState(null);
  // After PIN verified we call signIn's resolution (auth state listener handles navigation)
  // We just need to show the modal — auth state will propagate once verified

  const filteredCountries = COUNTRIES.filter(c =>
    c.name.toLowerCase().includes(countrySearch.toLowerCase()) ||
    c.dial.includes(countrySearch)
  );

  async function handleSignIn() {
    if (!phone.trim()) return Alert.alert('Error', 'Enter your phone number');
    if (!name.trim()) return Alert.alert('Error', 'Enter your display name');
    setLoading(true);
    try {
      const local = phone.replace(/^0/, '');
      const full = `${selectedCountry.dial}${local}`;
      // signIn resolves with the Firebase user
      const signedInUser = await signIn(full, name.trim());
      const uid = signedInUser?.uid;
      if (uid) {
        // Check for 2-step PIN
        const snap = await getDoc(doc(db, 'users', uid));
        const pin = snap.exists() ? snap.data().twoStepPin : null;
        if (pin) {
          setStoredPin(pin);
          setPendingUid(uid);
          setPinEntry('');
          setShowPinModal(true);
        } else {
          await setAppSignedOut(false);
        }
        // If no PIN, auth state listener navigates the user normally
      }
    } catch (err) {
      Alert.alert('Error', err.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  }

  function handleVerifyPin() {
    if (pinEntry === storedPin) {
      // PIN correct — dismiss overlay; auth state listener has already navigated
      setShowPinModal(false);
      setPinEntry('');
      setStoredPin(null);
      setPendingUid(null);
      setAppSignedOut(false).catch(() => {});
    } else {
      Alert.alert('Wrong PIN', 'Incorrect PIN. Please try again.');
      setPinEntry('');
    }
  }

  function handleSelectCountry(country) {
    setSelectedCountry(country);
    setCountrySearch('');
    setCountryModalVisible(false);
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.header}>
        <Image source={require('../../assets/logo.png')} style={styles.logo} resizeMode="contain" />
        <Text style={styles.appName}>HowFar Messenger</Text>
        <Text style={styles.tagline}>by Obosa</Text>
      </View>

      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Create your account</Text>
        <Text style={styles.subtitle}>No SMS required. Free forever.</Text>

        <Text style={styles.label}>Your Name</Text>
        <TextInput
          style={styles.input}
          placeholder="e.g. Emeka Johnson"
          value={name}
          onChangeText={setName}
          placeholderTextColor="#4a7fa5"
        />

        <Text style={styles.label}>Phone Number</Text>
        <View style={styles.phoneRow}>
          <TouchableOpacity style={styles.countryBtn} onPress={() => setCountryModalVisible(true)}>
            <Text style={styles.countryText}>{selectedCountry.flag} {selectedCountry.dial}</Text>
          </TouchableOpacity>
          <TextInput
            style={[styles.input, { flex: 1, marginLeft: 8 }]}
            placeholder="8012345678"
            keyboardType="phone-pad"
            value={phone}
            onChangeText={setPhone}
            placeholderTextColor="#4a7fa5"
          />
        </View>

        <TouchableOpacity style={[styles.btn, loading && styles.btnDisabled]} onPress={handleSignIn} disabled={loading}>
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Get Started</Text>}
        </TouchableOpacity>

        <Text style={styles.hint}>Your number identifies you on HowFar. Anyone who knows your number can message you.</Text>
      </ScrollView>

      {/* Country picker modal */}
      <Modal
        visible={countryModalVisible}
        animationType="slide"
        onRequestClose={() => setCountryModalVisible(false)}
      >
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
              <TouchableOpacity style={styles.countryRow} onPress={() => handleSelectCountry(item)}>
                <Text style={styles.countryFlag}>{item.flag}</Text>
                <Text style={styles.countryName}>{item.name}</Text>
                <Text style={styles.countryDial}>{item.dial}</Text>
              </TouchableOpacity>
            )}
            ItemSeparatorComponent={() => <View style={styles.rowSep} />}
          />
        </SafeAreaView>
      </Modal>

      {/* Two-step PIN gate overlay */}
      <Modal
        visible={showPinModal}
        animationType="fade"
        transparent
        onRequestClose={() => {/* prevent close without PIN */}}
      >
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
  logo: { width: 120, height: 120, marginBottom: 10, resizeMode: 'contain' },
  appName: { fontSize: 22, fontWeight: 'bold', color: '#E8F4F8' },
  tagline: { fontSize: 12, color: '#4a7fa5', fontStyle: 'italic' },
  form: { padding: 24 },
  title: { fontSize: 20, fontWeight: 'bold', color: '#E8F4F8', marginBottom: 6 },
  subtitle: { fontSize: 13, color: '#4a7fa5', marginBottom: 24 },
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
  btnDisabled: { opacity: 0.6 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: 'bold' },
  hint: { marginTop: 20, fontSize: 12, color: '#4a7fa5', textAlign: 'center', lineHeight: 18 },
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
    backgroundColor: 'rgba(255,255,255,0.07)', margin: 12, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
  },
  modalSearchInput: { flex: 1, fontSize: 15, color: '#E8F4F8' },
  countryRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  countryFlag: { fontSize: 24, marginRight: 12 },
  countryName: { flex: 1, fontSize: 15, color: '#E8F4F8' },
  countryDial: { fontSize: 14, color: '#4a7fa5', fontWeight: '600' },
  rowSep: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)', marginLeft: 56 },
  // PIN overlay
  pinOverlay: {
    flex: 1, backgroundColor: 'rgba(6,13,20,0.97)',
    justifyContent: 'center', alignItems: 'center', padding: 24,
  },
  pinBox: {
    backgroundColor: '#0d1b2a', borderRadius: 20, padding: 28,
    width: '100%', alignItems: 'center',
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  pinTitle: { fontSize: 20, fontWeight: 'bold', color: '#E8F4F8', marginBottom: 8 },
  pinSubtitle: { fontSize: 13, color: '#4a7fa5', marginBottom: 24, textAlign: 'center' },
  pinInput: {
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 14, fontSize: 28,
    color: '#E8F4F8', backgroundColor: 'rgba(255,255,255,0.07)',
    textAlign: 'center', letterSpacing: 10, width: '100%', marginBottom: 8,
  },
});
