import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity,
  StyleSheet, StatusBar, KeyboardAvoidingView, Platform,
  Alert, Linking, Image, Modal, ScrollView, TextInput, Clipboard, Dimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Location from 'expo-location';
import { doc, updateDoc, getDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { listenMessages, sendMessage, markAsRead, listenChatList } from '../services/messagingService';
import { uploadMedia } from '../services/mediaService';
import { useAuth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import TransliteratingInput from '../i18n/TransliteratingInput';

const GOOGLE_MAPS_API_KEY = 'AIzaSyASfdIsY19ZYkwpNWxHA1n-ohhqLnIg3yE';
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export default function ChatScreen({ navigation, route }) {
  const { chatId, chatName, contactUid, hasUnread } = route.params || {};
  const { user } = useAuth();
  const { locale } = useLanguage();

  // Core messages state
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [recording, setRecording] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [uploading, setUploading] = useState(false);
  const flatRef = useRef(null);
  const timerRef = useRef(null);
  const scrolledToUnread = useRef(false);
  const [playingId, setPlayingId] = useState(null);
  const soundRef = useRef(null);

  // Reply state
  const [replyTo, setReplyTo] = useState(null);

  // Edit state
  const [editingMsg, setEditingMsg] = useState(null);

  // Context menu state
  const [contextMsg, setContextMsg] = useState(null);
  const [showContextMenu, setShowContextMenu] = useState(false);

  // Forward state
  const [showForwardPicker, setShowForwardPicker] = useState(false);
  const [forwardMsg, setForwardMsg] = useState(null);
  const [chatList, setChatList] = useState([]);

  // Search state
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Disappearing messages state
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showDisappearingModal, setShowDisappearingModal] = useState(false);
  const [disappearingSetting, setDisappearingSetting] = useState('off');

  // Attachment picker
  const [showAttachPicker, setShowAttachPicker] = useState(false);

  // Document preview state
  const [pendingDoc, setPendingDoc] = useState(null); // { uri, name, size, mimeType }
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

  // Link previews state: { [msgId]: { title, description, url, image } }
  const [linkPreviews, setLinkPreviews] = useState({});
  const fetchedLinks = useRef(new Set());

  // Load chat settings on mount
  useEffect(() => {
    if (!chatId) return;
    getDoc(doc(db, 'chats', chatId)).then(snap => {
      if (snap.exists()) {
        const d = snap.data();
        if (d.disappearing) setDisappearingSetting(d.disappearing);
      }
    }).catch(() => {});
  }, [chatId]);

  // Listen for chat list (for forward picker)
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
      if (hasUnread && !scrolledToUnread.current && msgs.length > 0) {
        scrolledToUnread.current = true;
        const firstUnreadIdx = msgs.findIndex(m => !(m.readBy || []).includes(user?.uid));
        if (firstUnreadIdx > 0) {
          setTimeout(() => {
            flatRef.current?.scrollToIndex({ index: firstUnreadIdx, animated: true });
          }, 300);
        }
      }
    }, user?.uid);
    return () => {
      unsub();
      soundRef.current?.unloadAsync().catch(() => {});
    };
  }, [chatId]);

  // Fetch link previews for messages containing URLs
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

  // Filter messages by disappearing window and search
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
      ? { id: replyTo.id, text: replyTo.text || '', senderName: replyTo.senderName || replyTo.senderId || '' }
      : null;
    setReplyTo(null);

    try {
      await sendMessage(chatId, { senderId: user.uid, text: t, type: 'text', replyTo: replyData });
    } catch (err) {
      Alert.alert('Error', 'Message failed to send');
      setText(t);
    }
  }

  async function playVoiceNote(msgId, url) {
    if (playingId === msgId) {
      try { await soundRef.current?.stopAsync(); await soundRef.current?.unloadAsync(); } catch (_) {}
      soundRef.current = null;
      setPlayingId(null);
      return;
    }
    try { await soundRef.current?.stopAsync(); await soundRef.current?.unloadAsync(); } catch (_) {}
    soundRef.current = null;
    setPlayingId(msgId);
    try {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true, playThroughEarpieceAndroid: false });
      const { sound } = await Audio.Sound.createAsync({ uri: url }, { shouldPlay: true });
      soundRef.current = sound;
      sound.setOnPlaybackStatusUpdate(status => {
        if (status.didJustFinish) {
          sound.unloadAsync().catch(() => {});
          soundRef.current = null;
          setPlayingId(null);
        }
      });
    } catch (err) {
      setPlayingId(null);
      Alert.alert('Playback error', err.message);
    }
  }

  async function handleImage() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') return Alert.alert('Permission needed', 'Allow photo access');
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.All, quality: 0.7 });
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
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') return Alert.alert('Permission needed', 'Allow camera access');
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.8 });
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
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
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
    try {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording: rec } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      setRecording(rec);
      setIsRecording(true);
      setRecSeconds(0);
      timerRef.current = setInterval(() => setRecSeconds(s => s + 1), 1000);
    } catch (err) {
      Alert.alert('Error', 'Could not start recording: ' + err.message);
    }
  }

  async function stopRecording() {
    if (!recording) return;
    clearInterval(timerRef.current);
    setIsRecording(false);
    const duration = recSeconds;
    setRecSeconds(0);
    const rec = recording;
    setRecording(null);
    try {
      await rec.stopAndUnloadAsync();
      const uri = rec.getURI();
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
      if (uri && duration >= 1) {
        const info = await FileSystem.getInfoAsync(uri);
        if (!info.exists) throw new Error('Recording file not found');
        setUploading(true);
        const url = await uploadMedia(uri, 'audio', chatId);
        await sendMessage(chatId, { senderId: user.uid, text: '', type: 'voice', mediaUrl: url, duration });
      }
    } catch (err) {
      Alert.alert('Error', 'Voice note failed: ' + err.message);
    } finally {
      setUploading(false);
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
      // Remove reaction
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
    // Only own messages within 10 minutes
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

  // ── Tick display ──────────────────────────────────────────────────────────

  function getTicks(msg) {
    const myUid = user?.uid;
    const readBy = msg.readBy || [];
    const deliveredTo = msg.deliveredTo || [];
    const otherRead = readBy.some(u => u !== myUid);
    const otherDelivered = deliveredTo.some(u => u !== myUid);
    if (otherRead) return { text: '\u2713\u2713', color: '#4fc3f7' };
    if (otherDelivered) return { text: '\u2713\u2713', color: 'rgba(255,255,255,0.85)' };
    return { text: '\u2713', color: 'rgba(255,255,255,0.6)' };
  }

  // ── Highlight matching text in search ────────────────────────────────────

  function renderHighlightedText(content, style) {
    if (!searchQuery.trim()) return <Text style={style}>{content}</Text>;
    const lower = content.toLowerCase();
    const q = searchQuery.toLowerCase();
    const idx = lower.indexOf(q);
    if (idx === -1) return <Text style={style}>{content}</Text>;
    return (
      <Text style={style}>
        {content.slice(0, idx)}
        <Text style={{ backgroundColor: 'rgba(0,168,107,0.3)' }}>{content.slice(idx, idx + q.length)}</Text>
        {content.slice(idx + q.length)}
      </Text>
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
              // Toggle own reaction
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
    const ticks = isMine ? getTicks(item) : null;

    if (item.deleted) {
      return (
        <View style={[styles.msgRow, isMine ? styles.msgRowRight : styles.msgRowLeft]}>
          <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleOther, { opacity: 0.6 }]}>
            <Text style={{ fontStyle: 'italic', color: '#8888A0', fontSize: 14 }}>This message was deleted</Text>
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
                <Text style={styles.replyQuoteText} numberOfLines={2}>
                  {item.replyTo.text || ''}
                </Text>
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
                <Ionicons name="download-outline" size={20} color={isMine ? '#fff' : '#8888A0'} />
              </TouchableOpacity>
            )}
            {(item.type === 'audio' || item.type === 'voice') && item.mediaUrl && (
              <TouchableOpacity style={styles.audioRow} onPress={() => playVoiceNote(item.id, item.mediaUrl)}>
                <Ionicons
                  name={playingId === item.id ? 'pause-circle' : 'play-circle'}
                  size={32}
                  color={isMine ? '#fff' : '#008751'}
                />
                <Text style={[styles.audioDur, isMine && { color: '#fff' }]}>
                  {item.duration
                    ? `${Math.floor(item.duration / 60)}:${String(item.duration % 60).padStart(2, '0')}`
                    : 'Voice note'}
                </Text>
              </TouchableOpacity>
            )}
            {item.type === 'location' && item.latitude != null && item.longitude != null && (
              <TouchableOpacity
                onPress={() => Linking.openURL(`https://maps.google.com/?q=${item.latitude},${item.longitude}`)}
              >
                <Image
                  source={{
                    uri: `https://maps.googleapis.com/maps/api/staticmap?center=${item.latitude},${item.longitude}&zoom=15&size=200x150&markers=${item.latitude},${item.longitude}&key=${GOOGLE_MAPS_API_KEY}`,
                  }}
                  style={styles.mapImage}
                  resizeMode="cover"
                />
                <View style={styles.locationRow}>
                  <Ionicons name="location" size={16} color={isMine ? '#fff' : '#008751'} />
                  <Text style={[styles.locationText, isMine && { color: '#fff' }]} numberOfLines={1}>
                    {item.address || `${item.latitude?.toFixed(4)}, ${item.longitude?.toFixed(4)}`}
                  </Text>
                </View>
                <Text style={[styles.locationHint, isMine && { color: 'rgba(255,255,255,0.7)' }]}>
                  Tap to open in Maps
                </Text>
              </TouchableOpacity>
            )}
            {(item.type === 'text' || !item.type) && item.text ? (
              renderHighlightedText(item.text, [styles.msgText, isMine && { color: '#fff' }])
            ) : null}
            {item.type === 'location' && !item.latitude && item.text ? (
              <Text style={[styles.msgText, isMine && { color: '#fff' }]}>{item.text}</Text>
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
                {item.createdAt?.seconds
                  ? new Date(item.createdAt.seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : ''}
              </Text>
              {item.edited && (
                <Text style={styles.editedLabel}>(edited)</Text>
              )}
              {isMine && ticks && (
                <Text style={[styles.ticks, { color: ticks.color }]}>{ticks.text}</Text>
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
      <StatusBar barStyle="light-content" backgroundColor="#0D0D1A" />

      {/* Header */}
      <LinearGradient colors={['#1A1A2E', '#0D0D1A']} style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={24} color="#E8E8F0" />
        </TouchableOpacity>
        <View style={styles.headerAvatar}>
          <Text style={styles.headerAvatarText}>{chatName?.charAt(0).toUpperCase() || '?'}</Text>
        </View>
        <Text style={styles.headerName} numberOfLines={1}>{chatName || 'Chat'}</Text>

        {/* Search icon */}
        <TouchableOpacity
          style={{ marginLeft: 'auto', padding: 6 }}
          onPress={() => { setSearchVisible(v => !v); setSearchQuery(''); }}
        >
          <Ionicons name="search-outline" size={22} color="#E8E8F0" />
        </TouchableOpacity>

        <TouchableOpacity
          style={{ marginLeft: 8, padding: 6 }}
          onPress={() => navigation.navigate('Call', {
            callId: `${user?.uid}_${contactUid}_${Date.now()}`,
            callType: 'voice', callerId: user?.uid, calleeId: contactUid,
            callerName: user?.displayName || 'User', isCallee: false,
          })}
        >
          <Ionicons name="call-outline" size={22} color="#E8E8F0" />
        </TouchableOpacity>
        <TouchableOpacity
          style={{ marginLeft: 8, padding: 6 }}
          onPress={() => navigation.navigate('Call', {
            callId: `${user?.uid}_${contactUid}_${Date.now()}`,
            callType: 'video', callerId: user?.uid, calleeId: contactUid,
            callerName: user?.displayName || 'User', isCallee: false,
          })}
        >
          <Ionicons name="videocam-outline" size={22} color="#E8E8F0" />
        </TouchableOpacity>

        {/* 3-dot more menu */}
        <TouchableOpacity style={{ marginLeft: 8, padding: 6 }} onPress={() => setShowMoreMenu(true)}>
          <Ionicons name="ellipsis-vertical" size={22} color="#E8E8F0" />
        </TouchableOpacity>
      </LinearGradient>

      {/* Search bar */}
      {searchVisible && (
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={18} color="#8888A0" style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search messages..."
            placeholderTextColor="#8888A0"
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoFocus
          />
          <TouchableOpacity onPress={() => { setSearchVisible(false); setSearchQuery(''); }}>
            <Ionicons name="close" size={20} color="#8888A0" />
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
              {replyTo.senderName || replyTo.senderId || 'Unknown'}
            </Text>
            <Text style={styles.replyBarText} numberOfLines={1}>
              {replyTo.text || '[media]'}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setReplyTo(null)} style={{ padding: 4 }}>
            <Ionicons name="close" size={20} color="#8888A0" />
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
            <Ionicons name="close" size={20} color="#8888A0" />
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.inputRow}>
        <TouchableOpacity style={styles.iconBtn} onPress={() => setShowAttachPicker(true)}>
          <Ionicons name="attach" size={24} color="#8888A0" />
        </TouchableOpacity>
        <TouchableOpacity style={styles.iconBtn} onPress={handleCamera}>
          <Ionicons name="camera-outline" size={24} color="#8888A0" />
        </TouchableOpacity>
        <TouchableOpacity style={styles.gifBtn} onPress={() => setShowGifModal(true)}>
          <Text style={styles.gifBtnText}>GIF</Text>
        </TouchableOpacity>
        <TransliteratingInput
          style={styles.textInput}
          placeholder="Message..."
          placeholderTextColor="#8888A0"
          value={text}
          onChangeText={setText}
          multiline
          lang={locale}
          autoCorrect={true}
          keyboardType="default"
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

      {/* ── Context Menu Modal ──────────────────────────────────────────── */}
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
            {/* Reaction row */}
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
            {/* Action buttons */}
            <TouchableOpacity style={styles.contextItem} onPress={handleReply}>
              <Ionicons name="return-down-back-outline" size={20} color="#E8E8F0" />
              <Text style={styles.contextItemText}>Reply</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.contextItem} onPress={handleForward}>
              <Ionicons name="share-outline" size={20} color="#E8E8F0" />
              <Text style={styles.contextItemText}>Forward</Text>
            </TouchableOpacity>
            {contextMsg?.senderId === user?.uid && (contextMsg?.type === 'text' || !contextMsg?.type) && (
              <TouchableOpacity style={styles.contextItem} onPress={handleEdit}>
                <Ionicons name="pencil-outline" size={20} color="#E8E8F0" />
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
              <Ionicons name="copy-outline" size={20} color="#E8E8F0" />
              <Text style={styles.contextItemText}>Copy</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Forward Picker Modal ────────────────────────────────────────── */}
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
                <Ionicons name="close" size={24} color="#8888A0" />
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

      {/* ── More Menu Modal ─────────────────────────────────────────────── */}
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
              <Ionicons name="timer-outline" size={20} color="#E8E8F0" />
              <Text style={styles.contextItemText}>Disappearing messages</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.contextItem}
              onPress={() => { setShowMoreMenu(false); setShowGallery(true); }}
            >
              <Ionicons name="images-outline" size={20} color="#E8E8F0" />
              <Text style={styles.contextItemText}>Media &amp; Files</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Disappearing Messages Modal ─────────────────────────────────── */}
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
                style={[styles.docPreviewBtn, { backgroundColor: '#16213E' }]}
                onPress={() => { setShowDocPreview(false); setPendingDoc(null); }}
              >
                <Text style={{ color: '#E8E8F0', fontWeight: '600' }}>Cancel</Text>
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
                <Ionicons name="close" size={24} color="#8888A0" />
              </TouchableOpacity>
            </View>
            <View style={styles.gifSearchRow}>
              <TextInput
                style={styles.gifSearchInput}
                placeholder="Search GIFs..."
                placeholderTextColor="#8888A0"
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
              <Text style={{ color: '#8888A0', textAlign: 'center', marginTop: 20 }}>Searching…</Text>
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
              <Ionicons name="close" size={24} color="#E8E8F0" />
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
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0D0D1A' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 12,
    paddingHorizontal: 12,
    gap: 8,
  },
  headerAvatar: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: '#00A86B',
    justifyContent: 'center', alignItems: 'center',
  },
  headerAvatarText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  headerName: { color: '#E8E8F0', fontSize: 16, fontWeight: '600', flex: 1 },

  searchBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#16213E', paddingHorizontal: 12, paddingVertical: 8,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  searchInput: { flex: 1, color: '#E8E8F0', fontSize: 15 },

  msgRow: { marginBottom: 2 },
  msgRowRight: { alignItems: 'flex-end' },
  msgRowLeft: { alignItems: 'flex-start' },
  bubble: { maxWidth: '80%', borderRadius: 12, padding: 10, paddingBottom: 6 },
  bubbleMine: { backgroundColor: '#00A86B', borderBottomRightRadius: 2 },
  bubbleOther: {
    backgroundColor: '#1A1A2E', borderBottomLeftRadius: 2,
    elevation: 4, borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
    shadowColor: '#00A86B', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
  },
  msgText: { fontSize: 15, color: '#E8E8F0', lineHeight: 20 },
  msgTime: { fontSize: 10, color: '#8888A0', marginTop: 3 },
  msgMetaRow: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    alignSelf: 'flex-end', marginTop: 3,
  },
  ticks: { fontSize: 12, fontWeight: '700', letterSpacing: -1 },
  editedLabel: { fontSize: 10, color: '#8888A0', fontStyle: 'italic' },

  forwardedLabel: {
    fontSize: 11, color: '#8888A0', fontStyle: 'italic', marginBottom: 4,
  },

  replyQuote: {
    borderLeftWidth: 3, borderLeftColor: '#00A86B',
    paddingLeft: 8, marginBottom: 6,
    backgroundColor: 'rgba(0,168,107,0.08)', borderRadius: 4, padding: 6,
  },
  replyQuoteSender: { fontSize: 11, color: '#00A86B', fontWeight: '600', marginBottom: 2 },
  replyQuoteText: { fontSize: 12, color: '#8888A0', fontStyle: 'italic' },

  reactionsRow: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 4,
    marginTop: 2, marginLeft: 4,
  },
  reactionChip: {
    backgroundColor: '#16213E', borderRadius: 12,
    paddingHorizontal: 8, paddingVertical: 3,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
  },
  reactionText: { fontSize: 13, color: '#E8E8F0' },

  msgImage: { width: 200, height: 150, borderRadius: 8, marginBottom: 4 },
  mapImage: { width: 200, height: 120, borderRadius: 8, marginBottom: 4 },
  audioRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  audioDur: { fontSize: 14, color: '#8888A0' },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  locationText: { fontSize: 12, color: '#8888A0', flex: 1 },
  locationHint: { fontSize: 11, color: '#8888A0', marginTop: 2 },

  linkPreviewCard: {
    marginTop: 8, borderRadius: 8, backgroundColor: '#16213E',
    overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  linkPreviewImage: { width: '100%', height: 100 },
  linkPreviewTitle: { fontSize: 13, fontWeight: 'bold', color: '#E8E8F0', padding: 8, paddingBottom: 2 },
  linkPreviewDesc: { fontSize: 11, color: '#8888A0', paddingHorizontal: 8, paddingBottom: 4 },
  linkPreviewDomain: { fontSize: 11, color: '#00A86B', paddingHorizontal: 8, paddingBottom: 8 },
  linkUrl: { fontSize: 13, color: '#00A86B', marginTop: 4, textDecorationLine: 'underline' },

  recBar: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#1A1A2E',
    paddingHorizontal: 16, paddingVertical: 10, gap: 10,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
  },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#ff4444' },
  recText: { flex: 1, fontSize: 14, fontWeight: '600', color: '#E8E8F0' },
  recStop: { padding: 4 },

  replyBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#1A1A2E', paddingHorizontal: 14, paddingVertical: 8,
    borderLeftWidth: 3, borderLeftColor: '#00A86B',
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
  },
  replyBarSender: { fontSize: 12, fontWeight: '600', color: '#00A86B', marginBottom: 1 },
  replyBarText: { fontSize: 12, color: '#8888A0' },

  inputRow: {
    flexDirection: 'row', alignItems: 'flex-end', backgroundColor: '#0D0D1A',
    paddingHorizontal: 8, paddingVertical: 8,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)', gap: 6,
  },
  iconBtn: { padding: 8 },
  textInput: {
    flex: 1, backgroundColor: '#16213E', borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: 10, fontSize: 15,
    maxHeight: 100, color: '#E8E8F0',
  },
  sendBtn: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: '#00A86B',
    justifyContent: 'center', alignItems: 'center',
  },

  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center', alignItems: 'center',
  },
  contextMenuBox: {
    backgroundColor: '#1A1A2E', borderRadius: 16,
    padding: 16, width: 300, elevation: 8,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  reactionPickerRow: {
    flexDirection: 'row', justifyContent: 'space-around',
    paddingVertical: 8,
  },
  reactionPickerBtn: { padding: 4 },
  contextDivider: {
    height: 1, backgroundColor: 'rgba(255,255,255,0.08)', marginVertical: 8,
  },
  contextItem: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 12, paddingHorizontal: 4,
  },
  contextItemText: { fontSize: 15, color: '#E8E8F0' },

  moreMenuBox: {
    position: 'absolute', top: StatusBar.currentHeight ? StatusBar.currentHeight + 56 : 100,
    right: 12, backgroundColor: '#1A1A2E', borderRadius: 12,
    padding: 8, elevation: 8, minWidth: 220,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },

  disappearTitle: {
    fontSize: 16, fontWeight: 'bold', color: '#E8E8F0',
    marginBottom: 8, paddingBottom: 8,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)',
  },

  forwardBox: {
    backgroundColor: '#1A1A2E', borderTopLeftRadius: 20, borderTopRightRadius: 20,
    padding: 20, maxHeight: '70%', width: '100%',
    position: 'absolute', bottom: 0,
  },
  forwardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  forwardTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8E8F0' },
  forwardItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  forwardAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  forwardItemName: { fontSize: 15, color: '#E8E8F0', flex: 1 },

  // GIF button
  gifBtn: {
    paddingHorizontal: 7, paddingVertical: 4,
    borderRadius: 6, backgroundColor: '#16213E',
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.4)',
    justifyContent: 'center', alignItems: 'center',
    marginVertical: 4,
  },
  gifBtnText: { fontSize: 11, fontWeight: 'bold', color: '#00A86B' },

  // Attachment picker
  attachBox: {
    backgroundColor: '#1A1A2E', borderRadius: 16,
    padding: 20, width: 280,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
    flexDirection: 'row', justifyContent: 'space-around',
  },
  attachOption: { alignItems: 'center', gap: 6 },
  attachIcon: {
    width: 52, height: 52, borderRadius: 26,
    backgroundColor: '#16213E', justifyContent: 'center', alignItems: 'center',
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
  },
  attachLabel: { fontSize: 11, color: '#8888A0', textAlign: 'center' },

  // Document row in message
  docRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.15)', borderRadius: 8,
    padding: 10, marginBottom: 4, minWidth: 160,
  },
  docName: { fontSize: 13, color: '#E8E8F0', fontWeight: '600' },
  docSize: { fontSize: 11, color: '#8888A0', marginTop: 2 },

  // Document preview modal
  docPreviewBox: {
    backgroundColor: '#1A1A2E', borderRadius: 16,
    padding: 20, width: 300,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  docPreviewTitle: { fontSize: 17, fontWeight: 'bold', color: '#E8E8F0', marginBottom: 16 },
  docPreviewRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 20 },
  docPreviewName: { fontSize: 14, color: '#E8E8F0', fontWeight: '600' },
  docPreviewSize: { fontSize: 12, color: '#8888A0', marginTop: 4 },
  docPreviewBtns: { flexDirection: 'row', gap: 12, justifyContent: 'flex-end' },
  docPreviewBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8 },

  // GIF modal
  gifModalOverlay: { flex: 1, backgroundColor: '#0D0D1A', paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44 },
  gifModalBox: { flex: 1 },
  gifModalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 },
  gifModalTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8E8F0' },
  gifSearchRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 10, gap: 8 },
  gifSearchInput: {
    flex: 1, backgroundColor: '#16213E', borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, color: '#E8E8F0',
  },
  gifSearchBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },

  // Gallery
  galleryRoot: { flex: 1, backgroundColor: '#0D0D1A' },
  galleryHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 16, paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 12,
  },
  galleryTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8E8F0' },
  galleryPlayOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    justifyContent: 'center', alignItems: 'center',
  },

  // Fullscreen viewer
  fullscreenModal: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center', alignItems: 'center' },
  fullscreenClose: { position: 'absolute', top: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, right: 16, zIndex: 10, padding: 8 },
  fullscreenImage: { width: '100%', height: '80%' },
});
