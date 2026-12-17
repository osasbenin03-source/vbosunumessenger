import React, { useState, useEffect } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  StatusBar, Alert, Image, Modal, TextInput, KeyboardAvoidingView, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import {
  collection, addDoc, query, where, orderBy, onSnapshot,
  serverTimestamp, Timestamp, updateDoc, doc, getDoc, arrayUnion,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { uploadMedia } from '../services/mediaService';
import { getOrCreateChat, sendMessage } from '../services/messagingService';
import { useAuth } from '../hooks/useAuth';
import TransliteratingInput from '../i18n/TransliteratingInput';

// ─── Midnight Blue palette ────────────────────────────────────────────────────
const C = {
  headerBg:    '#0d1b2a',
  pageBg:      '#060d14',
  surface:     '#0f2033',
  inputRow:    '#0d1b2a',
  inputField:  'rgba(255,255,255,0.07)',
  primaryText: '#E8F4F8',
  secondaryText:'#4a7fa5',
  accent:      '#00A86B',
  border:      'rgba(255,255,255,0.07)',
  modalBg:     '#0d1b2a',
  iconInactive:'#4a7fa5',
};

export default function StatusScreen({ navigation }) {
  const { user } = useAuth();
  const [statuses, setStatuses]       = useState([]);
  const [myStatuses, setMyStatuses]   = useState([]);
  const [composing, setComposing]     = useState(false);
  const [statusText, setStatusText]   = useState('');

  // Reply modal state
  const [replyTarget, setReplyTarget] = useState(null); // { id, uid, displayName }
  const [replyText, setReplyText]     = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  // ── Fetch statuses with privacy filter ──────────────────────────────────────
  useEffect(() => {
    if (!user?.uid) return;
    const expiry = Timestamp.fromDate(new Date(Date.now() - 24 * 60 * 60 * 1000));
    const q = query(
      collection(db, 'statuses'),
      where('expiresAt', '>', expiry),
      orderBy('expiresAt', 'desc'),
    );
    return onSnapshot(q, async snap => {
      const all = snap.docs.map(d => ({ id: d.id, ...d.data() }));

      // Privacy filter: if poster has statusPrivacy == 'private', only show to themselves
      // TODO: extend to full contacts check (fetch current user's contacts list)
      const filtered = await Promise.all(
        all.map(async s => {
          if (s.uid === user.uid) return s; // always show own statuses
          try {
            const userSnap = await getDoc(doc(db, 'users', s.uid));
            if (userSnap.exists() && userSnap.data().statusPrivacy === 'private') {
              return null; // hidden from others
            }
          } catch (_) {}
          return s;
        })
      );

      const visible = filtered.filter(Boolean);
      setMyStatuses(visible.filter(s => s.uid === user.uid));
      setStatuses(visible.filter(s => s.uid !== user.uid));
    });
  }, [user?.uid]);

  // ── Mark status as viewed ───────────────────────────────────────────────────
  async function markViewed(statusId) {
    if (!user?.uid) return;
    try {
      await updateDoc(doc(db, 'statuses', statusId), {
        viewedBy: arrayUnion(user.uid),
      });
    } catch (_) {}
  }

  // ── Show viewers list ───────────────────────────────────────────────────────
  async function showViewers(statusItem) {
    const uids = statusItem.viewedBy || [];
    if (uids.length === 0) {
      Alert.alert('Views', 'Nobody has viewed this status yet.');
      return;
    }
    // Try to fetch display names
    const names = await Promise.all(
      uids.map(async uid => {
        try {
          const snap = await getDoc(doc(db, 'users', uid));
          return snap.exists() ? (snap.data().displayName || snap.data().phoneNumber || uid) : uid;
        } catch (_) {
          return uid;
        }
      })
    );
    Alert.alert(`Views (${uids.length})`, names.join('\n'));
  }

  // ── Post text status ────────────────────────────────────────────────────────
  async function postTextStatus() {
    if (!statusText.trim()) return;
    await addDoc(collection(db, 'statuses'), {
      uid: user.uid,
      displayName: user.displayName || user.phoneNumber,
      type: 'text',
      text: statusText.trim(),
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromDate(new Date(Date.now() + 24 * 60 * 60 * 1000)),
      viewedBy: [],
    });
    setStatusText('');
    setComposing(false);
  }

  // ── Post image status ───────────────────────────────────────────────────────
  async function postImageStatus() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') return;
    const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.7 });
    if (result.canceled) return;
    try {
      const url = await uploadMedia(result.assets[0].uri, 'image', 'statuses');
      await addDoc(collection(db, 'statuses'), {
        uid: user.uid,
        displayName: user.displayName || user.phoneNumber,
        type: 'image',
        mediaUrl: url,
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromDate(new Date(Date.now() + 24 * 60 * 60 * 1000)),
        viewedBy: [],
      });
    } catch (err) {
      Alert.alert('Error', 'Could not post image status');
    }
  }

  // ── Post video status (up to 30 s) ─────────────────────────────────────────
  async function postVideoStatus() {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission needed', 'Camera permission is required to record a video.');
      return;
    }
    try {
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Videos,
        videoMaxDuration: 30,
      });
      if (result.canceled) return;
      const url = await uploadMedia(result.assets[0].uri, 'video', 'statuses');
      await addDoc(collection(db, 'statuses'), {
        uid: user.uid,
        displayName: user.displayName || user.phoneNumber,
        type: 'video',
        mediaUrl: url,
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromDate(new Date(Date.now() + 24 * 60 * 60 * 1000)),
        viewedBy: [],
      });
    } catch (err) {
      Alert.alert('Error', 'Could not post video status');
    }
  }

  // ── Camera button: image or video choice ───────────────────────────────────
  function onCameraPress() {
    Alert.alert('Post Status', 'Choose media type', [
      { text: 'Photo', onPress: postImageStatus },
      { text: 'Video (≤30s)', onPress: postVideoStatus },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  // ── Send reply ──────────────────────────────────────────────────────────────
  async function submitReply() {
    if (!replyText.trim() || !replyTarget) return;
    setSendingReply(true);
    try {
      const chatId = await getOrCreateChat(user.uid, replyTarget.uid);
      await sendMessage(chatId, {
        senderId: user.uid,
        text: replyText.trim(),
        type: 'text',
      });
      setReplyText('');
      setReplyTarget(null);
      Alert.alert('Sent', `Reply sent to ${replyTarget.displayName}`);
    } catch (err) {
      Alert.alert('Error', 'Could not send reply');
    } finally {
      setSendingReply(false);
    }
  }

  // ── Privacy settings ────────────────────────────────────────────────────────
  function openPrivacySettings() {
    Alert.alert('Status Privacy', 'Who can see your status?', [
      {
        text: 'All contacts',
        onPress: async () => {
          try {
            await updateDoc(doc(db, 'users', user.uid), { statusPrivacy: 'all' });
          } catch (_) {}
        },
      },
      {
        text: 'Only me',
        onPress: async () => {
          try {
            await updateDoc(doc(db, 'users', user.uid), { statusPrivacy: 'private' });
          } catch (_) {}
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  // ── Render a single status row ──────────────────────────────────────────────
  function renderStatusItem(s, isMine) {
    return (
      <TouchableOpacity
        key={s.id}
        style={styles.statusItem}
        activeOpacity={0.75}
        onPress={() => { if (!isMine) markViewed(s.id); }}
      >
        <View style={styles.statusAvatar}>
          <Text style={styles.statusAvatarText}>
            {(s.displayName || '?').charAt(0).toUpperCase()}
          </Text>
        </View>

        <View style={styles.statusInfo}>
          <Text style={styles.statusName}>{s.displayName}</Text>
          {s.type === 'text' && (
            <Text style={styles.statusSubText} numberOfLines={2}>{s.text}</Text>
          )}
          {s.type === 'image' && <Text style={styles.statusSubText}>📷 Photo</Text>}
          {s.type === 'video' && (
            <View style={styles.videoLabel}>
              <Ionicons name="play-circle-outline" size={16} color={C.accent} />
              <Text style={[styles.statusSubText, { marginLeft: 4 }]}>Video</Text>
            </View>
          )}
        </View>

        <View style={styles.statusActions}>
          {/* View counter — only on own statuses */}
          {isMine && (
            <TouchableOpacity
              style={styles.viewCount}
              onPress={() => showViewers(s)}
            >
              <Text style={styles.viewCountText}>
                👁 {(s.viewedBy || []).length}
              </Text>
            </TouchableOpacity>
          )}

          {/* Reply button — only on others' statuses */}
          {!isMine && (
            <TouchableOpacity
              style={styles.replyBtn}
              onPress={() => setReplyTarget({ id: s.id, uid: s.uid, displayName: s.displayName })}
            >
              <Ionicons name="arrow-undo-outline" size={18} color={C.accent} />
            </TouchableOpacity>
          )}
        </View>
      </TouchableOpacity>
    );
  }

  // ─────────────────────────────────────────────────────────────────────────────
  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={C.headerBg} />

      {/* Header — solid #0d1b2a, NO gradient */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Status</Text>
        <View style={styles.headerActions}>
          <TouchableOpacity onPress={() => setComposing(true)}>
            <Ionicons name="pencil-outline" size={22} color={C.primaryText} />
          </TouchableOpacity>
          <TouchableOpacity onPress={onCameraPress} style={{ marginLeft: 16 }}>
            <Ionicons name="camera-outline" size={22} color={C.primaryText} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => navigation.navigate('UploadReel')}
            style={{ marginLeft: 16 }}
          >
            <Ionicons name="film-outline" size={22} color={C.primaryText} />
          </TouchableOpacity>
          <TouchableOpacity onPress={openPrivacySettings} style={{ marginLeft: 16 }}>
            <Ionicons name="settings-outline" size={22} color={C.primaryText} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Text composer */}
      {composing && (
        <View style={styles.composer}>
          <TransliteratingInput
            style={styles.composerInput}
            placeholder="What's happening?"
            placeholderTextColor={C.secondaryText}
            value={statusText}
            onChangeText={setStatusText}
            multiline
            autoFocus
          />
          <View style={styles.composerActions}>
            <TouchableOpacity onPress={() => setComposing(false)}>
              <Text style={styles.cancelBtn}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.postBtn} onPress={postTextStatus}>
              <Text style={styles.postBtnText}>Post</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Status list */}
      <FlatList
        data={[
          { id: 'my', title: 'My Status', data: myStatuses, isMine: true },
          { id: 'recent', title: 'Recent Updates', data: statuses, isMine: false },
        ]}
        keyExtractor={i => i.id}
        renderItem={({ item: section }) => (
          <View>
            <Text style={styles.sectionTitle}>{section.title}</Text>
            {section.data.length === 0 ? (
              <Text style={styles.emptySection}>
                {section.id === 'my' ? 'Tap pencil to add a status' : 'No recent updates'}
              </Text>
            ) : (
              section.data.map(s => renderStatusItem(s, section.isMine))
            )}
          </View>
        )}
      />

      {/* Reply modal */}
      <Modal
        visible={!!replyTarget}
        transparent
        animationType="slide"
        onRequestClose={() => setReplyTarget(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={styles.replyModal}>
            <Text style={styles.replyModalTitle}>
              Reply to {replyTarget?.displayName}
            </Text>
            <TextInput
              style={styles.replyInput}
              placeholder="Type a reply…"
              placeholderTextColor={C.secondaryText}
              value={replyText}
              onChangeText={setReplyText}
              multiline
              autoFocus
            />
            <View style={styles.replyModalActions}>
              <TouchableOpacity
                onPress={() => { setReplyTarget(null); setReplyText(''); }}
              >
                <Text style={styles.cancelBtn}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.postBtn, sendingReply && { opacity: 0.6 }]}
                onPress={submitReply}
                disabled={sendingReply}
              >
                <Text style={styles.postBtnText}>Send</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.pageBg },

  // Header — solid, no gradient
  header: {
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: C.headerBg,
  },
  headerTitle: { color: C.primaryText, fontSize: 20, fontWeight: 'bold' },
  headerActions: { flexDirection: 'row' },

  // Composer
  composer: {
    backgroundColor: C.inputRow,
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  composerInput: {
    fontSize: 16,
    minHeight: 60,
    color: C.primaryText,
    backgroundColor: C.inputField,
    borderRadius: 10,
    padding: 10,
  },
  composerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 16,
    marginTop: 8,
  },
  cancelBtn: { color: C.secondaryText, fontSize: 15 },
  postBtn: {
    backgroundColor: C.accent,
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 20,
  },
  postBtnText: { color: '#fff', fontWeight: '600' },

  // List sections
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: C.accent,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: C.surface,
    letterSpacing: 0.5,
  },
  emptySection: { fontSize: 13, color: C.secondaryText, padding: 16 },

  // Status row
  statusItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    backgroundColor: C.surface,
  },
  statusAvatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: C.accent,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: C.accent,
  },
  statusAvatarText: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  statusInfo: { flex: 1 },
  statusName: { fontSize: 15, fontWeight: '600', color: C.primaryText },
  statusSubText: { fontSize: 13, color: C.secondaryText, marginTop: 2 },
  videoLabel: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },

  // Actions inside each row
  statusActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  viewCount: { paddingHorizontal: 6, paddingVertical: 2 },
  viewCountText: { fontSize: 13, color: C.secondaryText },
  replyBtn: { padding: 4 },

  // Reply modal
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  replyModal: {
    backgroundColor: C.modalBg,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 20,
    paddingBottom: 32,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  replyModalTitle: {
    color: C.primaryText,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  replyInput: {
    backgroundColor: C.inputField,
    borderRadius: 10,
    padding: 12,
    color: C.primaryText,
    fontSize: 15,
    minHeight: 70,
    borderWidth: 1,
    borderColor: C.border,
  },
  replyModalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 16,
    marginTop: 12,
  },
});
