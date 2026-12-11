import React, { useState, useRef } from 'react';
import {
  View, Text, TextInput, FlatList, TouchableOpacity,
  StyleSheet, StatusBar, ActivityIndicator, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
  const debounceRef = useRef(null);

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
    } catch (err) {
      Alert.alert('Error', 'Could not open chat. Please try again.');
    }
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#005c38" />
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.title}>{t('newChat')}</Text>
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color="#888" style={{ marginRight: 8 }} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search by name or number..."
          placeholderTextColor="#aaa"
          value={query}
          onChangeText={handleChange}
          keyboardType={keyboardType}
          autoFocus
        />
        {query.length > 0 && (
          <TouchableOpacity onPress={() => { setQuery(''); setResults([]); }}>
            <Ionicons name="close-circle" size={18} color="#aaa" />
          </TouchableOpacity>
        )}
      </View>

      {loading && (
        <View style={styles.loadingRow}>
          <ActivityIndicator color="#008751" />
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
          <Ionicons name="people-outline" size={48} color="#ccc" />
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
                <Ionicons name="chatbubble-outline" size={20} color="#008751" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.callBtn} onPress={() => navigation.navigate('Call', {
                callId: `${user?.uid}_${item.uid}_${Date.now()}`,
                callType: 'voice',
                callerId: user?.uid,
                calleeId: item.uid,
                callerName: user?.displayName || 'User',
                isCallee: false,
              })}>
                <Ionicons name="call-outline" size={20} color="#008751" />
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
  root: { flex: 1, backgroundColor: '#0A0A0A' },
  header: { backgroundColor: '#008751', flexDirection: 'row', alignItems: 'center', paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 14, paddingHorizontal: 14, gap: 12 },
  backBtn: { padding: 4 },
  title: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  searchBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1C1C1C', margin: 12, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  searchInput: { flex: 1, fontSize: 15, color: '#E8E8E8' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: 16, gap: 8 },
  loadingText: { color: '#8E8E8E', fontSize: 14 },
  empty: { alignItems: 'center', padding: 32 },
  emptyText: { fontSize: 16, fontWeight: '600', color: '#E8E8E8' },
  emptyHint: { fontSize: 13, color: '#8E8E8E', marginTop: 4 },
  hint: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  hintText: { fontSize: 14, color: '#8E8E8E', textAlign: 'center', paddingHorizontal: 32 },
  resultItem: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#008751', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  info: { flex: 1 },
  name: { fontSize: 15, fontWeight: '600', color: '#E8E8E8' },
  phone: { fontSize: 12, color: '#8E8E8E', marginTop: 2 },
  actions: { flexDirection: 'row', gap: 8 },
  chatBtn: { padding: 8, borderRadius: 20, backgroundColor: '#1C2E24' },
  callBtn: { padding: 8, borderRadius: 20, backgroundColor: '#1C2E24' },
  sep: { height: 1, backgroundColor: '#2C2C2C', marginLeft: 74 },
});
