import React, { useState, useEffect } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  TextInput, StatusBar, Modal, ActivityIndicator, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../hooks/useAuth';
import { listenChatList, createGroup } from '../services/messagingService';
import { searchContacts } from '../services/contactsService';
import { formatDistanceToNow } from 'date-fns';
import { useLanguage } from '../i18n/LanguageContext';

function GroupAvatar({ name, size = 50 }) {
  const initials = (name || 'G')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0].toUpperCase())
    .join('');
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.36 }]}>{initials}</Text>
    </View>
  );
}

export default function GroupsScreen({ navigation }) {
  const { user } = useAuth();
  const { t, locale } = useLanguage();
  const [groups, setGroups] = useState([]);
  const [showCreate, setShowCreate] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [memberQuery, setMemberQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [searching, setSearching] = useState(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = listenChatList(user.uid, all => {
      setGroups(all.filter(c => c.isGroup));
    });
    return unsub;
  }, [user?.uid]);

  useEffect(() => {
    if (memberQuery.trim().length < 1) { setSearchResults([]); return; }
    setSearching(true);
    searchContacts(memberQuery.trim(), user?.uid).then(r => {
      setSearchResults(r);
    }).catch(() => {}).finally(() => setSearching(false));
  }, [memberQuery]);

  function toggleMember(contact) {
    setSelectedMembers(prev => {
      const exists = prev.find(m => m.uid === contact.uid);
      return exists ? prev.filter(m => m.uid !== contact.uid) : [...prev, contact];
    });
  }

  async function handleCreate() {
    if (!groupName.trim()) return Alert.alert('Error', 'Please enter a group name');
    // Total members = current user + selected; minimum 2 total means at least 1 selected
    if (selectedMembers.length < 1) return Alert.alert('Error', 'Add at least 1 other member (minimum 2 members total)');
    setCreating(true);
    try {
      const memberUids = selectedMembers.map(m => m.uid);
      const chatId = await createGroup(groupName.trim(), memberUids, user.uid);
      setShowCreate(false);
      setGroupName('');
      setSelectedMembers([]);
      setMemberQuery('');
      navigation.navigate('GroupChat', { chatId, chatName: groupName.trim() });
    } catch (err) {
      Alert.alert('Error', 'Could not create group');
    } finally {
      setCreating(false);
    }
  }

  function formatTime(ts) {
    if (!ts) return '';
    try {
      const date = ts.seconds ? new Date(ts.seconds * 1000) : new Date(ts);
      return formatDistanceToNow(date, { addSuffix: false });
    } catch (_) { return ''; }
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />
      <View style={styles.header}>
        <Text style={styles.headerTitle}>{t('groups')}</Text>
      </View>

      <FlatList
        data={groups}
        keyExtractor={i => i.id}
        renderItem={({ item }) => {
          const preview = item.lastMessage?.text || '';
          const time = formatTime(item.lastMessage?.createdAt || item.updatedAt);
          const memberCount = (item.participants || []).length;
          return (
            <TouchableOpacity
              style={styles.chatItem}
              onPress={() => navigation.navigate('GroupChat', { chatId: item.id, chatName: item.groupName || 'Group' })}
            >
              <GroupAvatar name={item.groupName} />
              <View style={styles.chatInfo}>
                <View style={styles.chatTop}>
                  <Text style={styles.chatName} numberOfLines={1}>{item.groupName || 'Group'}</Text>
                  <Text style={styles.chatTime}>{time}</Text>
                </View>
                <Text style={styles.memberCount}>{memberCount} member{memberCount !== 1 ? 's' : ''}</Text>
                {!!preview && <Text style={styles.chatPreview} numberOfLines={1}>{preview}</Text>}
              </View>
            </TouchableOpacity>
          );
        }}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="people-outline" size={64} color="#4a7fa5" />
            <Text style={styles.emptyText}>{t('noGroups')}</Text>
            <Text style={styles.emptyHint}>{t('startGroup')}</Text>
          </View>
        }
      />

      <TouchableOpacity style={styles.fab} onPress={() => setShowCreate(true)}>
        <Ionicons name="add" size={30} color="#fff" />
      </TouchableOpacity>

      {/* Create Group Modal */}
      <Modal visible={showCreate} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{t('createGroup')}</Text>
              <TouchableOpacity onPress={() => { setShowCreate(false); setGroupName(''); setSelectedMembers([]); setMemberQuery(''); }}>
                <Ionicons name="close" size={24} color="#4a7fa5" />
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.input}
              placeholder={t('groupName')}
              value={groupName}
              onChangeText={setGroupName}
              placeholderTextColor="#4a7fa5"
              lang={locale}
            />

            {selectedMembers.length > 0 && (
              <View style={styles.selectedWrap}>
                {selectedMembers.map(m => (
                  <TouchableOpacity key={m.uid} style={styles.chip} onPress={() => toggleMember(m)}>
                    <Text style={styles.chipText}>{m.displayName || m.phoneNumber}</Text>
                    <Ionicons name="close-circle" size={14} color="#fff" />
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <TextInput
              style={styles.input}
              placeholder={t('searchMembers')}
              value={memberQuery}
              onChangeText={setMemberQuery}
              placeholderTextColor="#4a7fa5"
              lang={locale}
            />

            {searching && <ActivityIndicator color="#00A86B" style={{ marginVertical: 8 }} />}

            <FlatList
              data={searchResults}
              keyExtractor={i => i.uid}
              style={{ maxHeight: 180 }}
              renderItem={({ item }) => {
                const selected = !!selectedMembers.find(m => m.uid === item.uid);
                return (
                  <TouchableOpacity style={styles.resultRow} onPress={() => toggleMember(item)}>
                    <View style={styles.resultAvatar}>
                      <Text style={styles.resultAvatarText}>{(item.displayName || '?').charAt(0).toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.resultName}>{item.displayName || 'User'}</Text>
                      <Text style={styles.resultPhone}>{item.phoneNumber}</Text>
                    </View>
                    {selected && <Ionicons name="checkmark-circle" size={22} color="#00A86B" />}
                  </TouchableOpacity>
                );
              }}
            />

            <TouchableOpacity
              style={[styles.createBtn, creating && { opacity: 0.6 }]}
              onPress={handleCreate}
              disabled={creating}
            >
              {creating ? <ActivityIndicator color="#fff" /> : <Text style={styles.createBtnText}>{t('createGroup')}</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },
  header: { paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 14, paddingHorizontal: 16, backgroundColor: '#0d1b2a' },
  headerTitle: { color: '#E8F4F8', fontSize: 20, fontWeight: 'bold' },
  chatItem: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12, backgroundColor: '#0f2033' },
  avatar: { backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#fff', fontWeight: 'bold' },
  chatInfo: { flex: 1 },
  chatTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
  chatName: { fontSize: 15, fontWeight: '700', color: '#E8F4F8', flex: 1 },
  chatTime: { fontSize: 11, color: '#4a7fa5' },
  memberCount: { fontSize: 12, color: '#00A86B', marginBottom: 1 },
  chatPreview: { fontSize: 13, color: '#4a7fa5' },
  sep: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)', marginLeft: 76 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 48, marginTop: 60 },
  emptyText: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8', marginTop: 16 },
  emptyHint: { fontSize: 13, color: '#4a7fa5', marginTop: 6 },
  fab: { position: 'absolute', bottom: 24, right: 20, width: 56, height: 56, borderRadius: 28, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center', elevation: 6 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  modalBox: { backgroundColor: '#0d1b2a', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, maxHeight: '90%' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
  input: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10, padding: 12, fontSize: 15, color: '#E8F4F8', marginBottom: 10, backgroundColor: 'rgba(255,255,255,0.07)' },
  selectedWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#00A86B', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, gap: 4 },
  chipText: { color: '#fff', fontSize: 13 },
  resultRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12 },
  resultAvatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  resultAvatarText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  resultName: { fontSize: 14, fontWeight: '600', color: '#E8F4F8' },
  resultPhone: { fontSize: 12, color: '#4a7fa5' },
  createBtn: { backgroundColor: '#00A86B', borderRadius: 12, padding: 14, alignItems: 'center', marginTop: 12 },
  createBtnText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
});
