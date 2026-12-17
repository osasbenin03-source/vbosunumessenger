import React, { useState, useEffect } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  TextInput, Alert, ActivityIndicator, StatusBar,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from '../hooks/useAuth';
import { getOrCreateChat, sendMessage } from '../services/messagingService';

export default function BroadcastScreen({ navigation }) {
  const { user } = useAuth();
  const [contacts, setContacts] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const q = query(collection(db, 'publicProfiles'), limit(50));
        const snap = await getDocs(q);
        const list = snap.docs
          .map(d => ({ uid: d.id, ...d.data() }))
          .filter(c => c.uid !== user?.uid);
        setContacts(list);
      } catch (_) {}
      setLoading(false);
    })();
  }, []);

  const filtered = search
    ? contacts.filter(c =>
        (c.displayName || '').toLowerCase().includes(search.toLowerCase()) ||
        (c.phoneNumber || '').includes(search))
    : contacts;

  function toggleSelect(uid) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else if (next.size < 256) next.add(uid);
      else Alert.alert('Limit', 'Maximum 256 recipients per broadcast');
      return next;
    });
  }

  async function handleSend() {
    if (!message.trim()) return Alert.alert('Error', 'Enter a message');
    if (selected.size === 0) return Alert.alert('Error', 'Select at least one recipient');
    setSending(true);
    const recipients = [...selected];
    let sent = 0;
    for (const uid of recipients) {
      setProgress(`Sending ${sent + 1}/${recipients.length}...`);
      try {
        const chatId = await getOrCreateChat(user.uid, uid);
        await sendMessage(chatId, { senderId: user.uid, text: message.trim(), type: 'text' });
        sent++;
      } catch (_) {}
    }
    setSending(false);
    setProgress('');
    Alert.alert('Done', `Broadcast sent to ${sent} contact${sent !== 1 ? 's' : ''}.`, [
      { text: 'OK', onPress: () => navigation.goBack() },
    ]);
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={24} color="#E8F4F8" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>New Broadcast</Text>
        <Text style={styles.selectedCount}>{selected.size} selected</Text>
      </View>

      <View style={styles.searchBar}>
        <Ionicons name="search" size={16} color="#4a7fa5" style={{ marginRight: 8 }} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search contacts..."
          placeholderTextColor="#4a7fa5"
          value={search}
          onChangeText={setSearch}
        />
      </View>

      {loading ? (
        <ActivityIndicator color="#00A86B" style={{ marginTop: 40 }} />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={i => i.uid}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.row} onPress={() => toggleSelect(item.uid)}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{(item.displayName || '?').charAt(0).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{item.displayName || item.phoneNumber || item.uid}</Text>
                <Text style={styles.phone}>{item.phoneNumber || ''}</Text>
              </View>
              <View style={[styles.checkbox, selected.has(item.uid) && styles.checkboxSelected]}>
                {selected.has(item.uid) && <Ionicons name="checkmark" size={16} color="#fff" />}
              </View>
            </TouchableOpacity>
          )}
          ItemSeparatorComponent={() => <View style={styles.sep} />}
        />
      )}

      <View style={styles.footer}>
        <TextInput
          style={styles.msgInput}
          placeholder="Type a message..."
          placeholderTextColor="#4a7fa5"
          value={message}
          onChangeText={setMessage}
          multiline
        />
        <TouchableOpacity
          style={[styles.sendBtn, (sending || !message.trim() || selected.size === 0) && styles.sendBtnDisabled]}
          onPress={handleSend}
          disabled={sending || !message.trim() || selected.size === 0}
        >
          {sending
            ? <ActivityIndicator color="#fff" size="small" />
            : <Ionicons name="send" size={20} color="#fff" />}
        </TouchableOpacity>
      </View>
      {progress ? <Text style={styles.progress}>{progress}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0d1b2a', paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 12, paddingHorizontal: 16, gap: 12 },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
  selectedCount: { fontSize: 13, color: '#00A86B', fontWeight: '600' },
  searchBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.07)', margin: 12, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  searchInput: { flex: 1, fontSize: 15, color: '#E8F4F8' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  name: { fontSize: 15, fontWeight: '600', color: '#E8F4F8' },
  phone: { fontSize: 12, color: '#4a7fa5', marginTop: 1 },
  checkbox: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: '#4a7fa5', justifyContent: 'center', alignItems: 'center' },
  checkboxSelected: { backgroundColor: '#00A86B', borderColor: '#00A86B' },
  sep: { height: 1, backgroundColor: 'rgba(255,255,255,0.05)', marginLeft: 70 },
  footer: { flexDirection: 'row', alignItems: 'flex-end', padding: 12, gap: 8, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)', backgroundColor: '#0d1b2a' },
  msgInput: { flex: 1, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, color: '#E8F4F8', maxHeight: 100 },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  sendBtnDisabled: { opacity: 0.4 },
  progress: { textAlign: 'center', color: '#4a7fa5', fontSize: 13, paddingBottom: 8 },
});
