import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, StatusBar, Alert, Switch, ScrollView, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { signOut, updateUserProfile } from '../services/authService';
import { useAuth } from '../hooks/useAuth';

export default function SettingsScreen({ navigation }) {
  const { user } = useAuth();
  const [editName, setEditName] = useState(false);
  const [newName, setNewName] = useState('');

  async function handleSignOut() {
    Alert.alert('Sign Out', 'Are you sure?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: async () => {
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

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#005c38" />
      <LinearGradient colors={['#008751', '#005c38']} style={styles.header}>
        <Text style={styles.headerTitle}>Settings</Text>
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

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Account</Text>
          <TouchableOpacity style={styles.row} onPress={handleSignOut}>
            <Ionicons name="log-out-outline" size={22} color="#c62828" />
            <Text style={[styles.rowText, { color: '#c62828' }]}>Sign Out</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>About</Text>
          <View style={styles.row}>
            <Ionicons name="information-circle-outline" size={22} color="#666" />
            <View style={styles.rowRight}>
              <Text style={styles.rowText}>HowFar Messenger</Text>
              <Text style={styles.rowSub}>by Obosa • Version 1.0.0</Text>
            </View>
          </View>
        </View>
      </ScrollView>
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
});
