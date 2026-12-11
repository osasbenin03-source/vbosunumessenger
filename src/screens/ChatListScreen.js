import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  TextInput, StatusBar, Keyboard, Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { listenChatList, markAsDelivered, getParticipantNames } from '../services/messagingService';
import { useAuth } from '../hooks/useAuth';
import { formatDistanceToNow } from 'date-fns';
import { useLanguage } from '../i18n/LanguageContext';
import { collection, query, where, onSnapshot as fsOnSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';

export default function ChatListScreen({ navigation }) {
  const { user } = useAuth();
  const { t, locale } = useLanguage();
  const [chats, setChats] = useState([]);
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [missedCallCount, setMissedCallCount] = useState(0);
  const [latestMissedCall, setLatestMissedCall] = useState(null);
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

  // Missed call listener
  useEffect(() => {
    if (!user?.uid) return;
    const q = query(
      collection(db, 'missedCalls'),
      where('calleeId', '==', user.uid)
    );
    const unsub = fsOnSnapshot(q, snap => {
      const unseen = snap.docs.filter(d => !(d.data().seenBy || []).includes(user.uid));
      setMissedCallCount(unseen.length);
      if (unseen.length > 0) {
        // Find most recent by timestamp
        const sorted = unseen.sort((a, b) => {
          const ta = a.data().timestamp?.seconds || 0;
          const tb = b.data().timestamp?.seconds || 0;
          return tb - ta;
        });
        setLatestMissedCall(sorted[0].data());
      } else {
        setLatestMissedCall(null);
      }
    }, () => {});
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
      <StatusBar barStyle="dark-content" backgroundColor="#008751" />
      <LinearGradient colors={['#008751', '#e8f5e9', '#008751']} style={styles.header}>
        <View style={styles.headerLeft}>
          <Image source={require('../../assets/logo.png')} style={styles.headerLogo} resizeMode="contain" />
          <View>
            <Text style={styles.appName}>HowFar Messenger</Text>
            <Text style={styles.tagline}>by Obosa</Text>
            {missedCallCount > 0 && (
              <View style={styles.missedCallBadge}>
                <Ionicons name="call" size={12} color="#fff" />
                <Text style={styles.missedCallText}>{missedCallCount} missed call{missedCallCount > 1 ? 's' : ''}</Text>
              </View>
            )}
          </View>
        </View>
        <TouchableOpacity onPress={() => { setSearching(true); setTimeout(() => searchRef.current?.focus(), 100); }}>
          <Ionicons name="search" size={22} color="#003d20" />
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
            lang={locale}
            autoCorrect={true}
            keyboardType="default"
          />
          <TouchableOpacity onPress={() => { setSearch(''); setSearching(false); Keyboard.dismiss(); }}>
            <Ionicons name="close" size={20} color="#888" />
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        data={filtered}
        keyExtractor={i => i.id}
        ListHeaderComponent={latestMissedCall ? (
          <View style={styles.missedBanner}>
            <Ionicons name="call" size={16} color="#fff" style={{ marginRight: 6 }} />
            <Text style={styles.missedBannerText}>
              Missed call from {latestMissedCall.callerName || 'Unknown'}
              {missedCallCount > 1 ? ` (+${missedCallCount - 1} more)` : ''}
            </Text>
          </View>
        ) : null}
        renderItem={({ item }) => {          const name = getOtherName(item);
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
  root: { flex: 1, backgroundColor: '#0D0D1A' },
  header: { paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  headerLogo: { width: 36, height: 36, borderRadius: 6 },
  appName: { color: '#003d20', fontSize: 18, fontWeight: 'bold' },
  tagline: { color: '#003d20', fontSize: 11, fontStyle: 'italic' },
  missedCallBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#c62828', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, marginTop: 4, gap: 4, alignSelf: 'flex-start' },
  missedCallText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  missedBanner: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#c62828', paddingHorizontal: 16, paddingVertical: 10 },
  missedBannerText: { color: '#fff', fontSize: 13, fontWeight: '600', flex: 1 },
  searchBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1A1A2E', margin: 10, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)' },
  searchInput: { flex: 1, fontSize: 15, color: '#E8E8F0' },
  chatItem: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12, backgroundColor: '#1A1A2E', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', elevation: 4, shadowColor: '#00A86B', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  avatar: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  chatInfo: { flex: 1 },
  chatTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  chatBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chatName: { fontSize: 15, fontWeight: '600', color: '#E8E8F0', flex: 1 },
  chatNameBold: { fontWeight: '800' },
  chatTime: { fontSize: 11, color: '#8888A0' },
  chatTimeGreen: { color: '#00A86B', fontWeight: '700' },
  chatPreview: { fontSize: 13, color: '#8888A0', flex: 1 },
  chatPreviewBold: { fontWeight: '700', color: '#8888A0' },
  sep: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)', marginLeft: 76 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 48, marginTop: 60 },
  emptyText: { fontSize: 18, fontWeight: 'bold', color: '#E8E8F0', marginTop: 16 },
  emptyHint: { fontSize: 13, color: '#8888A0', marginTop: 6 },
  fab: { position: 'absolute', bottom: 24, right: 20, width: 56, height: 56, borderRadius: 28, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center', elevation: 6 },
  unreadBadge: { backgroundColor: '#00A86B', borderRadius: 12, minWidth: 22, height: 22, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 5 },
  unreadBadgeText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
});
