import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  TextInput, StatusBar, Keyboard, Image, AppState, Alert, Modal, ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { listenChatList, markAsDelivered, getParticipantNames } from '../services/messagingService';
import { useAuth } from '../hooks/useAuth';
import { formatDistanceToNow } from 'date-fns';
import { useLanguage } from '../i18n/LanguageContext';
import {
  collection, query, where, onSnapshot as fsOnSnapshot,
  doc, updateDoc, serverTimestamp,
} from 'firebase/firestore';
import { db } from '../config/firebase';

export default function ChatListScreen({ navigation }) {
  const { user } = useAuth();
  const { t, locale } = useLanguage();
  const [chats, setChats] = useState([]);
  const [search, setSearch] = useState('');
  const [missedCallCount, setMissedCallCount] = useState(0);
  const [latestMissedCall, setLatestMissedCall] = useState(null);
  const searchRef = useRef(null);
  const [nameCache, setNameCache] = useState({});
  const nameCacheRef = useRef({});
  const deliveredRef = useRef({});

  // Online status map
  const [onlineMap, setOnlineMap] = useState({});
  const onlineUnsubsRef = useRef({});

  // Pin / archive state
  const [pinnedIds, setPinnedIds] = useState([]);
  const [archivedIds, setArchivedIds] = useState([]);
  const [showArchived, setShowArchived] = useState(false);

  // ── Load pinned / archived from AsyncStorage ───────────────────────────

  useEffect(() => {
    AsyncStorage.getItem('pinnedChats').then(v => {
      if (v) setPinnedIds(JSON.parse(v));
    }).catch(() => {});
    AsyncStorage.getItem('archivedChats').then(v => {
      if (v) setArchivedIds(JSON.parse(v));
    }).catch(() => {});
  }, []);

  // ── Pin/archive helpers ───────────────────────────────────────────────────

  async function togglePin(chatId) {
    const next = pinnedIds.includes(chatId)
      ? pinnedIds.filter(id => id !== chatId)
      : [...pinnedIds, chatId];
    setPinnedIds(next);
    await AsyncStorage.setItem('pinnedChats', JSON.stringify(next)).catch(() => {});
  }

  async function archiveChat(chatId) {
    const nextPinned = pinnedIds.filter(id => id !== chatId);
    setPinnedIds(nextPinned);
    await AsyncStorage.setItem('pinnedChats', JSON.stringify(nextPinned)).catch(() => {});

    const nextArchived = archivedIds.includes(chatId)
      ? archivedIds
      : [...archivedIds, chatId];
    setArchivedIds(nextArchived);
    await AsyncStorage.setItem('archivedChats', JSON.stringify(nextArchived)).catch(() => {});
  }

  async function unarchiveChat(chatId) {
    const next = archivedIds.filter(id => id !== chatId);
    setArchivedIds(next);
    await AsyncStorage.setItem('archivedChats', JSON.stringify(next)).catch(() => {});
  }

  function handleLongPress(item) {
    const chatId = item.id;
    const isPinned = pinnedIds.includes(chatId);
    Alert.alert(
      getOtherName(item),
      '',
      [
        {
          text: isPinned ? 'Unpin' : 'Pin',
          onPress: () => togglePin(chatId),
        },
        {
          text: 'Archive',
          onPress: () => archiveChat(chatId),
        },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  }

  // ── AppState → presence ───────────────────────────────────────────────────

  useEffect(() => {
    if (!user?.uid) return;

    async function setOnline(isOnline) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          online: isOnline,
          lastSeen: serverTimestamp(),
        });
      } catch (_) {}
    }

    setOnline(true);

    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setOnline(true);
      } else if (state === 'background' || state === 'inactive') {
        setOnline(false);
      }
    });

    return () => {
      sub.remove();
      setOnline(false);
    };
  }, [user?.uid]);

  // ── Chat list listener ────────────────────────────────────────────────────

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = listenChatList(user.uid, list => {
      setChats(list);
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

  // ── Contact online listeners ──────────────────────────────────────────────

  useEffect(() => {
    if (!user?.uid) return;

    const contactUids = chats
      .filter(c => !c.isGroup)
      .map(c => (c.participants || []).find(id => id !== user.uid))
      .filter(Boolean);

    contactUids.forEach(uid => {
      if (onlineUnsubsRef.current[uid]) return;
      const unsub = fsOnSnapshot(doc(db, 'users', uid), snap => {
        if (snap.exists()) {
          const online = snap.data().online === true;
          setOnlineMap(prev => ({ ...prev, [uid]: online }));
        }
      }, () => {});
      onlineUnsubsRef.current[uid] = unsub;
    });

    Object.keys(onlineUnsubsRef.current).forEach(uid => {
      if (!contactUids.includes(uid)) {
        onlineUnsubsRef.current[uid]();
        delete onlineUnsubsRef.current[uid];
        setOnlineMap(prev => {
          const next = { ...prev };
          delete next[uid];
          return next;
        });
      }
    });
  }, [chats, user?.uid]);

  useEffect(() => {
    return () => {
      Object.values(onlineUnsubsRef.current).forEach(fn => fn());
      onlineUnsubsRef.current = {};
    };
  }, []);

  // ── Missed call listener ──────────────────────────────────────────────────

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

  // ── Name cache ────────────────────────────────────────────────────────────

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
        nameCacheRef.current[uid] = true;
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

  // ── Build sorted list (pinned first, exclude archived) ───────────────────

  const visibleChats = (search.trim()
    ? chats.filter(c => {
        const other = getOtherName(c);
        const msg = c.lastMessage?.text || '';
        const q = search.toLowerCase();
        return other.toLowerCase().includes(q) || msg.toLowerCase().includes(q);
      })
    : chats
  ).filter(c => !archivedIds.includes(c.id));

  const sortedChats = [...visibleChats].sort((a, b) => {
    const aPinned = pinnedIds.includes(a.id) ? 1 : 0;
    const bPinned = pinnedIds.includes(b.id) ? 1 : 0;
    return bPinned - aPinned;
  });

  const archivedChats = chats.filter(c => archivedIds.includes(c.id));

  // Total unread across all visible chats
  const totalUnread = sortedChats.reduce((sum, c) => sum + getUnreadCount(c), 0);

  function navigateToChat(item) {
    const unread = getUnreadCount(item);
    const screen = item.isGroup ? 'GroupChat' : 'Chat';
    navigation.navigate(screen, {
      chatId: item.id,
      chatName: getOtherName(item),
      contactUid: getOtherId(item),
      hasUnread: unread > 0,
    });
  }

  function getLastMessagePreview(item) {
    const last = item.lastMessage;
    if (!last) return '';
    if (last.type === 'call') {
      return last.callType === 'video' ? '📹 Video call' : '📞 Voice call';
    }
    if (last.type === 'voice' || last.type === 'audio') return '🎤 Voice note';
    if (last.type === 'image') return '📷 Photo';
    if (last.type === 'video') return '📹 Video';
    if (last.type === 'document') return '📄 Document';
    if (last.type === 'location') return '📍 Location';
    return last.text || '';
  }

  function renderChatItem({ item }) {
    const name = getOtherName(item);
    const preview = getLastMessagePreview(item);
    const time = formatTime(item.lastMessage?.createdAt || item.updatedAt);
    const unread = getUnreadCount(item);
    const contactUid = getOtherId(item);
    const isOnline = !item.isGroup && contactUid && onlineMap[contactUid] === true;
    const isPinned = pinnedIds.includes(item.id);

    return (
      <TouchableOpacity
        style={styles.chatItem}
        onPress={() => navigateToChat(item)}
        onLongPress={() => handleLongPress(item)}
        delayLongPress={350}
      >
        <View style={styles.avatarContainer}>
          {item.photoURL ? (
            <Image source={{ uri: item.photoURL }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, item.isGroup && { backgroundColor: '#1565c0' }]}>
              {item.isGroup
                ? <Ionicons name="people" size={22} color="#fff" />
                : <Text style={styles.avatarText}>{name.charAt(0).toUpperCase()}</Text>
              }
            </View>
          )}
          {isOnline && <View style={styles.onlineDot} />}
        </View>
        <View style={styles.chatInfo}>
          <View style={styles.chatTop}>
            <Text style={[styles.chatName, unread > 0 && styles.chatNameBold]} numberOfLines={1}>
              {isPinned ? '📌 ' : ''}{name}
            </Text>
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
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />

      {/* WhatsApp-style header */}
      <View style={styles.header}>
        <Text style={styles.appTitle}>HowFar</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity style={styles.headerIconBtn} onPress={() => navigation.navigate('Contacts')}>
            <Ionicons name="camera-outline" size={22} color="#E8F4F8" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerIconBtn}
            onPress={() => Alert.alert('Menu', '', [
              { text: 'New group', onPress: () => navigation.navigate('Contacts') },
              { text: '📢 New Broadcast', onPress: () => navigation.navigate('Broadcast') },
              { text: 'Archived chats', onPress: () => setShowArchived(true) },
              { text: 'Settings', onPress: () => navigation.navigate('Settings') },
              { text: 'Cancel', style: 'cancel' },
            ])}
          >
            <Ionicons name="ellipsis-vertical" size={22} color="#E8F4F8" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Persistent search bar below header */}
      <View style={styles.searchBar}>
        <Ionicons name="search" size={16} color="#4a7fa5" style={{ marginRight: 8 }} />
        <TextInput
          ref={searchRef}
          style={styles.searchInput}
          placeholder="Search"
          value={search}
          onChangeText={setSearch}
          placeholderTextColor="#4a7fa5"
          lang={locale}
          autoCorrect={true}
          keyboardType="default"
          returnKeyType="search"
          onSubmitEditing={Keyboard.dismiss}
        />
        {search.length > 0 && (
          <TouchableOpacity onPress={() => { setSearch(''); Keyboard.dismiss(); }}>
            <Ionicons name="close" size={18} color="#4a7fa5" />
          </TouchableOpacity>
        )}
      </View>

      <FlatList
        data={sortedChats}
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
        renderItem={renderChatItem}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
        ListFooterComponent={
          archivedChats.length > 0 ? (
            <TouchableOpacity style={styles.archivedRow} onPress={() => setShowArchived(true)}>
              <Ionicons name="archive-outline" size={20} color="#4a7fa5" />
              <Text style={styles.archivedRowText}>Archived ({archivedChats.length})</Text>
              <Ionicons name="chevron-forward" size={16} color="#4a7fa5" />
            </TouchableOpacity>
          ) : null
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="chatbubbles-outline" size={64} color="#4a7fa5" />
            <Text style={styles.emptyText}>{t('noChats')}</Text>
            <Text style={styles.emptyHint}>{t('startConversation')}</Text>
          </View>
        }
      />

      {/* FAB */}
      <TouchableOpacity style={styles.fab} onPress={() => navigation.navigate('Contacts')}>
        <Ionicons name="create-outline" size={26} color="#fff" />
      </TouchableOpacity>

      {/* Archived chats modal */}
      <Modal visible={showArchived} animationType="slide" transparent onRequestClose={() => setShowArchived(false)}>
        <View style={styles.archiveModalOverlay}>
          <View style={styles.archiveModalBox}>
            <View style={styles.archiveModalHeader}>
              <Text style={styles.archiveModalTitle}>Archived Chats</Text>
              <TouchableOpacity onPress={() => setShowArchived(false)}>
                <Ionicons name="close" size={24} color="#4a7fa5" />
              </TouchableOpacity>
            </View>
            <ScrollView>
              {archivedChats.map(item => {
                const name = getOtherName(item);
                const preview = getLastMessagePreview(item);
                const unread = getUnreadCount(item);
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={styles.chatItem}
                    onPress={() => { setShowArchived(false); navigateToChat(item); }}
                    onLongPress={() => {
                      Alert.alert(name, '', [
                        { text: 'Unarchive', onPress: () => unarchiveChat(item.id) },
                        { text: 'Cancel', style: 'cancel' },
                      ]);
                    }}
                  >
                    <View style={styles.avatarContainer}>
                      <View style={[styles.avatar, item.isGroup && { backgroundColor: '#1565c0' }]}>
                        {item.isGroup
                          ? <Ionicons name="people" size={22} color="#fff" />
                          : <Text style={styles.avatarText}>{name.charAt(0).toUpperCase()}</Text>
                        }
                      </View>
                    </View>
                    <View style={styles.chatInfo}>
                      <View style={styles.chatTop}>
                        <Text style={styles.chatName} numberOfLines={1}>{name}</Text>
                      </View>
                      <View style={styles.chatBottom}>
                        <Text style={styles.chatPreview} numberOfLines={1}>{preview}</Text>
                        {unread > 0 && (
                          <View style={styles.unreadBadge}>
                            <Text style={styles.unreadBadgeText}>{unread}</Text>
                          </View>
                        )}
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },

  // WhatsApp-style header
  header: {
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 10,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0d1b2a',
  },
  appTitle: {
    color: '#00A86B',
    fontSize: 24,
    fontWeight: 'bold',
    letterSpacing: 0.3,
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  headerIconBtn: { padding: 8 },

  // Persistent search bar
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.07)',
    marginHorizontal: 12,
    marginVertical: 8,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  searchInput: { flex: 1, fontSize: 15, color: '#E8F4F8' },

  // Chat list items
  chatItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
    backgroundColor: '#060d14',
  },
  avatarContainer: { position: 'relative' },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#00A86B',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  onlineDot: {
    position: 'absolute',
    bottom: 1,
    right: 1,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#00A86B',
    borderWidth: 2,
    borderColor: '#060d14',
  },
  chatInfo: { flex: 1 },
  chatTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  chatBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chatName: { fontSize: 15, fontWeight: '600', color: '#E8F4F8', flex: 1 },
  chatNameBold: { fontWeight: '800' },
  chatTime: { fontSize: 11, color: '#4a7fa5' },
  chatTimeGreen: { color: '#00A86B', fontWeight: '700' },
  chatPreview: { fontSize: 13, color: '#4a7fa5', flex: 1 },
  chatPreviewBold: { fontWeight: '700', color: '#4a7fa5' },
  sep: { height: 1, backgroundColor: 'rgba(255,255,255,0.07)', marginLeft: 70 },

  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 48, marginTop: 60 },
  emptyText: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8', marginTop: 16 },
  emptyHint: { fontSize: 13, color: '#4a7fa5', marginTop: 6 },

  // FAB
  fab: {
    position: 'absolute',
    bottom: 20,
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#00A86B',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 6,
    shadowColor: '#00A86B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 4,
  },

  unreadBadge: {
    backgroundColor: '#00A86B',
    borderRadius: 12,
    minWidth: 20,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 5,
  },
  unreadBadgeText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },

  missedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#c62828',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  missedBannerText: { color: '#fff', fontSize: 13, fontWeight: '600', flex: 1 },

  archivedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#060d14',
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
  },
  archivedRowText: { flex: 1, fontSize: 15, color: '#4a7fa5', fontWeight: '600' },

  archiveModalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  archiveModalBox: {
    backgroundColor: '#0d1b2a',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '80%',
  },
  archiveModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  archiveModalTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
});
