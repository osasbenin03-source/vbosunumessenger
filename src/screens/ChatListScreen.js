import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  TextInput, StatusBar, Keyboard,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { listenChatList, markAsDelivered, getParticipantNames } from '../services/messagingService';
import { useAuth } from '../hooks/useAuth';
import { formatDistanceToNow } from 'date-fns';
import { useLanguage } from '../i18n/LanguageContext';

export default function ChatListScreen({ navigation }) {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [chats, setChats] = useState([]);
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const searchRef = useRef(null);
  const [nameCache, setNameCache] = useState({});
  const nameCacheRef = useRef({});
  const deliveredRef = useRef({});

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = listenChatList(user.uid, list => {
      setChats(list);
      // Delivery: mark incoming messages as delivered once the receiver's app sees them
      (list || []).forEach(chat => {
        const last = chat.lastMessage;
        if (!last || last.senderId === user.uid) return;
        const ts = last.createdAt?.seconds || 0;
        if ((deliveredRef.current[chat.id] || 0) >= ts) return;
        deliveredRef.current[chat.id] = ts;
        markAsDelivered(chat.id, user.uid).catch(() => {});
      });
    });
    return unsub;
  }, [user?.uid]);

  // Resolve display names from publicProfiles/{uid} for the other participant of each chat
  useEffect(() => {
    const missing = new Set();
    (chats || []).forEach(chat => {
      if (chat.isGroup) return;
      const otherId = (chat.participants || []).find(id => id !== user?.uid);
      if (otherId && !nameCacheRef.current[otherId]) missing.add(otherId);
    });
    if (missing.size === 0) return;
    (async () => {
      const updates = {};
      for (const uid of missing) {
        nameCacheRef.current[uid] = true; // in-flight marker
        try {
          const names = await getParticipantNames([uid]);
          updates[uid] = names[uid] || 'Unknown';
        } catch (_) {
          updates[uid] = 'Unknown';
        }
      }
      Object.assign(nameCacheRef.current, updates);
      setNameCache({ ...nameCacheRef.current });
    })();
  }, [chats, user?.uid]);

  const filtered = search.trim()
    ? chats.filter(c => {
        const other = getOtherName(c);
        const msg = c.lastMessage?.text || '';
        const q = search.toLowerCase();
        return other.toLowerCase().includes(q) || msg.toLowerCase().includes(q);
      })
    : chats;

  function getOtherId(chat) {
    return (chat.participants || []).find(id => id !== user?.uid);
  }

  function getOtherName(chat) {
    if (chat.isGroup) return chat.groupName || 'Group';
    const otherId = getOtherId(chat);
    return nameCache[otherId] || chat.participantNames?.[otherId] || otherId || 'Unknown';
  }

  function formatTime(ts) {
    if (!ts) return '';
    try {
      const date = ts.seconds ? new Date(ts.seconds * 1000) : new Date(ts);
      return formatDistanceToNow(date, { addSuffix: false });
    } catch (_) { return ''; }
  }

  function getUnreadCount(chat) {
    return chat.unreadCounts?.[user?.uid] || 0;
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#005c38" />
      <LinearGradient colors={['#008751', '#005c38']} style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.appName}>HowFar Messenger</Text>
          <Text style={styles.tagline}>by Obosa</Text>
        </View>
        <TouchableOpacity onPress={() => { setSearching(true); setTimeout(() => searchRef.current?.focus(), 100); }}>
          <Ionicons name="search" size={22} color="#fff" />
        </TouchableOpacity>
      </LinearGradient>

      {searching && (
        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color="#888" style={{ marginRight: 8 }} />
          <TextInput
            ref={searchRef}
            style={styles.searchInput}
            placeholder={t('search') + ' chats...'}
            value={search}
            onChangeText={setSearch}
            placeholderTextColor="#aaa"
            autoFocus
          />
          <TouchableOpacity onPress={() => { setSearch(''); setSearching(false); Keyboard.dismiss(); }}>
            <Ionicons name="close" size={20} color="#888" />
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        data={filtered}
        keyExtractor={i => i.id}
        renderItem={({ item }) => {
          const name = getOtherName(item);
          const preview = item.lastMessage?.text || '';
          const time = formatTime(item.lastMessage?.createdAt || item.updatedAt);
          const unread = getUnreadCount(item);
          return (
            <TouchableOpacity
              style={styles.chatItem}
              onPress={() => {
                const screen = item.isGroup ? 'GroupChat' : 'Chat';
                navigation.navigate(screen, {
                  chatId: item.id,
                  chatName: getOtherName(item),
                  contactUid: getOtherId(item),
                  hasUnread: unread > 0,
                });
              }}
            >
              <View style={[styles.avatar, item.isGroup && { backgroundColor: '#1565c0' }]}>
                {item.isGroup
                  ? <Ionicons name="people" size={22} color="#fff" />
                  : <Text style={styles.avatarText}>{name.charAt(0).toUpperCase()}</Text>
                }
              </View>
              <View style={styles.chatInfo}>
                <View style={styles.chatTop}>
                  <Text style={[styles.chatName, unread > 0 && styles.chatNameBold]} numberOfLines={1}>{name}</Text>
                  <Text style={[styles.chatTime, unread > 0 && styles.chatTimeGreen]}>{time}</Text>
                </View>
                <View style={styles.chatBottom}>
                  <Text style={[styles.chatPreview, unread > 0 && styles.chatPreviewBold]} numberOfLines={1}>{preview}</Text>
                  {unread > 0 && (
                    <View style={styles.unreadBadge}>
                      <Text style={styles.unreadBadgeText}>{unread > 99 ? '99+' : unread}</Text>
                    </View>
                  )}
                </View>
              </View>
            </TouchableOpacity>
          );
        }}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="chatbubbles-outline" size={64} color="#ccc" />
            <Text style={styles.emptyText}>{t('noChats')}</Text>
            <Text style={styles.emptyHint}>{t('startConversation')}</Text>
          </View>
        }
      />

      <TouchableOpacity style={styles.fab} onPress={() => navigation.navigate('Contacts')}>
        <Ionicons name="add" size={30} color="#fff" />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A0A' },
  header: { paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerLeft: {},
  appName: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  tagline: { color: 'rgba(255,255,255,0.75)', fontSize: 11, fontStyle: 'italic' },
  searchBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1C1C1C', margin: 10, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  searchInput: { flex: 1, fontSize: 15, color: '#E8E8E8' },
  chatItem: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  avatar: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#008751', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  chatInfo: { flex: 1 },
  chatTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  chatBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chatName: { fontSize: 15, fontWeight: '600', color: '#E8E8E8', flex: 1 },
  chatNameBold: { fontWeight: '800' },
  chatTime: { fontSize: 11, color: '#8E8E8E' },
  chatTimeGreen: { color: '#008751', fontWeight: '700' },
  chatPreview: { fontSize: 13, color: '#8E8E8E', flex: 1 },
  chatPreviewBold: { fontWeight: '700', color: '#B0B0B0' },
  sep: { height: 1, backgroundColor: '#2C2C2C', marginLeft: 76 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 48, marginTop: 60 },
  emptyText: { fontSize: 18, fontWeight: 'bold', color: '#E8E8E8', marginTop: 16 },
  emptyHint: { fontSize: 13, color: '#8E8E8E', marginTop: 6 },
  fab: { position: 'absolute', bottom: 24, right: 20, width: 56, height: 56, borderRadius: 28, backgroundColor: '#008751', justifyContent: 'center', alignItems: 'center', elevation: 6 },
  unreadBadge: { backgroundColor: '#008751', borderRadius: 12, minWidth: 22, height: 22, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 5 },
  unreadBadgeText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
});
