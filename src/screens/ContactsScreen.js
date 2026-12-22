import React, { useEffect, useState, useRef } from 'react';
import {
  View, Text, TextInput, FlatList, TouchableOpacity,
  StyleSheet, StatusBar, ActivityIndicator, Alert, Linking, AppState,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Contacts from 'expo-contacts';
import { searchContacts } from '../services/contactsService';
import { getOrCreateChat } from '../services/messagingService';
import { useAuth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
export default function ContactsScreen({ navigation }) {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [keyboardType, setKeyboardType] = useState('default');
  const [contactsPermission, setContactsPermission] = useState(null);
  const [contactsCanAskAgain, setContactsCanAskAgain] = useState(true);
  const debounceRef = useRef(null);

  useEffect(() => {
    let active = true;
    const refreshPermission = async () => {
      const current = await Contacts.getPermissionsAsync();
      if (!active) return;
      setContactsPermission(current.status);
      setContactsCanAskAgain(current.canAskAgain !== false);
      return current;
    };
    (async () => {
      const current = await refreshPermission();
      if (current && current.status !== 'granted' && current.canAskAgain !== false) {
        const requested = await Contacts.requestPermissionsAsync();
        if (active) {
          setContactsPermission(requested.status);
          setContactsCanAskAgain(requested.canAskAgain !== false);
        }
      }
    })().catch(err => {
      console.warn('[contacts] permission request failed:', err?.message);
    });
    const appStateSubscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshPermission().catch(err => {
          console.warn('[contacts] permission refresh failed:', err?.message);
        });
      }
    });
    return () => {
      active = false;
      appStateSubscription.remove();
    };
  }, []);

  async function requestContactsAccess() {
    try {
      if (!contactsCanAskAgain) {
        await Linking.openSettings();
        return;
      }
      const permission = await Contacts.requestPermissionsAsync();
      setContactsPermission(permission.status);
      setContactsCanAskAgain(permission.canAskAgain !== false);
    } catch (err) {
      console.warn('[contacts] permission request failed:', err?.message);
      Alert.alert('Contacts unavailable', 'Could not open contacts permission settings.');
    }
  }

  function handleChange(text) {
    setQuery(text);
    // Switch to dialpad if typing a number
    const isNum = /^[+\d]/.test(text);
    setKeyboardType(isNum ? 'phone-pad' : 'default');

    clearTimeout(debounceRef.current);
    if (text.trim().length < 1) {
      setResults([]);
      return;
    }
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const found = await searchContacts(text.trim(), user?.uid);
        setResults(found);
      } catch (err) {
        console.warn('[contacts] search error:', err?.message);
      } finally {
        setLoading(false);
      }
    }, 300);
  }

  async function handlePress(contact) {
    if (!user?.uid) return;
    try {
      const chatId = await getOrCreateChat(user.uid, contact.uid);
      navigation.navigate('Chat', {
        chatId,
        chatName: contact.contactName || contact.displayName || contact.phoneNumber,
        contactUid: contact.uid,
      });
    } catch {
      Alert.alert('Error', 'Could not open chat. Please try again.');
    }
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#E8F4F8" />
        </TouchableOpacity>
        <Text style={styles.title}>{t('newChat')}</Text>
      </View>

      {contactsPermission !== 'granted' && (
        <TouchableOpacity style={styles.permissionPrompt} onPress={requestContactsAccess}>
          <Ionicons name="people-outline" size={20} color="#00A86B" />
          <Text style={styles.permissionText}>
            {contactsCanAskAgain
              ? 'Allow contacts access to match saved names with people on HowFar.'
              : 'Enable contacts access in Settings to match saved names.'}
          </Text>
        </TouchableOpacity>
      )}

      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color="#4a7fa5" style={{ marginRight: 8 }} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search by name or number..."
          placeholderTextColor="#4a7fa5"
          value={query}
          onChangeText={handleChange}
          keyboardType={keyboardType}
          autoFocus
        />
        {query.length > 0 && (
          <TouchableOpacity onPress={() => { setQuery(''); setResults([]); }}>
            <Ionicons name="close-circle" size={18} color="#4a7fa5" />
          </TouchableOpacity>
        )}
      </View>

      {loading && (
        <View style={styles.loadingRow}>
          <ActivityIndicator color="#00A86B" />
          <Text style={styles.loadingText}>Searching...</Text>
        </View>
      )}

      {!loading && query.length > 0 && results.length === 0 && (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>No users found</Text>
          <Text style={styles.emptyHint}>Try a different name or number</Text>
        </View>
      )}

      {query.length < 2 && (
        <View style={styles.hint}>
          <Ionicons name="people-outline" size={48} color="#4a7fa5" />
          <Text style={styles.hintText}>Search any registered user by name or number</Text>
        </View>
      )}

      <FlatList
        data={results}
        keyExtractor={i => i.uid}
        renderItem={({ item }) => (
          <TouchableOpacity style={styles.resultItem} onPress={() => handlePress(item)}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{(item.contactName || item.displayName || '?').charAt(0).toUpperCase()}</Text>
            </View>
            <View style={styles.info}>
              <Text style={styles.name}>{item.contactName || item.displayName || 'User'}</Text>
              <Text style={styles.phone}>{item.phoneNumber}</Text>
            </View>
            <View style={styles.actions}>
              <TouchableOpacity style={styles.chatBtn} onPress={() => handlePress(item)}>
                <Ionicons name="chatbubble-outline" size={20} color="#00A86B" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.callBtn} onPress={() => navigation.navigate('Call', {
                callId: `${user?.uid}_${item.uid}_${Date.now()}`,
                callType: 'voice',
                callerId: user?.uid,
                calleeId: item.uid,
                callerName: user?.displayName || 'User',
                isCallee: false,
              })}>
                <Ionicons name="call-outline" size={20} color="#00A86B" />
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        )}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },
  header: { flexDirection: 'row', alignItems: 'center', paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 14, paddingHorizontal: 14, gap: 12, backgroundColor: '#0d1b2a' },
  backBtn: { padding: 4 },
  title: { color: '#E8F4F8', fontSize: 18, fontWeight: 'bold' },
  permissionPrompt: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 12, marginTop: 12, padding: 12, borderRadius: 10, backgroundColor: 'rgba(0,168,107,0.12)' },
  permissionText: { flex: 1, color: '#E8F4F8', fontSize: 13 },
  searchBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0d1b2a', margin: 12, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)' },
  searchInput: { flex: 1, fontSize: 15, color: '#E8F4F8' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: 16, gap: 8 },
  loadingText: { color: '#4a7fa5', fontSize: 14 },
  empty: { alignItems: 'center', padding: 32 },
  emptyText: { fontSize: 16, fontWeight: '600', color: '#E8F4F8' },
  emptyHint: { fontSize: 13, color: '#4a7fa5', marginTop: 4 },
  hint: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  hintText: { fontSize: 14, color: '#4a7fa5', textAlign: 'center', paddingHorizontal: 32 },
  resultItem: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12, backgroundColor: '#0f2033' },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  info: { flex: 1 },
  name: { fontSize: 15, fontWeight: '600', color: '#E8F4F8' },
  phone: { fontSize: 12, color: '#4a7fa5', marginTop: 2 },
  actions: { flexDirection: 'row', gap: 8 },
  chatBtn: { padding: 8, borderRadius: 20, backgroundColor: 'rgba(0,168,107,0.1)' },
  callBtn: { padding: 8, borderRadius: 20, backgroundColor: 'rgba(0,168,107,0.1)' },
  sep: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)', marginLeft: 74 },
});
