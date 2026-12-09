import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, Alert, Image, ActivityIndicator,
} from 'react-native';
import { signIn } from '../services/authService';

const COUNTRIES = [
  { name: 'Nigeria', code: '+234', flag: '🇳🇬' },
  { name: 'India', code: '+91', flag: '🇮🇳' },
  { name: 'Ghana', code: '+233', flag: '🇬🇭' },
  { name: 'Kenya', code: '+254', flag: '🇰🇪' },
  { name: 'South Africa', code: '+27', flag: '🇿🇦' },
  { name: 'United Kingdom', code: '+44', flag: '🇬🇧' },
  { name: 'United States', code: '+1', flag: '🇺🇸' },
];

export default function AuthScreen() {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [countryCode, setCountryCode] = useState('+234');
  const [loading, setLoading] = useState(false);

  async function handleSignIn() {
    if (!phone.trim()) return Alert.alert('Error', 'Enter your phone number');
    if (!name.trim()) return Alert.alert('Error', 'Enter your display name');
    setLoading(true);
    try {
      const local = phone.replace(/^0/, '');
      const full = `${countryCode}${local}`;
      await signIn(full, name.trim());
    } catch (err) {
      Alert.alert('Error', err.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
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
          placeholderTextColor="#aaa"
        />

        <Text style={styles.label}>Phone Number</Text>
        <View style={styles.phoneRow}>
          <TouchableOpacity style={styles.countryBtn} onPress={() => {}}>
            <Text style={styles.countryText}>{countryCode}</Text>
          </TouchableOpacity>
          <TextInput
            style={[styles.input, { flex: 1, marginLeft: 8 }]}
            placeholder="8012345678"
            keyboardType="phone-pad"
            value={phone}
            onChangeText={setPhone}
            placeholderTextColor="#aaa"
          />
        </View>

        <TouchableOpacity style={[styles.btn, loading && styles.btnDisabled]} onPress={handleSignIn} disabled={loading}>
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Get Started</Text>}
        </TouchableOpacity>

        <Text style={styles.hint}>Your number identifies you on HowFar. Anyone who knows your number can message you.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  header: { backgroundColor: '#008751', paddingTop: 60, paddingBottom: 24, alignItems: 'center' },
  logo: { width: 70, height: 70, marginBottom: 10 },
  appName: { fontSize: 22, fontWeight: 'bold', color: '#fff' },
  tagline: { fontSize: 12, color: 'rgba(255,255,255,0.8)', fontStyle: 'italic' },
  form: { padding: 24 },
  title: { fontSize: 20, fontWeight: 'bold', color: '#1a1a1a', marginBottom: 6 },
  subtitle: { fontSize: 13, color: '#666', marginBottom: 24 },
  label: { fontSize: 13, fontWeight: '600', color: '#333', marginBottom: 6 },
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 10, padding: 14, fontSize: 16, color: '#1a1a1a', marginBottom: 16 },
  phoneRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  countryBtn: { borderWidth: 1, borderColor: '#ddd', borderRadius: 10, padding: 14 },
  countryText: { fontSize: 16, color: '#1a1a1a', fontWeight: '600' },
  btn: { backgroundColor: '#008751', borderRadius: 12, padding: 18, alignItems: 'center', marginTop: 8 },
  btnDisabled: { opacity: 0.6 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: 'bold' },
  hint: { marginTop: 20, fontSize: 12, color: '#888', textAlign: 'center', lineHeight: 18 },
});
