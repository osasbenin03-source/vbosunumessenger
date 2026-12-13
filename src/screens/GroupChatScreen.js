import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity,
  StyleSheet, StatusBar, KeyboardAvoidingView, Platform,
  Alert, Linking, Image, Modal, ScrollView, TextInput, Clipboard, Dimensions, Share,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Location from 'expo-location';
import { getDoc, doc, updateDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  listenMessages, sendMessage, markAsRead, getParticipantNames,
  listenChatList, addGroupMember, removeGroupMember, makeGroupAdmin,
} from '../services/messagingService';
import { searchContacts } from '../services/contactsService';
import { uploadMedia } from '../services/mediaService';
import { useAuth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import TransliteratingInput from '../i18n/TransliteratingInput';
import UnicodeText from '../i18n/UnicodeText';

const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export default function GroupChatScreen({ navigation, route }) {
  const { chatId, chatName } = route.params || {};
  const { user } = useAuth();
  const { locale, t } = useLanguage();

  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [recording, setRecording] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showAddMember, setShowAddMember] = useState(false);
  const [memberQuery, setMemberQuery] = useState('');
  const [memberResults, setMemberResults] = useState([]);
  const [addingMember, setAddingMember] = useState(false);
  const [memberNames, setMemberNames] = useState({});
  const [participants, setParticipants] = useState([]);
  const flatRef = useRef(null);
  const timerRef = useRef(null);

  // Admin controls state
  const [admins, setAdmins] = useState([]);

  // Group description state
  const [groupDesc, setGroupDesc] = useState('');
  const [editingDesc, setEditingDesc] = useState(false);

  // Poll creation state
  const [showPollModal, setShowPollModal] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);

  // Reply state
  const [replyTo, setReplyTo] = useState(null);

  // Edit state
  const [editingMsg, setEditingMsg] = useState(null);

  // Context menu
  const [contextMsg, setContextMsg] = useState(null);
  const [showContextMenu, setShowContextMenu] = useState(false);

  // Forward state
  const [showForwardPicker, setShowForwardPicker] = useState(false);
  const [forwardMsg, setForwardMsg] = useState(null);
  const [chatList, setChatList] = useState([]);

  // Search state
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Disappearing messages
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showDisappearingModal, setShowDisappearingModal] = useState(false);
  const [disappearingSetting, setDisappearingSetting] = useState('off');

  // Attachment picker
  const [showAttachPicker, setShowAttachPicker] = useState(false);

  // Font size
  const [fontSize, setFontSize] = useState(15);

  // Document preview state
  const [pendingDoc, setPendingDoc] = useState(null);
  const [showDocPreview, setShowDocPreview] = useState(false);

  // GIF modal state
  const [showGifModal, setShowGifModal] = useState(false);
  const [gifQuery, setGifQuery] = useState('');
  const [gifResults, setGifResults] = useState([]);
  const [gifLoading, setGifLoading] = useState(false);

  // Media gallery state
  const [showGallery, setShowGallery] = useState(false);
  const [galleryItem, setGalleryItem] = useState(null);

  const windowWidth = Dimensions.get('window').width;

  // Link previews
  const [linkPreviews, setLinkPreviews] = useState({});
  const fetchedLinks = useRef(new Set());

  // Load participant names, disappearing setting, admins, and description
  useEffect(() => {
    if (!chatId) return;
    getDoc(doc(db, 'chats', chatId)).then(snap => {
      if (!snap.exists()) return;
      const d = snap.data();
      const p = d.participants || [];
      setParticipants(p);
      if (d.disappearing) setDisappearingSetting(d.disappearing);
      if (d.description) setGroupDesc(d.description);
      setAdmins(d.admins || []);
      getParticipantNames(p).then(names => setMemberNames(names));
    }).catch(() => {});

    // Load font size
    AsyncStorage.getItem('fontSize').then(val => {
      if (val) setFontSize(parseInt(val, 10));
    }).catch(() => {});
  }, [chatId]);

  useEffect(() => {
    if (!showAddMember || !memberQuery.trim()) {
      setMemberResults([]);
      return;
    }
    const timer = setTimeout(() => {
      searchContacts(memberQuery.trim(), user?.uid)
        .then(results => setMemberResults(
          results.filter(result => !participants.includes(result.uid))
        ))
        .catch(() => setMemberResults([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [showAddMember, memberQuery, user?.uid, participants]);

  // Listen for chat list (forward picker)
  useEffect(() => {
    if (!user?.uid) return;
    const unsub = listenChatList(user.uid, list => setChatList(list));
    return unsub;
  }, [user?.uid]);

  useEffect(() => {
    if (!chatId) return;
    const unsub = listenMessages(chatId, msgs => {
      setMessages(msgs);
      markAsRead(chatId, user?.uid).catch(() => {});
    });
    return unsub;
  }, [chatId]);

  // Fetch link previews
  useEffect(() => {
    messages.forEach(msg => {
      if (fetchedLinks.current.has(msg.id)) return;
      if (msg.deleted) return;
      const urls = (msg.text || '').match(/https?:\/\/[^\s]+/g);
      if (!urls || urls.length === 0) return;
      fetchedLinks.current.add(msg.id);
      const url = urls[0];
      fetch(`https://api.linkpreview.net/?key=123&q=${encodeURIComponent(url)}`)
        .then(r => r.json())
        .then(data => {
          if (data && data.title) {
            setLinkPreviews(prev => ({ ...prev, [msg.id]: data }));
          }
        })
        .catch(() => {});
    });
  }, [messages]);

  // Filter by disappearing window and search
  const disappearWindow = disappearingSetting === '24h'
    ? 24 * 3600000
    : disappearingSetting === '7d'
    ? 7 * 24 * 3600000
    : null;

  const displayedMessages = messages
    .filter(msg => {
      if (disappearWindow && msg.createdAt?.seconds) {
        return msg.createdAt.seconds * 1000 >= Date.now() - disappearWindow;
      }
      return true;
    })
    .filter(msg => {
      if (!searchQuery.trim()) return true;
      return (msg.text || '').toLowerCase().includes(searchQuery.toLowerCase());
    });

  async function handleSend() {
    const t = text.trim();
    if (!t || !user?.uid) return;
    setText('');

    if (editingMsg) {
      const msgRef = doc(db, 'chats', chatId, 'messages', editingMsg.id);
      updateDoc(msgRef, { text: t, edited: true }).catch(() => {});
      setEditingMsg(null);
      return;
    }

    const replyData = replyTo
      ? { id: replyTo.id, text: replyTo.text || '', senderName: replyTo.senderName || memberNames[replyTo.senderId] || replyTo.senderId || '' }
      : null;
    setReplyTo(null);

    try {
      await sendMessage(chatId, { senderId: user.uid, text: t, type: 'text', replyTo: replyData });
    } catch (err) {
      Alert.alert('Error', 'Message failed to send');
      setText(t);
    }
  }

  async function handleImage() {
    const { status } = await ImagePicker.getMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      const { status: s2 } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (s2 !== 'granted') return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.All,
      quality: 0.7,
    });
    if (result.canceled) return;
    setUploading(true);
    try {
      const asset = result.assets[0];
      const type = asset.type === 'video' ? 'video' : 'image';
      const url = await uploadMedia(asset.uri, type, chatId);
      await sendMessage(chatId, { senderId: user.uid, text: '', type, mediaUrl: url });
    } catch (err) {
      Alert.alert('Upload failed', err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleCamera() {
    const { status } = await ImagePicker.getCameraPermissionsAsync();
    if (status !== 'granted') {
      const { status: s2 } = await ImagePicker.requestCameraPermissionsAsync();
      if (s2 !== 'granted') return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.8,
    });
    if (result.canceled) return;
    setUploading(true);
    try {
      const asset = result.assets[0];
      const url = await uploadMedia(asset.uri, 'image', chatId);
      await sendMessage(chatId, { senderId: user.uid, text: '', type: 'image', mediaUrl: url });
    } catch (err) {
      Alert.alert('Upload failed', err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleDocument() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      const asset = result.assets ? result.assets[0] : result;
      setPendingDoc({ uri: asset.uri, name: asset.name, size: asset.size, mimeType: asset.mimeType });
      setShowDocPreview(true);
    } catch (err) {
      Alert.alert('Error', 'Could not open document picker');
    }
  }

  async function confirmSendDocument() {
    if (!pendingDoc) return;
    setShowDocPreview(false);
    setUploading(true);
    try {
      const url = await uploadMedia(pendingDoc.uri, 'document', chatId);
      await sendMessage(chatId, {
        senderId: user.uid, text: '', type: 'document',
        mediaUrl: url, fileName: pendingDoc.name,
        fileSize: pendingDoc.size, mimeType: pendingDoc.mimeType,
      });
    } catch (err) {
      Alert.alert('Upload failed', err.message);
    } finally {
      setUploading(false);
      setPendingDoc(null);
    }
  }

  async function searchGifs(q) {
    if (!q.trim()) return;
    setGifLoading(true);
    try {
      const res = await fetch(
        `https://api.giphy.com/v1/gifs/search?api_key=dc6zaTOxFJmzC&q=${encodeURIComponent(q)}&limit=20`
      );
      const json = await res.json();
      setGifResults(json.data || []);
    } catch (_) {}
    setGifLoading(false);
  }

  async function sendGif(gif) {
    setShowGifModal(false);
    setGifQuery('');
    setGifResults([]);
    try {
      await sendMessage(chatId, {
        senderId: user.uid, text: '', type: 'gif',
        gifUrl: gif.images.original.url,
      });
    } catch (err) {
      Alert.alert('Error', 'Could not send GIF');
    }
  }

  function formatFileSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function docIcon(fileName) {
    const ext = (fileName || '').split('.').pop().toLowerCase();
    if (['pdf'].includes(ext)) return 'document-text-outline';
    if (['doc', 'docx'].includes(ext)) return 'document-outline';
    if (['xls', 'xlsx'].includes(ext)) return 'grid-outline';
    if (['ppt', 'pptx'].includes(ext)) return 'easel-outline';
    if (['zip', 'rar', '7z'].includes(ext)) return 'archive-outline';
    if (['mp3', 'wav', 'ogg', 'm4a'].includes(ext)) return 'musical-notes-outline';
    return 'document-outline';
  }

  async function handleLocation() {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return Alert.alert('Permission needed', 'Allow location access');
    const loc = await Location.getCurrentPositionAsync({});
    let address = '';
    try {
      const geo = await Location.reverseGeocodeAsync({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
      if (geo[0]) address = `${geo[0].street || ''} ${geo[0].city || ''}`.trim();
    } catch (_) {}
    if (!address) address = `${loc.coords.latitude.toFixed(4)}, ${loc.coords.longitude.toFixed(4)}`;
    await sendMessage(chatId, {
      senderId: user.uid, text: address, type: 'location',
      latitude: loc.coords.latitude, longitude: loc.coords.longitude, address,
    });
  }

  async function startRecording() {
    const { status } = await Audio.requestPermissionsAsync();
    if (status !== 'granted') return Alert.alert('Permission needed', 'Allow microphone access');
    await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
    const { recording: rec } = await Audio.Recording.createAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
    setRecording(rec);
    setIsRecording(true);
    setRecSeconds(0);
    timerRef.current = setInterval(() => setRecSeconds(s => s + 1), 1000);
  }

  async function stopRecording() {
    if (!recording) return;
    clearInterval(timerRef.current);
    setIsRecording(false);
    const duration = recSeconds;
    setRecSeconds(0);
    try {
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();
      setRecording(null);
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
      if (uri && duration >= 1) {
        setUploading(true);
        const url = await uploadMedia(uri, 'audio', chatId);
        await sendMessage(chatId, { senderId: user.uid, text: '', type: 'audio', mediaUrl: url, duration });
      }
    } catch (err) {
      Alert.alert('Error', 'Voice note failed');
    } finally {
      setUploading(false);
      setRecording(null);
    }
  }

  // ── Context menu actions ──────────────────────────────────────────────────

  function openContextMenu(item) {
    setContextMsg(item);
    setShowContextMenu(true);
  }

  function handleReaction(emoji) {
    if (!contextMsg) return;
    setShowContextMenu(false);
    const msgRef = doc(db, 'chats', chatId, 'messages', contextMsg.id);
    const reactions = contextMsg.reactions || {};
    const myUid = user?.uid;
    if (reactions[myUid] === emoji) {
      const updated = { ...reactions };
      delete updated[myUid];
      updateDoc(msgRef, { reactions: updated }).catch(() => {});
    } else {
      updateDoc(msgRef, { [`reactions.${myUid}`]: emoji }).catch(() => {});
    }
    setContextMsg(null);
  }

  function handleReply() {
    if (!contextMsg) return;
    setReplyTo(contextMsg);
    setShowContextMenu(false);
    setContextMsg(null);
  }

  function handleForward() {
    if (!contextMsg) return;
    setForwardMsg(contextMsg);
    setShowContextMenu(false);
    setContextMsg(null);
    setShowForwardPicker(true);
  }

  async function handleForwardTo(targetChatId) {
    if (!forwardMsg) return;
    setShowForwardPicker(false);
    try {
      await sendMessage(targetChatId, {
        senderId: user.uid,
        text: forwardMsg.text || '',
        type: forwardMsg.type || 'text',
        mediaUrl: forwardMsg.mediaUrl || null,
        forwarded: true,
      });
    } catch (err) {
      Alert.alert('Error', 'Could not forward message');
    }
    setForwardMsg(null);
  }

  function handleEdit() {
    if (!contextMsg) return;
    setEditingMsg(contextMsg);
    setText(contextMsg.text || '');
    setShowContextMenu(false);
    setContextMsg(null);
  }

  function handleDelete() {
    if (!contextMsg) return;
    setShowContextMenu(false);
    const msg = contextMsg;
    setContextMsg(null);
    const now = Date.now();
    const created = msg.createdAt?.seconds ? msg.createdAt.seconds * 1000 : 0;
    if (msg.senderId !== user?.uid) return;
    if (now - created > 10 * 60 * 1000) {
      Alert.alert('Cannot delete', 'You can only delete messages within 10 minutes of sending.');
      return;
    }
    Alert.alert('Delete for everyone', 'This message will be deleted for all participants.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: () => {
          const msgRef = doc(db, 'chats', chatId, 'messages', msg.id);
          updateDoc(msgRef, { deleted: true, text: '', mediaUrl: '' }).catch(() => {});
        },
      },
    ]);
  }

  function handleCopy() {
    if (!contextMsg) return;
    Clipboard.setString(contextMsg.text || '');
    setShowContextMenu(false);
    setContextMsg(null);
  }

  async function saveDisappearingSetting(value) {
    setDisappearingSetting(value);
    setShowDisappearingModal(false);
    updateDoc(doc(db, 'chats', chatId), { disappearing: value }).catch(() => {});
  }

  // ── Admin controls ────────────────────────────────────────────────────────

  function handleRemoveMember(uid) {
    Alert.alert('Remove member', `Remove ${memberNames[uid] || uid} from group?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive', onPress: () => {
          removeGroupMember(chatId, uid)
            .then(() => setParticipants(prev => prev.filter(p => p !== uid)))
            .catch(() => Alert.alert('Error', 'Could not remove member'));
        },
      },
    ]);
  }

  function handleMakeAdmin(uid) {
    makeGroupAdmin(chatId, uid)
      .then(() => setAdmins(prev => prev.includes(uid) ? prev : [...prev, uid]))
      .catch(() => Alert.alert('Error', 'Could not make member admin'));
  }

  async function handleAddMember(contact) {
    if (!contact?.uid || addingMember) return;
    setAddingMember(true);
    try {
      await addGroupMember(chatId, contact.uid);
      setParticipants(prev => prev.includes(contact.uid) ? prev : [...prev, contact.uid]);
      setMemberNames(prev => ({
        ...prev,
        [contact.uid]: contact.contactName || contact.displayName || contact.phoneNumber || contact.uid,
      }));
      setMemberQuery('');
      setMemberResults([]);
      setShowAddMember(false);
    } catch (_) {
      Alert.alert('Error', 'Could not add member');
    } finally {
      setAddingMember(false);
    }
  }

  // ── Group description save ────────────────────────────────────────────────

  function saveDescription() {
    setEditingDesc(false);
    updateDoc(doc(db, 'chats', chatId), { description: groupDesc }).catch(() => {});
  }

  // ── Invite link ───────────────────────────────────────────────────────────

  function handleCopyInviteLink() {
    const link = `Join my HowFar group: howfar://join/${chatId}`;
    // Try native Clipboard (deprecated but available in RN 0.73 builds without expo-clipboard)
    // fall back to Share sheet if Clipboard is not available
    try {
      if (Clipboard && typeof Clipboard.setString === 'function') {
        Clipboard.setString(link);
        Alert.alert('Link copied!', link);
      } else {
        Share.share({ message: link }).catch(() => {});
      }
    } catch (_) {
      Share.share({ message: link }).catch(() => {});
    }
  }

  function handleShareInviteLink() {
    const link = `Join my HowFar group: howfar://join/${chatId}`;
    Share.share({ message: link }).catch(() => {});
  }

  // ── Poll helpers ──────────────────────────────────────────────────────────

  async function handleCreatePoll() {
    const question = pollQuestion.trim();
    const opts = pollOptions.map(o => o.trim()).filter(Boolean);
    if (!question) return Alert.alert('Poll', 'Please enter a question');
    if (opts.length < 2) return Alert.alert('Poll', 'Please enter at least 2 options');
    setShowPollModal(false);
    setPollQuestion('');
    setPollOptions(['', '']);
    try {
      await sendMessage(chatId, {
        senderId: user.uid,
        type: 'poll',
        text: question,
        question,
        options: opts.map(t => ({ text: t, votes: [] })),
      });
    } catch (err) {
      Alert.alert('Error', 'Could not create poll');
    }
  }

  async function handlePollVote(item, optionIndex) {
    if (!user?.uid) return;
    const uid = user.uid;
    const updatedOptions = item.options.map((opt, idx) => {
      const votes = Array.isArray(opt.votes) ? [...opt.votes] : [];
      if (idx === optionIndex) {
        // Toggle: add if not present, remove if already voted
        const hasVoted = votes.includes(uid);
        return { ...opt, votes: hasVoted ? votes.filter(v => v !== uid) : [...votes, uid] };
      }
      // Remove vote from other options (single-choice)
      return { ...opt, votes: votes.filter(v => v !== uid) };
    });
    const msgRef = doc(db, 'chats', chatId, 'messages', item.id);
    updateDoc(msgRef, { options: updatedOptions }).catch(() => {});
  }

  // ── Highlight text for search ─────────────────────────────────────────────

  function renderHighlightedText(content, style) {
    if (!searchQuery.trim()) return <UnicodeText style={style}>{content}</UnicodeText>;
    const lower = content.toLowerCase();
    const q = searchQuery.toLowerCase();
    const idx = lower.indexOf(q);
    if (idx === -1) return <UnicodeText style={style}>{content}</UnicodeText>;
    return (
      <UnicodeText style={style}>
        {content.slice(0, idx)}
        <Text style={{ backgroundColor: 'rgba(0,168,107,0.3)' }}>{content.slice(idx, idx + q.length)}</Text>
        {content.slice(idx + q.length)}
      </UnicodeText>
    );
  }

  // ── Reaction summary ──────────────────────────────────────────────────────

  function renderReactions(item) {
    const reactions = item.reactions || {};
    const counts = {};
    Object.values(reactions).forEach(emoji => {
      counts[emoji] = (counts[emoji] || 0) + 1;
    });
    const entries = Object.entries(counts);
    if (entries.length === 0) return null;
    return (
      <View style={styles.reactionsRow}>
        {entries.map(([emoji, count]) => (
          <TouchableOpacity
            key={emoji}
            style={styles.reactionChip}
            onPress={() => {
              const myUid = user?.uid;
              const msgRef = doc(db, 'chats', chatId, 'messages', item.id);
              const r = item.reactions || {};
              if (r[myUid] === emoji) {
                const updated = { ...r };
                delete updated[myUid];
                updateDoc(msgRef, { reactions: updated }).catch(() => {});
              } else {
                updateDoc(msgRef, { [`reactions.${myUid}`]: emoji }).catch(() => {});
              }
            }}
          >
            <Text style={styles.reactionText}>{emoji} {count}</Text>
          </TouchableOpacity>
        ))}
      </View>
    );
  }

  // ── renderMessage ─────────────────────────────────────────────────────────

  function renderMessage({ item }) {
    const isMine = item.senderId === user?.uid;
    const senderDisplayName = memberNames[item.senderId] || item.senderName || item.senderId;

    if (item.deleted) {
      return (
        <View style={[styles.msgRow, isMine ? styles.msgRowRight : styles.msgRowLeft]}>
          {!isMine && <Text style={styles.senderName}>{senderDisplayName}</Text>}
          <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleOther, { opacity: 0.6 }]}>
            <Text style={{ fontStyle: 'italic', color: '#4a7fa5', fontSize: 14 }}>This message was deleted</Text>
          </View>
        </View>
      );
    }

    const preview = linkPreviews[item.id];
    const detectedUrls = (item.text || '').match(/https?:\/\/[^\s]+/g);

    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onLongPress={() => openContextMenu(item)}
        delayLongPress={300}
      >
        <View style={[styles.msgRow, isMine ? styles.msgRowRight : styles.msgRowLeft]}>
          {!isMine && (
            <Text style={styles.senderName}>{senderDisplayName}</Text>
          )}
          <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleOther]}>

            {/* Forwarded label */}
            {item.forwarded && (
              <Text style={styles.forwardedLabel}>Forwarded ↪</Text>
            )}

            {/* Reply quote block */}
            {item.replyTo && (
              <View style={styles.replyQuote}>
                <Text style={styles.replyQuoteSender} numberOfLines={1}>
                  {item.replyTo.senderName || 'Unknown'}
                </Text>
                <UnicodeText style={styles.replyQuoteText} numberOfLines={2}>
                  {item.replyTo.text || ''}
                </UnicodeText>
              </View>
            )}

            {item.type === 'image' && item.mediaUrl && (
              <Image source={{ uri: item.mediaUrl }} style={styles.msgImage} resizeMode="cover" />
            )}
            {item.type === 'gif' && item.gifUrl && (
              <Image source={{ uri: item.gifUrl }} style={{ width: 200, height: 150, borderRadius: 8 }} resizeMode="cover" />
            )}
            {item.type === 'document' && (
              <TouchableOpacity
                style={styles.docRow}
                onPress={() => item.mediaUrl && Linking.openURL(item.mediaUrl)}
              >
                <Ionicons name={docIcon(item.fileName)} size={28} color={isMine ? '#fff' : '#00A86B'} />
                <View style={{ flex: 1, marginLeft: 8 }}>
                  <Text style={[styles.docName, isMine && { color: '#fff' }]} numberOfLines={2}>{item.fileName || 'Document'}</Text>
                  {item.fileSize ? (
                    <Text style={[styles.docSize, isMine && { color: 'rgba(255,255,255,0.7)' }]}>{formatFileSize(item.fileSize)}</Text>
                  ) : null}
                </View>
                <Ionicons name="download-outline" size={20} color={isMine ? '#fff' : '#4a7fa5'} />
              </TouchableOpacity>
            )}
            {item.type === 'audio' && (
              <TouchableOpacity style={styles.audioRow}>
                <Ionicons name="play-circle" size={32} color={isMine ? '#fff' : '#008751'} />
                <Text style={[styles.audioDur, isMine && { color: '#fff' }]}>
                  {item.duration ? `${Math.floor(item.duration / 60)}:${String(item.duration % 60).padStart(2, '0')}` : 'Voice note'}
                </Text>
              </TouchableOpacity>
            )}
            {item.type === 'location' && (
              <TouchableOpacity onPress={() => Linking.openURL(`geo:${item.latitude},${item.longitude}?q=${item.latitude},${item.longitude}`)}>
                <Image
                  source={{
                    uri: `https://staticmap.openstreetmap.de/staticmap.php?center=${item.latitude},${item.longitude}&zoom=15&size=250x150&markers=${item.latitude},${item.longitude},red-pushpin`,
                  }}
                  style={styles.mapImage}
                  resizeMode="cover"
                />
                <View style={styles.locationRow}>
                  <Ionicons name="location" size={20} color={isMine ? '#fff' : '#008751'} />
                  <Text style={[styles.locationText, isMine && { color: '#fff' }]}>{item.address || `${item.latitude?.toFixed(4)}, ${item.longitude?.toFixed(4)}`}</Text>
                </View>
                <Text style={[styles.locationHint, isMine && { color: 'rgba(255,255,255,0.7)' }]}>Tap to view on map</Text>
              </TouchableOpacity>
            )}
            {item.type === 'poll' && item.options && (
              <View style={styles.pollContainer}>
                <Text style={[styles.pollQuestion, isMine && { color: '#fff' }]}>{item.question || item.text}</Text>
                {item.options.map((opt, idx) => {
                  const votes = Array.isArray(opt.votes) ? opt.votes : [];
                  const totalVotes = item.options.reduce((sum, o) => sum + (Array.isArray(o.votes) ? o.votes.length : 0), 0);
                  const myVote = votes.includes(user?.uid);
                  const voteCount = votes.length;
                  const pct = totalVotes > 0 ? voteCount / totalVotes : 0;
                  return (
                    <TouchableOpacity
                      key={idx}
                      style={[styles.pollOption, myVote && styles.pollOptionVoted]}
                      onPress={() => handlePollVote(item, idx)}
                    >
                      <View style={styles.pollOptionBar}>
                        <View style={[styles.pollOptionFill, { width: `${Math.round(pct * 100)}%` }]} />
                        <Text style={[styles.pollOptionText, isMine && { color: '#fff' }]} numberOfLines={2}>{opt.text}</Text>
                        <Text style={[styles.pollVoteCount, isMine && { color: 'rgba(255,255,255,0.7)' }]}>{voteCount}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
                <Text style={[styles.pollTotalVotes, isMine && { color: 'rgba(255,255,255,0.6)' }]}>
                  {item.options.reduce((sum, o) => sum + (Array.isArray(o.votes) ? o.votes.length : 0), 0)} vote{item.options.reduce((sum, o) => sum + (Array.isArray(o.votes) ? o.votes.length : 0), 0) !== 1 ? 's' : ''}
                </Text>
              </View>
            )}
            {(item.type === 'text' || (!item.type)) && item.text ? (
              renderHighlightedText(item.text, [styles.msgText, isMine && { color: '#fff' }, { fontSize }])
            ) : null}

            {/* Link preview card */}
            {preview ? (
              <TouchableOpacity
                style={styles.linkPreviewCard}
                onPress={() => Linking.openURL(preview.url || (detectedUrls && detectedUrls[0]) || '#')}
              >
                {preview.image ? (
                  <Image source={{ uri: preview.image }} style={styles.linkPreviewImage} resizeMode="cover" />
                ) : null}
                {preview.title ? <Text style={styles.linkPreviewTitle} numberOfLines={2}>{preview.title}</Text> : null}
                {preview.description ? <Text style={styles.linkPreviewDesc} numberOfLines={2}>{preview.description}</Text> : null}
                {preview.url ? (
                  <Text style={styles.linkPreviewDomain} numberOfLines={1}>
                    {(() => { try { return new URL(preview.url).hostname; } catch (_) { return preview.url; } })()}
                  </Text>
                ) : null}
              </TouchableOpacity>
            ) : detectedUrls && detectedUrls.length > 0 ? (
              <TouchableOpacity onPress={() => Linking.openURL(detectedUrls[0])}>
                <Text style={styles.linkUrl} numberOfLines={1}>{detectedUrls[0]}</Text>
              </TouchableOpacity>
            ) : null}

            <View style={styles.msgMetaRow}>
              <Text style={[styles.msgTime, isMine && { color: 'rgba(255,255,255,0.7)' }]}>
                {item.createdAt?.seconds ? new Date(item.createdAt.seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
              </Text>
              {item.edited && (
                <Text style={styles.editedLabel}>(edited)</Text>
              )}
            </View>
          </View>
          {renderReactions(item)}
        </View>
      </TouchableOpacity>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={24} color="#E8F4F8" />
        </TouchableOpacity>
        <View style={[styles.headerAvatar, { backgroundColor: '#00A86B' }]}>
          <Ionicons name="people" size={18} color="#fff" />
        </View>
        <Text style={styles.headerName} numberOfLines={1}>{chatName || 'Group'}</Text>

        {/* Search icon */}
        <TouchableOpacity
          style={{ marginLeft: 'auto', padding: 6 }}
          onPress={() => { setSearchVisible(v => !v); setSearchQuery(''); }}
        >
          <Ionicons name="search-outline" size={22} color="#E8F4F8" />
        </TouchableOpacity>

        <TouchableOpacity
          style={{ marginLeft: 8, padding: 6 }}
          onPress={() => navigation.navigate('GroupCall', {
            groupId: chatId,
            groupName: chatName || 'Group',
            participants,
            callerId: user?.uid,
            callerName: user?.displayName || 'User',
            isCallee: false,
          })}
        >
          <Ionicons name="call-outline" size={22} color="#E8F4F8" />
        </TouchableOpacity>
        <TouchableOpacity
          style={{ marginLeft: 8, padding: 6 }}
          onPress={() => setShowInfo(true)}
        >
          <Ionicons name="information-circle-outline" size={24} color="#E8F4F8" />
        </TouchableOpacity>
        <TouchableOpacity style={{ marginLeft: 8, padding: 6 }} onPress={() => setShowMoreMenu(true)}>
          <Ionicons name="ellipsis-vertical" size={22} color="#E8F4F8" />
        </TouchableOpacity>
      </View>

      {/* Search bar */}
      {searchVisible && (
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={18} color="#4a7fa5" style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search messages..."
            placeholderTextColor="#4a7fa5"
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoFocus
          />
          <TouchableOpacity onPress={() => { setSearchVisible(false); setSearchQuery(''); }}>
            <Ionicons name="close" size={20} color="#4a7fa5" />
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        ref={flatRef}
        data={displayedMessages}
        keyExtractor={i => i.id}
        renderItem={renderMessage}
        contentContainerStyle={{ padding: 12, gap: 4 }}
        onContentSizeChange={() => flatRef.current?.scrollToEnd({ animated: false })}
      />

      {isRecording && (
        <View style={styles.recBar}>
          <View style={styles.recDot} />
          <Text style={styles.recText}>🔴 {Math.floor(recSeconds / 60)}:{String(recSeconds % 60).padStart(2, '0')}</Text>
          <TouchableOpacity onPress={stopRecording} style={styles.recStop}>
            <Ionicons name="stop-circle" size={24} color="#c62828" />
          </TouchableOpacity>
        </View>
      )}

      {/* Reply preview bar */}
      {replyTo && (
        <View style={styles.replyBar}>
          <View style={{ flex: 1 }}>
            <Text style={styles.replyBarSender} numberOfLines={1}>
              {memberNames[replyTo.senderId] || replyTo.senderName || replyTo.senderId || 'Unknown'}
            </Text>
            <Text style={styles.replyBarText} numberOfLines={1}>
              {replyTo.text || '[media]'}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setReplyTo(null)} style={{ padding: 4 }}>
            <Ionicons name="close" size={20} color="#4a7fa5" />
          </TouchableOpacity>
        </View>
      )}

      {/* Editing indicator bar */}
      {editingMsg && (
        <View style={styles.replyBar}>
          <Ionicons name="pencil" size={16} color="#00A86B" style={{ marginRight: 8 }} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.replyBarSender, { color: '#00A86B' }]}>Editing message</Text>
            <Text style={styles.replyBarText} numberOfLines={1}>{editingMsg.text || ''}</Text>
          </View>
          <TouchableOpacity onPress={() => { setEditingMsg(null); setText(''); }} style={{ padding: 4 }}>
            <Ionicons name="close" size={20} color="#4a7fa5" />
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.inputRow}>
        <TouchableOpacity style={styles.iconBtn} onPress={() => setShowAttachPicker(true)}>
          <Ionicons name="attach" size={24} color="#4a7fa5" />
        </TouchableOpacity>
        <TouchableOpacity style={styles.iconBtn} onPress={handleCamera}>
          <Ionicons name="camera-outline" size={24} color="#4a7fa5" />
        </TouchableOpacity>
        <TouchableOpacity style={styles.gifBtn} onPress={() => setShowGifModal(true)}>
          <Text style={styles.gifBtnText}>GIF</Text>
        </TouchableOpacity>
        <TransliteratingInput
          style={styles.textInput}
          placeholder={t('message')}
          placeholderTextColor="#4a7fa5"
          value={text}
          onChangeText={setText}
          multiline
          lang={locale}
        />
        {text.trim() ? (
          <TouchableOpacity style={styles.sendBtn} onPress={handleSend}>
            <Ionicons name="send" size={20} color="#fff" />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.sendBtn, isRecording && { backgroundColor: '#c62828' }]}
            onPressIn={startRecording}
            onPressOut={stopRecording}
          >
            <Ionicons name="mic" size={20} color="#fff" />
          </TouchableOpacity>
        )}
      </View>

      {/* ── Group Info Modal ──────────────────────────────────────────────── */}
      <Modal visible={showInfo} animationType="slide" transparent>
        <View style={styles.infoOverlay}>
          <View style={styles.infoBox}>
            <View style={styles.infoHeader}>
              <Text style={styles.infoTitle}>{chatName || 'Group'}</Text>
              <TouchableOpacity onPress={() => setShowInfo(false)}>
                <Ionicons name="close" size={24} color="#4a7fa5" />
              </TouchableOpacity>
            </View>

            {/* Group Description */}
            <View style={styles.descRow}>
              {editingDesc && admins.includes(user?.uid) ? (
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TextInput
                    style={styles.descInput}
                    value={groupDesc}
                    onChangeText={setGroupDesc}
                    placeholder="Group description..."
                    placeholderTextColor="#4a7fa5"
                    multiline
                    autoFocus
                    onBlur={saveDescription}
                  />
                  <TouchableOpacity onPress={saveDescription} style={styles.descSaveBtn}>
                    <Text style={{ color: '#00A86B', fontWeight: '600', fontSize: 13 }}>Save</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  <Text style={styles.descText} numberOfLines={3}>
                    {groupDesc || (admins.includes(user?.uid) ? 'Tap pencil to add description' : 'No description')}
                  </Text>
                  {admins.includes(user?.uid) && (
                    <TouchableOpacity onPress={() => setEditingDesc(true)} style={{ padding: 2 }}>
                      <Ionicons name="pencil-outline" size={16} color="#4a7fa5" />
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>

            {/* Invite link buttons */}
            <View style={styles.inviteRow}>
              <TouchableOpacity style={styles.inviteBtn} onPress={handleCopyInviteLink}>
                <Ionicons name="link-outline" size={16} color="#00A86B" />
                <Text style={styles.inviteBtnText}>Copy invite link</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.inviteBtn} onPress={handleShareInviteLink}>
                <Ionicons name="share-social-outline" size={16} color="#00A86B" />
                <Text style={styles.inviteBtnText}>Share</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.infoSubtitle}>{participants.length} member{participants.length !== 1 ? 's' : ''}</Text>
            {admins.includes(user?.uid) && (
              <TouchableOpacity
                style={styles.addMemberBtn}
                onPress={() => setShowAddMember(true)}
              >
                <Ionicons name="person-add-outline" size={18} color="#00A86B" />
                <Text style={styles.addMemberBtnText}>Add member</Text>
              </TouchableOpacity>
            )}
            <ScrollView style={{ maxHeight: 320 }}>
              {participants.map(uid => (
                <View key={uid} style={styles.memberRow}>
                  <View style={styles.memberAvatar}>
                    <Text style={styles.memberAvatarText}>
                      {(memberNames[uid] || uid).charAt(0).toUpperCase()}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.memberName}>
                      {memberNames[uid] || uid}
                      {uid === user?.uid ? ' (You)' : ''}
                      {admins.includes(uid) ? ' 👑' : ''}
                    </Text>
                  </View>
                  {admins.includes(user?.uid) && uid !== user?.uid && (
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      {!admins.includes(uid) && (
                        <TouchableOpacity onPress={() => handleMakeAdmin(uid)}>
                          <Text style={styles.makeAdminBtn}>Admin</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity onPress={() => handleRemoveMember(uid)}>
                        <Text style={styles.removeBtn}>Remove</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal visible={showAddMember} animationType="slide" transparent>
        <View style={styles.infoOverlay}>
          <View style={[styles.infoBox, { maxHeight: '75%' }]}>
            <View style={styles.infoHeader}>
              <Text style={styles.infoTitle}>Add member</Text>
              <TouchableOpacity onPress={() => setShowAddMember(false)}>
                <Ionicons name="close" size={24} color="#4a7fa5" />
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.descInput}
              placeholder="Search by name or number..."
              placeholderTextColor="#4a7fa5"
              value={memberQuery}
              onChangeText={setMemberQuery}
              lang={locale}
            />
            <ScrollView style={{ marginTop: 12 }}>
              {memberResults.map(contact => (
                <TouchableOpacity
                  key={contact.uid}
                  style={styles.memberRow}
                  onPress={() => handleAddMember(contact)}
                  disabled={addingMember}
                >
                  <View style={styles.memberAvatar}>
                    <Text style={styles.memberAvatarText}>
                      {(contact.contactName || contact.displayName || '?').charAt(0).toUpperCase()}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.memberName}>
                      {contact.contactName || contact.displayName || contact.phoneNumber}
                    </Text>
                    <Text style={styles.memberPhone}>{contact.phoneNumber}</Text>
                  </View>
                  <Ionicons name="person-add-outline" size={20} color="#00A86B" />
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ── Context Menu Modal ───────────────────────────────────────────── */}
      <Modal
        visible={showContextMenu}
        transparent
        animationType="fade"
        onRequestClose={() => setShowContextMenu(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => { setShowContextMenu(false); setContextMsg(null); }}
        >
          <View style={styles.contextMenuBox}>
            <View style={styles.reactionPickerRow}>
              {REACTIONS.map(emoji => (
                <TouchableOpacity
                  key={emoji}
                  style={styles.reactionPickerBtn}
                  onPress={() => handleReaction(emoji)}
                >
                  <Text style={{ fontSize: 26 }}>{emoji}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.contextDivider} />
            <TouchableOpacity style={styles.contextItem} onPress={handleReply}>
              <Ionicons name="return-down-back-outline" size={20} color="#E8F4F8" />
              <Text style={styles.contextItemText}>Reply</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.contextItem} onPress={handleForward}>
              <Ionicons name="share-outline" size={20} color="#E8F4F8" />
              <Text style={styles.contextItemText}>Forward</Text>
            </TouchableOpacity>
            {contextMsg?.senderId === user?.uid && (contextMsg?.type === 'text' || !contextMsg?.type) && (
              <TouchableOpacity style={styles.contextItem} onPress={handleEdit}>
                <Ionicons name="pencil-outline" size={20} color="#E8F4F8" />
                <Text style={styles.contextItemText}>Edit</Text>
              </TouchableOpacity>
            )}
            {contextMsg?.senderId === user?.uid && (
              <TouchableOpacity style={styles.contextItem} onPress={handleDelete}>
                <Ionicons name="trash-outline" size={20} color="#ff4444" />
                <Text style={[styles.contextItemText, { color: '#ff4444' }]}>Delete for everyone</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.contextItem} onPress={handleCopy}>
              <Ionicons name="copy-outline" size={20} color="#E8F4F8" />
              <Text style={styles.contextItemText}>Copy</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Forward Picker Modal ─────────────────────────────────────────── */}
      <Modal
        visible={showForwardPicker}
        transparent
        animationType="slide"
        onRequestClose={() => setShowForwardPicker(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.forwardBox}>
            <View style={styles.forwardHeader}>
              <Text style={styles.forwardTitle}>Forward to…</Text>
              <TouchableOpacity onPress={() => setShowForwardPicker(false)}>
                <Ionicons name="close" size={24} color="#4a7fa5" />
              </TouchableOpacity>
            </View>
            <ScrollView>
              {chatList
                .filter(c => c.id !== chatId)
                .map(chat => {
                  const name = chat.isGroup
                    ? (chat.groupName || 'Group')
                    : (chat.chatName || chat.participants?.find(p => p !== user?.uid) || 'Chat');
                  return (
                    <TouchableOpacity
                      key={chat.id}
                      style={styles.forwardItem}
                      onPress={() => handleForwardTo(chat.id)}
                    >
                      <View style={styles.forwardAvatar}>
                        <Text style={{ color: '#fff', fontWeight: 'bold' }}>
                          {String(name).charAt(0).toUpperCase()}
                        </Text>
                      </View>
                      <Text style={styles.forwardItemName}>{String(name)}</Text>
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ── More Menu Modal ──────────────────────────────────────────────── */}
      <Modal
        visible={showMoreMenu}
        transparent
        animationType="fade"
        onRequestClose={() => setShowMoreMenu(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setShowMoreMenu(false)}
        >
          <View style={styles.moreMenuBox}>
            <TouchableOpacity
              style={styles.contextItem}
              onPress={() => { setShowMoreMenu(false); setShowDisappearingModal(true); }}
            >
              <Ionicons name="timer-outline" size={20} color="#E8F4F8" />
              <Text style={styles.contextItemText}>Disappearing messages</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.contextItem}
              onPress={() => { setShowMoreMenu(false); setShowGallery(true); }}
            >
              <Ionicons name="images-outline" size={20} color="#E8F4F8" />
              <Text style={styles.contextItemText}>Media &amp; Files</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Disappearing Messages Modal ──────────────────────────────────── */}
      <Modal
        visible={showDisappearingModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDisappearingModal(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setShowDisappearingModal(false)}
        >
          <View style={styles.contextMenuBox}>
            <Text style={styles.disappearTitle}>Disappearing Messages</Text>
            {[
              { label: 'Off', value: 'off' },
              { label: '24 hours', value: '24h' },
              { label: '7 days', value: '7d' },
            ].map(opt => (
              <TouchableOpacity
                key={opt.value}
                style={styles.contextItem}
                onPress={() => saveDisappearingSetting(opt.value)}
              >
                <Ionicons
                  name={disappearingSetting === opt.value ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color="#00A86B"
                />
                <Text style={styles.contextItemText}>{opt.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>
      {/* ── Attachment Picker Modal ─────────────────────────────────────── */}
      <Modal
        visible={showAttachPicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowAttachPicker(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setShowAttachPicker(false)}
        >
          <View style={styles.attachBox}>
            <TouchableOpacity
              style={styles.attachOption}
              onPress={() => { setShowAttachPicker(false); handleImage(); }}
            >
              <View style={styles.attachIcon}><Ionicons name="image-outline" size={26} color="#00A86B" /></View>
              <Text style={styles.attachLabel}>Photo / Video</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.attachOption}
              onPress={() => { setShowAttachPicker(false); handleDocument(); }}
            >
              <View style={styles.attachIcon}><Ionicons name="document-outline" size={26} color="#00A86B" /></View>
              <Text style={styles.attachLabel}>Document</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.attachOption}
              onPress={() => { setShowAttachPicker(false); handleLocation(); }}
            >
              <View style={styles.attachIcon}><Ionicons name="location-outline" size={26} color="#00A86B" /></View>
              <Text style={styles.attachLabel}>Location</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.attachOption}
              onPress={() => { setShowAttachPicker(false); setShowPollModal(true); }}
            >
              <View style={styles.attachIcon}><Ionicons name="stats-chart-outline" size={26} color="#00A86B" /></View>
              <Text style={styles.attachLabel}>Poll</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Document Preview Modal ──────────────────────────────────────── */}
      <Modal
        visible={showDocPreview}
        transparent
        animationType="slide"
        onRequestClose={() => { setShowDocPreview(false); setPendingDoc(null); }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.docPreviewBox}>
            <Text style={styles.docPreviewTitle}>Send Document?</Text>
            <View style={styles.docPreviewRow}>
              <Ionicons name={docIcon(pendingDoc?.name)} size={40} color="#00A86B" />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.docPreviewName} numberOfLines={3}>{pendingDoc?.name || 'Document'}</Text>
                <Text style={styles.docPreviewSize}>{formatFileSize(pendingDoc?.size)}</Text>
              </View>
            </View>
            <View style={styles.docPreviewBtns}>
              <TouchableOpacity
                style={[styles.docPreviewBtn, { backgroundColor: '#0f2033' }]}
                onPress={() => { setShowDocPreview(false); setPendingDoc(null); }}
              >
                <Text style={{ color: '#E8F4F8', fontWeight: '600' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.docPreviewBtn, { backgroundColor: '#00A86B' }]}
                onPress={confirmSendDocument}
              >
                <Text style={{ color: '#fff', fontWeight: '600' }}>Send</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── GIF Search Modal ────────────────────────────────────────────── */}
      <Modal
        visible={showGifModal}
        transparent
        animationType="slide"
        onRequestClose={() => { setShowGifModal(false); setGifQuery(''); setGifResults([]); }}
      >
        <View style={styles.gifModalOverlay}>
          <View style={styles.gifModalBox}>
            <View style={styles.gifModalHeader}>
              <Text style={styles.gifModalTitle}>GIFs</Text>
              <TouchableOpacity onPress={() => { setShowGifModal(false); setGifQuery(''); setGifResults([]); }}>
                <Ionicons name="close" size={24} color="#4a7fa5" />
              </TouchableOpacity>
            </View>
            <View style={styles.gifSearchRow}>
              <TextInput
                style={styles.gifSearchInput}
                placeholder="Search GIFs..."
                placeholderTextColor="#4a7fa5"
                value={gifQuery}
                onChangeText={setGifQuery}
                onSubmitEditing={() => searchGifs(gifQuery)}
                returnKeyType="search"
              />
              <TouchableOpacity style={styles.gifSearchBtn} onPress={() => searchGifs(gifQuery)}>
                <Ionicons name="search" size={20} color="#fff" />
              </TouchableOpacity>
            </View>
            {gifLoading ? (
              <Text style={{ color: '#4a7fa5', textAlign: 'center', marginTop: 20 }}>Searching…</Text>
            ) : (
              <FlatList
                data={gifResults}
                keyExtractor={g => g.id}
                numColumns={3}
                renderItem={({ item: gif }) => (
                  <TouchableOpacity onPress={() => sendGif(gif)} style={{ margin: 2 }}>
                    <Image
                      source={{ uri: gif.images.fixed_height_small.url }}
                      style={{ width: windowWidth / 3 - 8, height: 100, borderRadius: 4 }}
                      resizeMode="cover"
                    />
                  </TouchableOpacity>
                )}
                contentContainerStyle={{ paddingBottom: 16 }}
              />
            )}
          </View>
        </View>
      </Modal>

      {/* ── Media Gallery Modal ─────────────────────────────────────────── */}
      <Modal
        visible={showGallery}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setShowGallery(false)}
      >
        <View style={styles.galleryRoot}>
          <View style={styles.galleryHeader}>
            <Text style={styles.galleryTitle}>Media &amp; Files</Text>
            <TouchableOpacity onPress={() => setShowGallery(false)}>
              <Ionicons name="close" size={24} color="#E8F4F8" />
            </TouchableOpacity>
          </View>
          <FlatList
            data={messages.filter(m => m.type === 'image' || m.type === 'video' || m.type === 'gif')}
            keyExtractor={m => m.id}
            numColumns={3}
            renderItem={({ item: m }) => {
              const imgUri = m.type === 'gif' ? m.gifUrl : m.mediaUrl;
              return (
                <TouchableOpacity
                  style={{ width: windowWidth / 3 - 2, height: windowWidth / 3 - 2, margin: 1 }}
                  onPress={() => setGalleryItem(m)}
                >
                  <Image source={{ uri: imgUri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                  {m.type === 'video' && (
                    <View style={styles.galleryPlayOverlay}>
                      <Ionicons name="play-circle" size={36} color="rgba(255,255,255,0.85)" />
                    </View>
                  )}
                </TouchableOpacity>
              );
            }}
            contentContainerStyle={{ padding: 1 }}
          />
        </View>
      </Modal>

      {/* ── Full-screen image viewer ────────────────────────────────────── */}
      <Modal
        visible={!!galleryItem}
        transparent
        animationType="fade"
        onRequestClose={() => setGalleryItem(null)}
      >
        <View style={styles.fullscreenModal}>
          <TouchableOpacity style={styles.fullscreenClose} onPress={() => setGalleryItem(null)}>
            <Ionicons name="close" size={28} color="#fff" />
          </TouchableOpacity>
          {galleryItem && (
            <Image
              source={{ uri: galleryItem.type === 'gif' ? galleryItem.gifUrl : galleryItem.mediaUrl }}
              style={styles.fullscreenImage}
              resizeMode="contain"
            />
          )}
        </View>
      </Modal>

      {/* ── Poll Creation Modal ─────────────────────────────────────────── */}
      <Modal
        visible={showPollModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowPollModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.pollModalBox}>
            <View style={styles.pollModalHeader}>
              <Text style={styles.pollModalTitle}>Create Poll</Text>
              <TouchableOpacity onPress={() => { setShowPollModal(false); setPollQuestion(''); setPollOptions(['', '']); }}>
                <Ionicons name="close" size={24} color="#4a7fa5" />
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.pollQuestionInput}
              placeholder="Ask a question..."
              placeholderTextColor="#4a7fa5"
              value={pollQuestion}
              onChangeText={setPollQuestion}
              multiline
            />
            {pollOptions.map((opt, idx) => (
              <TextInput
                key={idx}
                style={styles.pollOptionInput}
                placeholder={`Option ${idx + 1}`}
                placeholderTextColor="#4a7fa5"
                value={opt}
                onChangeText={val => {
                  const updated = [...pollOptions];
                  updated[idx] = val;
                  setPollOptions(updated);
                }}
              />
            ))}
            {pollOptions.length < 4 && (
              <TouchableOpacity
                style={styles.pollAddOptionBtn}
                onPress={() => setPollOptions(prev => [...prev, ''])}
              >
                <Ionicons name="add-circle-outline" size={18} color="#00A86B" />
                <Text style={styles.pollAddOptionText}>Add option</Text>
              </TouchableOpacity>
            )}
            <View style={styles.pollModalBtns}>
              <TouchableOpacity
                style={[styles.pollModalBtn, { backgroundColor: '#0f2033' }]}
                onPress={() => { setShowPollModal(false); setPollQuestion(''); setPollOptions(['', '']); }}
              >
                <Text style={{ color: '#E8F4F8', fontWeight: '600' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.pollModalBtn, { backgroundColor: '#00A86B' }]}
                onPress={handleCreatePoll}
              >
                <Text style={{ color: '#fff', fontWeight: '600' }}>Create Poll</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },
  header: { flexDirection: 'row', alignItems: 'center', paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 12, paddingHorizontal: 12, gap: 8, backgroundColor: '#0d1b2a' },
  headerAvatar: { width: 36, height: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  headerName: { color: '#E8F4F8', fontSize: 16, fontWeight: '600', flex: 1 },
  senderName: { fontSize: 11, color: '#00A86B', marginBottom: 2, marginLeft: 4 },

  searchBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#0d1b2a', paddingHorizontal: 12, paddingVertical: 8,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  searchInput: { flex: 1, color: '#E8F4F8', fontSize: 15 },

  msgRow: { marginBottom: 2 },
  msgRowRight: { alignItems: 'flex-end' },
  msgRowLeft: { alignItems: 'flex-start' },
  bubble: { maxWidth: '80%', borderRadius: 12, padding: 10, paddingBottom: 6 },
  bubbleMine: { backgroundColor: '#00A86B', borderBottomRightRadius: 2 },
  bubbleOther: { backgroundColor: '#0f2033', borderBottomLeftRadius: 2, elevation: 4, borderWidth: 1, borderColor: 'rgba(0,168,107,0.15)', shadowColor: '#00A86B', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  msgText: { fontSize: 15, color: '#a8c8e8', lineHeight: 20 },
  msgMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-end', marginTop: 3 },
  msgTime: { fontSize: 10, color: '#4a7fa5', marginTop: 3 },
  editedLabel: { fontSize: 10, color: '#4a7fa5', fontStyle: 'italic' },
  forwardedLabel: { fontSize: 11, color: '#4a7fa5', fontStyle: 'italic', marginBottom: 4 },

  replyQuote: {
    borderLeftWidth: 3, borderLeftColor: '#00A86B',
    paddingLeft: 8, marginBottom: 6,
    backgroundColor: 'rgba(0,168,107,0.08)', borderRadius: 4, padding: 6,
  },
  replyQuoteSender: { fontSize: 11, color: '#00A86B', fontWeight: '600', marginBottom: 2 },
  replyQuoteText: { fontSize: 12, color: '#4a7fa5', fontStyle: 'italic' },

  reactionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 2, marginLeft: 4 },
  reactionChip: {
    backgroundColor: '#0d1b2a', borderRadius: 12,
    paddingHorizontal: 8, paddingVertical: 3,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
  },
  reactionText: { fontSize: 13, color: '#E8F4F8' },

  msgImage: { width: 200, height: 150, borderRadius: 8, marginBottom: 4 },
  mapImage: { width: 250, height: 150, borderRadius: 8, marginBottom: 4 },
  audioRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  audioDur: { fontSize: 14, color: '#4a7fa5' },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  locationText: { fontSize: 13, color: '#4a7fa5', flex: 1 },
  locationHint: { fontSize: 11, color: '#4a7fa5', marginTop: 2 },

  linkPreviewCard: {
    marginTop: 8, borderRadius: 8, backgroundColor: '#0d1b2a',
    overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  linkPreviewImage: { width: '100%', height: 100 },
  linkPreviewTitle: { fontSize: 13, fontWeight: 'bold', color: '#E8F4F8', padding: 8, paddingBottom: 2 },
  linkPreviewDesc: { fontSize: 11, color: '#4a7fa5', paddingHorizontal: 8, paddingBottom: 4 },
  linkPreviewDomain: { fontSize: 11, color: '#00A86B', paddingHorizontal: 8, paddingBottom: 8 },
  linkUrl: { fontSize: 13, color: '#00A86B', marginTop: 4, textDecorationLine: 'underline' },

  recBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0f2033', paddingHorizontal: 16, paddingVertical: 10, gap: 10, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)' },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#ff4444' },
  recText: { flex: 1, fontSize: 14, fontWeight: '600', color: '#E8F4F8' },
  recStop: { padding: 4 },

  replyBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#0f2033', paddingHorizontal: 14, paddingVertical: 8,
    borderLeftWidth: 3, borderLeftColor: '#00A86B',
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
  },
  replyBarSender: { fontSize: 12, fontWeight: '600', color: '#00A86B', marginBottom: 1 },
  replyBarText: { fontSize: 12, color: '#4a7fa5' },

  inputRow: { flexDirection: 'row', alignItems: 'flex-end', backgroundColor: '#0d1b2a', paddingHorizontal: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)', gap: 6 },
  iconBtn: { padding: 8 },
  textInput: { flex: 1, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, maxHeight: 100, color: '#E8F4F8' },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },

  infoOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  infoBox: { backgroundColor: '#0d1b2a', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  infoHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  infoTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
  infoSubtitle: { fontSize: 13, color: '#4a7fa5', marginBottom: 16 },
  memberRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12 },
  memberAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  memberAvatarText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  memberName: { fontSize: 15, color: '#E8F4F8' },
  memberPhone: { fontSize: 12, color: '#4a7fa5', marginTop: 2 },
  addMemberBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 8,
    borderRadius: 16, borderWidth: 1, borderColor: '#00A86B',
    marginBottom: 12,
  },
  addMemberBtnText: { color: '#00A86B', fontWeight: '600', fontSize: 13 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  contextMenuBox: {
    backgroundColor: '#0d1b2a', borderRadius: 16,
    padding: 16, width: 300, elevation: 8,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  reactionPickerRow: { flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 8 },
  reactionPickerBtn: { padding: 4 },
  contextDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.08)', marginVertical: 8 },
  contextItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 4 },
  contextItemText: { fontSize: 15, color: '#E8F4F8' },

  moreMenuBox: {
    position: 'absolute', top: StatusBar.currentHeight ? StatusBar.currentHeight + 56 : 100,
    right: 12, backgroundColor: '#0d1b2a', borderRadius: 12,
    padding: 8, elevation: 8, minWidth: 220,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  disappearTitle: {
    fontSize: 16, fontWeight: 'bold', color: '#E8F4F8',
    marginBottom: 8, paddingBottom: 8,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)',
  },

  forwardBox: {
    backgroundColor: '#0d1b2a', borderTopLeftRadius: 20, borderTopRightRadius: 20,
    padding: 20, maxHeight: '70%', width: '100%',
    position: 'absolute', bottom: 0,
  },
  forwardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  forwardTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
  forwardItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  forwardAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  forwardItemName: { fontSize: 15, color: '#E8F4F8', flex: 1 },

  gifBtn: {
    paddingHorizontal: 7, paddingVertical: 4,
    borderRadius: 6, backgroundColor: '#0d1b2a',
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.4)',
    justifyContent: 'center', alignItems: 'center',
    marginVertical: 4,
  },
  gifBtnText: { fontSize: 11, fontWeight: 'bold', color: '#00A86B' },

  attachBox: {
    backgroundColor: '#0d1b2a', borderRadius: 16,
    padding: 20, width: 280,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
    flexDirection: 'row', justifyContent: 'space-around',
  },
  attachOption: { alignItems: 'center', gap: 6 },
  attachIcon: {
    width: 52, height: 52, borderRadius: 26,
    backgroundColor: '#0f2033', justifyContent: 'center', alignItems: 'center',
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
  },
  attachLabel: { fontSize: 11, color: '#4a7fa5', textAlign: 'center' },

  docRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.15)', borderRadius: 8,
    padding: 10, marginBottom: 4, minWidth: 160,
  },
  docName: { fontSize: 13, color: '#E8F4F8', fontWeight: '600' },
  docSize: { fontSize: 11, color: '#4a7fa5', marginTop: 2 },

  docPreviewBox: {
    backgroundColor: '#0d1b2a', borderRadius: 16,
    padding: 20, width: 300,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  docPreviewTitle: { fontSize: 17, fontWeight: 'bold', color: '#E8F4F8', marginBottom: 16 },
  docPreviewRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 20 },
  docPreviewName: { fontSize: 14, color: '#E8F4F8', fontWeight: '600' },
  docPreviewSize: { fontSize: 12, color: '#4a7fa5', marginTop: 4 },
  docPreviewBtns: { flexDirection: 'row', gap: 12, justifyContent: 'flex-end' },
  docPreviewBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8 },

  gifModalOverlay: { flex: 1, backgroundColor: '#060d14', paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44 },
  gifModalBox: { flex: 1 },
  gifModalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 },
  gifModalTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
  gifSearchRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 10, gap: 8 },
  gifSearchInput: {
    flex: 1, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, color: '#E8F4F8',
  },
  gifSearchBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },

  galleryRoot: { flex: 1, backgroundColor: '#060d14' },
  galleryHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 16, paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 12, backgroundColor: '#0d1b2a',
  },
  galleryTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8' },
  galleryPlayOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    justifyContent: 'center', alignItems: 'center',
  },

  fullscreenModal: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center', alignItems: 'center' },
  fullscreenClose: { position: 'absolute', top: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, right: 16, zIndex: 10, padding: 8 },
  fullscreenImage: { width: '100%', height: '80%' },

  descRow: {
    flexDirection: 'row', alignItems: 'flex-start',
    marginBottom: 12, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  descText: { flex: 1, fontSize: 13, color: '#4a7fa5', lineHeight: 18 },
  descInput: {
    flex: 1, backgroundColor: '#0f2033', borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: '#E8F4F8',
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.4)', minHeight: 40,
  },
  descSaveBtn: { paddingHorizontal: 8, paddingVertical: 6 },

  inviteRow: {
    flexDirection: 'row', gap: 10, marginBottom: 14,
    paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  inviteBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#0f2033', borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: 8,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
  },
  inviteBtnText: { fontSize: 13, color: '#00A86B', fontWeight: '600' },

  makeAdminBtn: { fontSize: 12, color: '#00A86B', fontWeight: '600', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: 'rgba(0,168,107,0.12)', overflow: 'hidden' },
  removeBtn: { fontSize: 12, color: '#ff4444', fontWeight: '600', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: 'rgba(255,68,68,0.1)', overflow: 'hidden' },

  pollContainer: { minWidth: 180, maxWidth: 260 },
  pollQuestion: { fontSize: 15, fontWeight: 'bold', color: '#E8F4F8', marginBottom: 10 },
  pollOption: {
    marginBottom: 8, borderRadius: 8,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)',
    overflow: 'hidden',
  },
  pollOptionVoted: { borderColor: '#00A86B', borderWidth: 2 },
  pollOptionBar: { flexDirection: 'row', alignItems: 'center', minHeight: 36, position: 'relative' },
  pollOptionFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,168,107,0.2)', borderRadius: 6 },
  pollOptionText: { flex: 1, fontSize: 13, color: '#E8F4F8', paddingHorizontal: 10, paddingVertical: 8, zIndex: 1 },
  pollVoteCount: { fontSize: 12, color: '#4a7fa5', paddingRight: 10, zIndex: 1, fontWeight: '600' },
  pollTotalVotes: { fontSize: 11, color: '#4a7fa5', marginTop: 4, textAlign: 'right' },

  pollModalBox: {
    backgroundColor: '#0d1b2a', borderRadius: 16,
    padding: 20, width: 320,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  pollModalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  pollModalTitle: { fontSize: 17, fontWeight: 'bold', color: '#E8F4F8' },
  pollQuestionInput: {
    backgroundColor: '#0f2033', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: '#E8F4F8',
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)', marginBottom: 10, minHeight: 46,
  },
  pollOptionInput: {
    backgroundColor: '#0f2033', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: '#E8F4F8',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', marginBottom: 8,
  },
  pollAddOptionBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8 },
  pollAddOptionText: { fontSize: 14, color: '#00A86B', fontWeight: '600' },
  pollModalBtns: { flexDirection: 'row', gap: 12, justifyContent: 'flex-end', marginTop: 14 },
  pollModalBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8 },
});
