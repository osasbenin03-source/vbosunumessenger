import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity,
  StyleSheet, StatusBar, KeyboardAvoidingView, Platform,
  Alert, Linking, Image, ImageBackground, Modal, ScrollView, TextInput, Clipboard, Dimensions, AppState, Share,
  Keyboard, ActivityIndicator,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { Audio, Video } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Location from 'expo-location';
import * as MediaLibrary from 'expo-media-library';
import UnicodeText from '../i18n/UnicodeText';
import {
  doc, updateDoc, getDoc, onSnapshot, serverTimestamp, arrayUnion, arrayRemove,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { listenMessages, sendMessage, markAsRead, listenChatList, getPendingMessages, flushPendingMessages } from '../services/messagingService';
import { uploadMedia } from '../services/mediaService';
import { useAuth } from '../hooks/useAuth';
import { useLanguage, LOCALE_MAP } from '../i18n/LanguageContext';
import TransliteratingInput from '../i18n/TransliteratingInput';
import { formatDistanceToNow } from 'date-fns';

const GOOGLE_MAPS_API_KEY = 'AIzaSyASfdIsY19ZYkwpNWxHA1n-ohhqLnIg3yE';
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

async function translateText(text, targetLang) {
  try {
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' + targetLang + '&dt=t&q=' + encodeURIComponent(text);
    const res = await fetch(url);
    const json = await res.json();
    return json[0]?.map(t => t[0]).join('') || text;
  } catch (_) { return null; }
}

export default function ChatScreen({ navigation, route }) {
  const { chatId, chatName, contactUid, hasUnread } = route.params || {};
  const { user } = useAuth();
  const { locale, selectedLanguage } = useLanguage();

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

  // Wallpaper state
  const [wallpaper, setWallpaper] = useState(null);

  // Font size
  const [fontSize, setFontSize] = useState(15);

  // Attachment picker
  const [showAttachPicker, setShowAttachPicker] = useState(false);

  // Document preview state
  const [pendingDoc, setPendingDoc] = useState(null);
  const [showDocPreview, setShowDocPreview] = useState(false);

  // Translated messages state
  const [translatedMsgs, setTranslatedMsgs] = useState({});

  // Pending media preview — picked media waits here until Send is pressed
  const [pendingMedia, setPendingMedia] = useState(null); // { uri, type, name }
  const [uploadPercent, setUploadPercent] = useState(0);
  const [sendingMedia, setSendingMedia] = useState(false);

  // Calculator panel (replaces the emoji picker button)
  const [showCalculator, setShowCalculator] = useState(false);
  const [calc, setCalc] = useState({ display: '0', prev: null, op: null, fresh: true });

  // Media action sheet (tap an image/video bubble)
  const [mediaSheetMsg, setMediaSheetMsg] = useState(null);

  // View once toggle
  const [viewOnceEnabled, setViewOnceEnabled] = useState(false);

  // Translation state: { [msgId]: translatedText }
  const [translations, setTranslations] = useState({});
  const [translatingId, setTranslatingId] = useState(null);

  // Transcription state: { [msgId]: transcribedText }
  const [transcriptions, setTranscriptions] = useState({});
  const [transcribingId, setTranscribingId] = useState(null);

  // Pending queue indicator
  const [pendingCount, setPendingCount] = useState(0);

  // Optimistic local messages added while queued (pending: true)
  const [optimisticMsgs, setOptimisticMsgs] = useState([]);

  // GIF modal state
  const [showGifModal, setShowGifModal] = useState(false);
  const [gifQuery, setGifQuery] = useState('');
  const [gifResults, setGifResults] = useState([]);
  const [gifLoading, setGifLoading] = useState(false);

  // Media gallery state
  const [showGallery, setShowGallery] = useState(false);
  const [galleryItem, setGalleryItem] = useState(null);

  // Link previews
  const [linkPreviews, setLinkPreviews] = useState({});
  const fetchedLinks = useRef(new Set());

  // Online / last seen state
  const [contactOnline, setContactOnline] = useState(false);
  const [contactLastSeen, setContactLastSeen] = useState(null);

  // Block state
  const [isBlocked, setIsBlocked] = useState(false);

  const windowWidth = Dimensions.get('window').width;

  // ── AppState → presence ───────────────────────────────────────────────────

  useEffect(() => {
    // Poll pending queue count on mount and when app becomes active
    function refreshPendingCount() {
      getPendingMessages().then(msgs => setPendingCount(msgs.length)).catch(() => {});
    }
    refreshPendingCount();
    // Flush pending messages when chat opens
    flushPendingMessages().catch(() => {});
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') refreshPendingCount();
    });
    return () => sub.remove();
  }, []);


  useEffect(() => {
    if (!user?.uid) return;

    async function setPresence(isOnline) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          online: isOnline,
          lastSeen: serverTimestamp(),
        });
      } catch (_) {}
    }

    setPresence(true);

    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setPresence(true);
      } else if (state === 'background' || state === 'inactive') {
        setPresence(false);
      }
    });

    return () => {
      sub.remove();
      setPresence(false);
    };
  }, [user?.uid]);

  // ── Contact online listener ───────────────────────────────────────────────

  useEffect(() => {
    if (!contactUid) return;
    const unsub = onSnapshot(doc(db, 'users', contactUid), snap => {
      if (snap.exists()) {
        const data = snap.data();
        setContactOnline(data.online === true);
        setContactLastSeen(data.lastSeen || null);
      }
    }, () => {});
    return unsub;
  }, [contactUid]);

  // ── Block status check on mount ───────────────────────────────────────────

  useEffect(() => {
    if (!user?.uid || !contactUid) return;
    getDoc(doc(db, 'users', user.uid)).then(snap => {
      if (snap.exists()) {
        const blocked = snap.data().blockedUsers || [];
        setIsBlocked(blocked.includes(contactUid));
      }
    }).catch(() => {});
  }, [user?.uid, contactUid]);

  // ── Block / Unblock helpers ───────────────────────────────────────────────

  async function blockContact() {
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        blockedUsers: arrayUnion(contactUid),
      });
      setIsBlocked(true);
      setShowMoreMenu(false);
    } catch (err) {
      Alert.alert('Error', 'Could not block contact.');
    }
  }

  async function unblockContact() {
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        blockedUsers: arrayRemove(contactUid),
      });
      setIsBlocked(false);
    } catch (err) {
      Alert.alert('Error', 'Could not unblock contact.');
    }
  }

  // ── Load chat settings ────────────────────────────────────────────────────

  useEffect(() => {
    if (!chatId) return;
    getDoc(doc(db, 'chats', chatId)).then(snap => {
      if (snap.exists()) {
        const d = snap.data();
        if (d.disappearing) setDisappearingSetting(d.disappearing);
      }
    }).catch(() => {});

    // Load wallpaper for this chat
    AsyncStorage.getItem(`wallpaper_${chatId}`).then(val => {
      if (val) setWallpaper(val);
    }).catch(() => {});

    // Load font size
    AsyncStorage.getItem('fontSize').then(val => {
      if (val) setFontSize(parseInt(val, 10));
    }).catch(() => {});
  }, [chatId]);

  // ── Forward picker chat list ──────────────────────────────────────────────

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = listenChatList(user.uid, list => setChatList(list));
    return unsub;
  }, [user?.uid]);

  // ── Message listener ──────────────────────────────────────────────────────

  useEffect(() => {
    if (!chatId) return;
    const unsub = listenMessages(chatId, msgs => {
      setMessages(msgs);
      // Remove optimistic entries that have a matching real message (same text within 30s)
      setOptimisticMsgs(prev => {
        if (!prev.length) return prev;
        const now = Date.now();
        return prev.filter(opt => {
          const matched = msgs.some(m =>
            m.senderId === opt.senderId &&
            m.text === opt.text &&
            Math.abs(now - opt._localTs) < 30000
          );
          return !matched;
        });
      });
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

  // ── Link previews ─────────────────────────────────────────────────────────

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

  // ── Disappearing messages filter ──────────────────────────────────────────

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
    })
    .concat(optimisticMsgs.filter(opt => {
      if (!searchQuery.trim()) return true;
      return (opt.text || '').toLowerCase().includes(searchQuery.toLowerCase());
    }));

  // ── Send ──────────────────────────────────────────────────────────────────

  async function handleSend() {
    // Pending media always wins — it only sends on this explicit press
    if (pendingMedia) {
      await sendPendingMedia();
      return;
    }
    const t = text.trim();
    if (!t || !user?.uid) return;
    if (isBlocked) return;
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
      const result = await sendMessage(chatId, { senderId: user.uid, text: t, type: 'text', replyTo: replyData });
      if (result === 'queued') {
        // Add an optimistic local message so the user sees it immediately
        const optimistic = {
          id: `opt_${Date.now()}`,
          senderId: user.uid,
          text: t,
          type: 'text',
          pending: true,
          createdAt: null,
          replyTo: replyData,
          _localTs: Date.now(),
        };
        setOptimisticMsgs(prev => [...prev, optimistic]);
        setPendingCount(c => c + 1);
      }
    } catch (err) {
      Alert.alert('Error', 'Message failed to send');
      setText(t);
    }
  }

  // ── Voice note ────────────────────────────────────────────────────────────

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

  // ── Media handlers ────────────────────────────────────────────────────────

  async function handleImage() {
    const { status } = await ImagePicker.getMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      const { status: s2 } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (s2 !== 'granted') return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.All,
      quality: 0.6,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    setUploadPercent(0);
    setPendingMedia({
      uri: asset.uri,
      type: asset.type === 'video' ? 'video' : 'image',
      name: asset.fileName || null,
    });
  }

  async function handleCamera() {
    const { status } = await ImagePicker.getCameraPermissionsAsync();
    if (status !== 'granted') {
      const { status: s2 } = await ImagePicker.requestCameraPermissionsAsync();
      if (s2 !== 'granted') return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.6,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    setUploadPercent(0);
    setPendingMedia({ uri: asset.uri, type: 'image', name: asset.fileName || null });
  }

  function cancelPendingMedia() {
    if (sendingMedia) return;
    setPendingMedia(null);
    setUploadPercent(0);
  }

  async function sendPendingMedia() {
    if (!pendingMedia || sendingMedia || !user?.uid || isBlocked) return;
    setSendingMedia(true);
    setUploadPercent(0);
    const caption = text.trim();
    setText('');
    const media = pendingMedia;
    try {
      const url = await uploadMedia(media.uri, media.type, chatId, media.name, progress => {
        setUploadPercent(typeof progress?.percent === 'number' ? progress.percent : 0);
      });
      await sendMessage(chatId, {
        senderId: user.uid,
        text: caption,
        type: media.type,
        mediaUrl: url,
        fileName: media.name,
        viewOnce: viewOnceEnabled,
      });
      setPendingMedia(null);
      setUploadPercent(0);
      setViewOnceEnabled(false);
    } catch (err) {
      setText(caption); // don't lose the caption on failure
      Alert.alert('Upload failed', err.message);
    } finally {
      setSendingMedia(false);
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
      const url = await uploadMedia(pendingDoc.uri, 'document', chatId, pendingDoc.name);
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

  // ── Translation ───────────────────────────────────────────────────────────

  async function translateMessage(msgId, text) {
    if (!text) return;
    try {
      const targetLang = 'en'; // Default to English
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`;
      const res = await fetch(url);
      const json = await res.json();
      const translated = json[0]?.map(t => t[0]).join('') || text;
      setTranslatedMsgs(prev => ({ ...prev, [msgId]: translated }));
    } catch (_) {
      Alert.alert('Translation failed', 'Could not translate this message.');
    }
  }

  // ── Context menu ──────────────────────────────────────────────────────────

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
    deleteMessage(msg);
  }

  function deleteMessage(msg) {
    if (!msg) return;
    setMediaSheetMsg(null);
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

  // ── In-chat calculator ────────────────────────────────────────────────────

  function formatCalcResult(value) {
    if (!isFinite(value)) return 'Error';
    return String(Number(value.toFixed(10)));
  }

  function calcApply(a, b, op) {
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '×': return a * b;
      case '÷': return b === 0 ? NaN : a / b;
      default: return b;
    }
  }

  function calcPress(key) {
    setCalc(state => {
      const { display, prev, op, fresh } = state;
      if (key === 'C') return { display: '0', prev: null, op: null, fresh: true };
      if (key === '⌫') {
        if (fresh || display === '0' || display.length <= 1) {
          return { display: '0', prev, op, fresh: true };
        }
        return { display: display.slice(0, -1), prev, op, fresh: false };
      }
      if (/^[0-9]$/.test(key)) {
        if (!fresh && display.replace(/[-.]/g, '').length >= 15) return state;
        const next = fresh || display === '0' ? key : display + key;
        return { display: next, prev, op, fresh: false };
      }
      if (key === '.') {
        if (fresh || display === '0') return { display: '0.', prev, op, fresh: false };
        if (display.includes('.')) return state;
        return { display: display + '.', prev, op, fresh: false };
      }
      if (key === '+' || key === '-' || key === '×' || key === '÷') {
        if (op !== null && prev !== null && !fresh) {
          const result = calcApply(parseFloat(prev), parseFloat(display), op);
          return { display: formatCalcResult(result), prev: formatCalcResult(result), op: key, fresh: true };
        }
        return { display, prev: display, op: key, fresh: true };
      }
      if (key === '=') {
        if (op === null || prev === null) return { display, prev: null, op: null, fresh: true };
        const result = calcApply(parseFloat(prev), parseFloat(display), op);
        return { display: formatCalcResult(result), prev: null, op: null, fresh: true };
      }
      return state;
    });
  }

  function calcInsertToChat() {
    const value = calc.display === 'Error' ? '' : calc.display;
    if (value) setText(t => (t ? `${t} ${value}` : value));
    setShowCalculator(false);
  }

  // ── Media action sheet (tap image / video) ────────────────────────────────

  function openMediaSheet(item) {
    if (!item?.mediaUrl) return;
    setMediaSheetMsg(item);
  }

  async function localizeMediaUri(item) {
    const url = item.type === 'gif' ? item.gifUrl : item.mediaUrl;
    if (!url) return null;
    if (url.startsWith('file://') || url.startsWith('content://')) return url;
    const extMatch = url.split('?')[0].match(/\.([a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : (item.type === 'video' ? 'mp4' : 'jpg');
    const dest = `${FileSystem.cacheDirectory}howfar_media_${Date.now()}.${ext}`;
    const dl = await FileSystem.downloadAsync(url, dest);
    return dl?.uri || dest;
  }

  async function saveMediaToDevice(item) {
    setMediaSheetMsg(null);
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission needed', 'Allow photo/video access to save to your gallery.');
        return;
      }
      const local = await localizeMediaUri(item);
      if (!local) throw new Error('Media unavailable');
      await MediaLibrary.saveToLibraryAsync(local);
      Alert.alert('Saved', 'Saved to your device gallery.');
    } catch (err) {
      Alert.alert('Save failed', err.message || 'Could not save this media.');
    }
  }

  async function shareMedia(item) {
    setMediaSheetMsg(null);
    try {
      const local = await localizeMediaUri(item);
      if (local) {
        await Share.share({ url: local, message: 'Shared from HowFar Messenger' });
      } else {
        await Share.share({ message: item.mediaUrl || '' });
      }
    } catch (_) {
      Share.share({ message: item.mediaUrl || '' }).catch(() => {});
    }
  }

  function editMedia(item) {
    setMediaSheetMsg(null);
    navigation.navigate('MediaEditor', {
      uri: item.mediaUrl,
      type: item.type,
      chatId,
      messageId: item.id,
      uploadMedia,
      sendMessage,
    });
  }

  async function saveDisappearingSetting(value) {
    setDisappearingSetting(value);
    setShowDisappearingModal(false);
    updateDoc(doc(db, 'chats', chatId), { disappearing: value }).catch(() => {});
  }

  // ── Export Chat ───────────────────────────────────────────────────────────

  async function handleExportChat() {
    setShowMoreMenu(false);
    try {
      const lines = messages.map(msg => {
        const d = msg.createdAt?.seconds ? new Date(msg.createdAt.seconds * 1000) : new Date();
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const mo = String(d.getMonth() + 1).padStart(2, '0');
        const yy = String(d.getFullYear()).slice(-2);
        const sender = msg.senderId === user?.uid ? (user?.displayName || 'Me') : (chatName || msg.senderId);
        return `[${hh}:${mm} ${dd}/${mo}/${yy}] ${sender}: ${msg.text || '[media]'}`;
      });
      const content = lines.join('\n');
      const filePath = FileSystem.documentDirectory + 'howfar_chat_export.txt';
      await FileSystem.writeAsStringAsync(filePath, content, { encoding: FileSystem.EncodingType.UTF8 });
      await Share.share({ title: 'Chat Export', url: filePath, message: content.slice(0, 500) });
    } catch (err) {
      Alert.alert('Export failed', err.message || 'Could not export chat');
    }
  }

  // ── Wallpaper ─────────────────────────────────────────────────────────────

  async function changeWallpaper() {
    setShowMoreMenu(false);
    const presets = [
      { label: 'Forest Green', value: '#001a0d' },
      { label: 'Deep Navy', value: '#060d14' },
      { label: 'Charcoal', value: '#0a0a0a' },
    ];
    const options = presets.map(c => ({
      text: c.label,
      onPress: async () => {
        setWallpaper(c.value);
        await AsyncStorage.setItem(`wallpaper_${chatId}`, c.value).catch(() => {});
      },
    }));
    options.push({
      text: 'Pick from gallery',
      onPress: async () => {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') return Alert.alert('Permission needed', 'Allow photo access');
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          quality: 0.8,
        });
        if (result.canceled) return;
        const uri = result.assets[0].uri;
        setWallpaper(uri);
        await AsyncStorage.setItem(`wallpaper_${chatId}`, uri).catch(() => {});
      },
    });
    options.push({
      text: 'Remove wallpaper',
      onPress: async () => {
        setWallpaper(null);
        await AsyncStorage.removeItem(`wallpaper_${chatId}`).catch(() => {});
      },
    });
    options.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert('Change Wallpaper', 'Choose a wallpaper', options);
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

  // ── Highlight search text ─────────────────────────────────────────────────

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

  // ── Reactions ─────────────────────────────────────────────────────────────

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

  // ── formatDuration helper ─────────────────────────────────────────────────

  function formatDuration(secs) {
    if (!secs) return '0:00';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  // ── Video note handler ────────────────────────────────────────────────────

  async function handleVideoNote() {
    const { status } = await ImagePicker.getCameraPermissionsAsync();
    if (status !== 'granted') {
      const { status: s2 } = await ImagePicker.requestCameraPermissionsAsync();
      if (s2 !== 'granted') return;
    }
    try {
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Videos,
        videoMaxDuration: 60,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      setUploadPercent(0);
      setPendingMedia({ uri: asset.uri, type: 'video', name: asset.fileName || null });
    } catch (err) {
      Alert.alert('Error', 'Could not send video note: ' + err.message);
    } finally {
      setUploading(false);
    }
  }

  // ── Translation ───────────────────────────────────────────────────────────

  async function translateMessage(msgText, targetLang) {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(msgText)}`;
    const res = await fetch(url);
    const json = await res.json();
    return json[0]?.map(t => t[0]).join('') || msgText;
  }

  async function handleTranslate() {
    const msg = contextMsg;
    setShowContextMenu(false);
    setContextMsg(null);
    if (!msg?.text) return;
    const bcp47 = LOCALE_MAP[selectedLanguage] || selectedLanguage || 'en';
    const targetLang = bcp47.split('-')[0];
    const result = await translateText(msg.text, targetLang);
    if (result !== null) {
      setTranslations(prev => ({ ...prev, [msg.id]: result }));
    } else {
      Alert.alert('Translation failed', 'Could not reach translation service.');
    }
  }

  // ── Transcription ─────────────────────────────────────────────────────────

  async function transcribeAudio(audioUrl) {
    const ASSEMBLY_KEY = '';
    if (!ASSEMBLY_KEY) return 'Transcription not configured. Add AssemblyAI key in Settings.';
    return 'Transcription not configured. Add AssemblyAI key in Settings.';
  }

  async function handleTranscribe() {
    if (!contextMsg || !contextMsg.mediaUrl) return;
    setShowContextMenu(false);
    const msgId = contextMsg.id;
    const audioUrl = contextMsg.mediaUrl;
    setContextMsg(null);
    if (transcriptions[msgId]) {
      setTranscriptions(prev => { const n = { ...prev }; delete n[msgId]; return n; });
      return;
    }
    setTranscribingId(msgId);
    try {
      const result = await transcribeAudio(audioUrl);
      setTranscriptions(prev => ({ ...prev, [msgId]: result }));
    } catch (_) {
      Alert.alert('Transcription failed', 'Could not transcribe this audio.');
    } finally {
      setTranscribingId(null);
    }
  }

  // ── View Once helpers ─────────────────────────────────────────────────────

  async function markViewOnceViewed(item) {
    if (!item.viewOnce || item.viewedAt) return;
    try {
      const msgRef = doc(db, 'chats', chatId, 'messages', item.id);
      await updateDoc(msgRef, { viewedAt: serverTimestamp() });
    } catch (_) {}
  }

  // ── renderMessage ─────────────────────────────────────────────────────────

  function renderMessage({ item }) {
    const isMine = item.senderId === user?.uid;
    const ticks = isMine ? getTicks(item) : null;

    if (item.deleted) {
      return (
        <View style={[styles.msgRow, isMine ? styles.msgRowRight : styles.msgRowLeft]}>
          <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleOther, { opacity: 0.6 }]}>
            <Text style={{ fontStyle: 'italic', color: '#4a7fa5', fontSize: 14 }}>This message was deleted</Text>
          </View>
        </View>
      );
    }

    // Call history bubble
    if (item.type === 'call') {
      const time = item.createdAt?.seconds
        ? new Date(item.createdAt.seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '';
      return (
        <TouchableOpacity activeOpacity={0.85} onLongPress={() => openContextMenu(item)} delayLongPress={300}>
          <View style={[styles.msgRow, isMine ? styles.msgRowRight : styles.msgRowLeft]}>
            <View style={styles.callBubble}>
              <View style={styles.callIconCircle}>
                <Ionicons name={item.callType === 'video' ? 'videocam' : 'call'} size={18} color="#00A86B" />
              </View>
              <View style={styles.callBubbleInfo}>
                <Text style={styles.callBubbleTitle}>{item.callType === 'video' ? 'Video call' : 'Voice call'}</Text>
                <Text style={styles.callBubbleSub}>
                  {item.answered ? formatDuration(item.duration) : 'No answer'} · {time}
                </Text>
              </View>
            </View>
          </View>
        </TouchableOpacity>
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

            {item.forwarded && (
              <Text style={styles.forwardedLabel}>Forwarded ↪</Text>
            )}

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
              item.viewOnce && item.viewedAt ? (
                <View style={styles.viewOnceUsed}>
                  <Text style={styles.viewOnceUsedText}>🔒 Viewed</Text>
                </View>
              ) : item.viewOnce && !item.viewedAt && !isMine ? (
                <TouchableOpacity
                  activeOpacity={0.9}
                  onPress={async () => {
                    try {
                      await updateDoc(doc(db, 'chats', chatId, 'messages', item.id), { viewedAt: serverTimestamp() });
                    } catch (_) {}
                    openMediaSheet(item);
                  }}
                >
                  <Image source={{ uri: item.mediaUrl }} style={styles.msgImage} resizeMode="cover" />
                  <View style={styles.viewOnceBadge}>
                    <Text style={styles.viewOnceBadgeText}>👁 View once</Text>
                  </View>
                </TouchableOpacity>
              ) : (
              <TouchableOpacity
                activeOpacity={0.9}
                onPress={() => {
                  if (item.viewOnce && !item.viewedAt && !isMine) markViewOnceViewed(item);
                  openMediaSheet(item);
                }}
                onLongPress={() => {
                  Alert.alert('Image options', '', [
                    { text: '✏️ Edit', onPress: () => navigation.navigate('MediaEditor', { uri: item.mediaUrl, type: item.type, chatId, uploadMedia, sendMessage }) },
                    { text: '💾 Save to device', onPress: () => saveMediaToDevice(item) },
                    { text: '📤 Share', onPress: () => shareMedia(item) },
                    { text: 'Cancel', style: 'cancel' },
                  ]);
                }}
                delayLongPress={350}
              >
                <Image source={{ uri: item.mediaUrl }} style={styles.msgImage} resizeMode="cover" />
              </TouchableOpacity>
              )
            )}
            {item.type === 'video' && item.mediaUrl && (
              <View>
                <Video
                  source={{ uri: item.mediaUrl }}
                  style={styles.msgVideo}
                  resizeMode="cover"
                  useNativeControls
                  shouldPlay={false}
                />
                <TouchableOpacity
                  style={styles.msgVideoMenuBtn}
                  onPress={() => openMediaSheet(item)}
                  onLongPress={() => {
                    Alert.alert('Video options', '', [
                      { text: '✏️ Edit', onPress: () => navigation.navigate('MediaEditor', { uri: item.mediaUrl, type: item.type, chatId, uploadMedia, sendMessage }) },
                      { text: '💾 Save to device', onPress: () => saveMediaToDevice(item) },
                      { text: '📤 Share', onPress: () => shareMedia(item) },
                      { text: 'Cancel', style: 'cancel' },
                    ]);
                  }}
                  delayLongPress={350}
                >
                  <Ionicons name="ellipsis-vertical" size={16} color="#E8F4F8" />
                </TouchableOpacity>
              </View>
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
            {(item.type === 'audio' || item.type === 'voice') && item.mediaUrl && (
              <View>
                <TouchableOpacity style={styles.audioRow} onPress={() => playVoiceNote(item.id, item.mediaUrl)}>
                  <Ionicons
                    name={playingId === item.id ? 'pause-circle' : 'play-circle'}
                    size={32}
                    color={isMine ? '#fff' : '#00A86B'}
                  />
                  <Text style={[styles.audioDur, isMine && { color: '#fff' }]}>
                    {item.duration
                      ? `${Math.floor(item.duration / 60)}:${String(item.duration % 60).padStart(2, '0')}`
                      : 'Voice note'}
                  </Text>
                </TouchableOpacity>
                {transcribingId === item.id && (
                  <Text style={styles.transcribingText}>Transcribing…</Text>
                )}
                {transcriptions[item.id] && (
                  <Text style={styles.transcriptionText}>{transcriptions[item.id]}</Text>
                )}
              </View>
            )}
            {item.type === 'location' && item.latitude != null && item.longitude != null && (
              <TouchableOpacity
                onPress={() => Linking.openURL(`geo:${item.latitude},${item.longitude}?q=${item.latitude},${item.longitude}`)}
              >
                <Image
                  source={{
                    uri: `https://staticmap.openstreetmap.de/staticmap.php?center=${item.latitude},${item.longitude}&zoom=15&size=250x150&markers=${item.latitude},${item.longitude},red-pushpin`,
                  }}
                  style={styles.mapImage}
                  resizeMode="cover"
                />
                <View style={styles.locationRow}>
                  <Ionicons name="location" size={16} color={isMine ? '#fff' : '#00A86B'} />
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
              renderHighlightedText(item.text, [styles.msgText, isMine && { color: '#fff' }, { fontSize }])
            ) : null}
            {translations[item.id] && (
              <View style={styles.translationBlock}>
                <Text style={styles.translationText}>{translations[item.id]}</Text>
                <TouchableOpacity onPress={() => setTranslations(prev => { const n = { ...prev }; delete n[item.id]; return n; })}>
                  <Text style={styles.translationHide}>Translated • Tap to hide</Text>
                </TouchableOpacity>
              </View>
            )}
            {translatingId === item.id && (
              <Text style={styles.translatingLabel}>Translating…</Text>
            )}
            {item.type === 'location' && !item.latitude && item.text ? (
              <Text style={[styles.msgText, isMine && { color: '#fff' }, { fontSize }]}>{item.text}</Text>
            ) : null}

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
              {item.pending && (
                <Ionicons name="time-outline" size={12} color="rgba(255,255,255,0.6)" />
              )}
              {isMine && ticks && !item.pending && (
                <Text style={[styles.ticks, { color: ticks.color }]}>{ticks.text}</Text>
              )}
            </View>
          </View>
          {renderReactions(item)}
          {/* Translation display */}
          {translatedMsgs[item.id] && (
            <View style={styles.translationBox}>
              <Text style={styles.translationText}>{translatedMsgs[item.id]}</Text>
              <TouchableOpacity onPress={() => setTranslatedMsgs(prev => { const n = {...prev}; delete n[item.id]; return n; })}>
                <Text style={styles.translationHide}>🌐 Translated • tap to hide</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </TouchableOpacity>
    );
  }

  // ── Contact status line ───────────────────────────────────────────────────

  function renderContactStatus() {
    if (contactOnline) {
      return (
        <View style={styles.onlineStatusRow}>
          <View style={styles.onlineDotSmall} />
          <Text style={styles.onlineStatusText}>online</Text>
        </View>
      );
    }
    if (contactLastSeen) {
      let lastSeenText = '';
      try {
        const date = contactLastSeen.seconds
          ? new Date(contactLastSeen.seconds * 1000)
          : new Date(contactLastSeen);
        lastSeenText = 'last seen ' + formatDistanceToNow(date, { addSuffix: true });
      } catch (_) {}
      if (lastSeenText) {
        return <Text style={styles.lastSeenText}>{lastSeenText}</Text>;
      }
    }
    return null;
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
        <View style={styles.headerAvatar}>
          <Text style={styles.headerAvatarText}>{chatName?.charAt(0).toUpperCase() || '?'}</Text>
        </View>
        <View style={styles.headerNameBlock}>
          <Text style={styles.headerName} numberOfLines={1}>{chatName || 'Chat'}</Text>
          {renderContactStatus()}
        </View>

        <TouchableOpacity
          style={{ marginLeft: 'auto', padding: 6 }}
          onPress={() => { setSearchVisible(v => !v); setSearchQuery(''); }}
        >
          <Ionicons name="search-outline" size={22} color="#E8F4F8" />
        </TouchableOpacity>

        <TouchableOpacity
          style={{ marginLeft: 8, padding: 6 }}
          onPress={() => Alert.alert(
            'Start a call',
            '',
            [
              {
                text: '📞 Voice call',
                onPress: () => navigation.navigate('Call', {
                  callId: `${user?.uid}_${contactUid}_${Date.now()}`,
                  callType: 'voice', callerId: user?.uid, calleeId: contactUid,
                  callerName: user?.displayName || 'User', isCallee: false,
                }),
              },
              {
                text: '📹 Video call',
                onPress: () => navigation.navigate('Call', {
                  callId: `${user?.uid}_${contactUid}_${Date.now()}`,
                  callType: 'video', callerId: user?.uid, calleeId: contactUid,
                  callerName: user?.displayName || 'User', isCallee: false,
                }),
              },
              { text: 'Cancel', style: 'cancel' },
            ]
          )}
        >
          <Ionicons name="call-outline" size={22} color="#E8F4F8" />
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

      {/* Blocked banner */}
      {isBlocked && (
        <View style={styles.blockedBanner}>
          <Text style={styles.blockedBannerText}>You blocked this contact</Text>
          <TouchableOpacity onPress={unblockContact} style={styles.unblockBtn}>
            <Text style={styles.unblockBtnText}>Unblock</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Pending queue banner */}
      {pendingCount > 0 && (
        <View style={styles.pendingQueueBanner}>
          <Text style={styles.pendingQueueText}>⏳ {pendingCount} message{pendingCount !== 1 ? 's' : ''} pending — will send when online</Text>
        </View>
      )}

      {(() => {
        const isImageWallpaper = wallpaper && (
          wallpaper.startsWith('file://') ||
          wallpaper.startsWith('content://') ||
          wallpaper.startsWith('http')
        );
        const flatListEl = (
          <FlatList
            ref={flatRef}
            data={displayedMessages}
            keyExtractor={i => i.id}
            renderItem={renderMessage}
            contentContainerStyle={{ padding: 12, gap: 4 }}
            onContentSizeChange={() => flatRef.current?.scrollToEnd({ animated: false })}
          />
        );
        if (isImageWallpaper) {
          return (
            <ImageBackground source={{ uri: wallpaper }} style={{ flex: 1 }} resizeMode="cover">
              {flatListEl}
            </ImageBackground>
          );
        }
        return (
          <View style={{ flex: 1, backgroundColor: wallpaper || '#060d14' }}>
            {flatListEl}
          </View>
        );
      })()}

      {isRecording && (
        <View style={styles.recBar}>
          <View style={styles.recDot} />
          <Text style={styles.recText}>🔴 {Math.floor(recSeconds / 60)}:{String(recSeconds % 60).padStart(2, '0')}</Text>
          <TouchableOpacity onPress={stopRecording} style={styles.recStop}>
            <Ionicons name="stop-circle" size={24} color="#c62828" />
          </TouchableOpacity>
        </View>
      )}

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
            <Ionicons name="close" size={20} color="#4a7fa5" />
          </TouchableOpacity>
        </View>
      )}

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

      {/* Video note shortcut and Calculator button — symmetric row */}
      <View style={styles.aboveInputRow}>
        <TouchableOpacity style={styles.videoNoteBtn} onPress={handleVideoNote}>
          <Ionicons name="videocam-outline" size={16} color="#00A86B" />
          <Text style={styles.videoNoteBtnText}>Record video note</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.calculatorBtn}
          onPress={() => {
            navigation.navigate('Spreadsheet', {
              chatId,
              onSend: (formattedText) => { setText(formattedText); },
            });
          }}
        >
          <Ionicons name="grid-outline" size={16} color="#00A86B" />
          <Text style={styles.calculatorBtnText}>🔢 Calculator</Text>
        </TouchableOpacity>
      </View>

      {/* Pending media preview — media sends only when Send is pressed */}
      {pendingMedia && (
        <View style={styles.pendingBar}>
          <View style={styles.pendingThumbWrap}>
            {pendingMedia.type === 'video' ? (
              <View style={styles.pendingVideoThumb}>
                <Ionicons name="videocam" size={26} color="#E8F4F8" />
              </View>
            ) : (
              <Image source={{ uri: pendingMedia.uri }} style={styles.pendingThumb} resizeMode="cover" />
            )}
            {sendingMedia && (
              <View style={styles.pendingOverlay}>
                <Text style={styles.pendingOverlayText}>{uploadPercent}%</Text>
              </View>
            )}
          </View>
          <View style={styles.pendingInfo}>
            <Text style={styles.pendingTitle}>
              {pendingMedia.type === 'video' ? 'Video ready to send' : 'Photo ready to send'}
            </Text>
            <Text style={styles.pendingSub}>
              {sendingMedia ? `Uploading… ${uploadPercent}%` : 'Press the green send button to send'}
            </Text>
            {sendingMedia && (
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${Math.max(4, uploadPercent)}%` }]} />
              </View>
            )}
          </View>
          <TouchableOpacity style={styles.pendingCancel} onPress={cancelPendingMedia}>
            <Ionicons name="close" size={20} color="#E8F4F8" />
          </TouchableOpacity>
        </View>
      )}

      {/* In-chat calculator panel — toggled by the emoji button */}
      {showCalculator && (
        <View style={styles.calcPanel}>
          <View style={styles.calcDisplayWrap}>
            <Text style={styles.calcDisplay} numberOfLines={1} adjustsFontSizeToFit>
              {calc.display}
            </Text>
          </View>
          {[
            ['7', '8', '9', '÷'],
            ['4', '5', '6', '×'],
            ['1', '2', '3', '-'],
            ['C', '0', '=', '+'],
          ].map((row, rowIndex) => (
            <View key={`calcRow${rowIndex}`} style={styles.calcRow}>
              {row.map(key => {
                const isOp = key === '÷' || key === '×' || key === '-' || key === '+' || key === '=';
                return (
                  <TouchableOpacity
                    key={key}
                    style={[styles.calcKey, isOp && styles.calcKeyOp]}
                    onPress={() => calcPress(key)}
                  >
                    <Text style={[styles.calcKeyText, isOp && styles.calcKeyOpText]}>{key}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
          <View style={styles.calcRow}>
            <TouchableOpacity style={[styles.calcKey, styles.calcKeyOp]} onPress={() => calcPress('⌫')}>
              <Ionicons name="backspace-outline" size={20} color="#00A86B" />
            </TouchableOpacity>
            <TouchableOpacity style={[styles.calcKey, styles.calcKeyOp]} onPress={() => calcPress('.')}>
              <Text style={[styles.calcKeyText, styles.calcKeyOpText]}>.</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.calcSendBtn} onPress={calcInsertToChat}>
              <Text style={styles.calcSendText}>→ Chat</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <View style={[styles.inputRow, isBlocked && { opacity: 0.4 }]}>
        {/* Calculator toggle (was emoji picker) */}
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={() => {
            if (isBlocked) return;
            if (!showCalculator) Keyboard.dismiss();
            setShowCalculator(v => !v);
          }}
        >
          <Ionicons name={showCalculator ? 'calculator-outline' : 'happy-outline'} size={24} color="#4a7fa5" />
        </TouchableOpacity>
        {/* Text input */}
        <TransliteratingInput
          style={styles.textInput}
          placeholder={isBlocked ? 'Unblock to send messages' : 'Message'}
          placeholderTextColor="#4a7fa5"
          value={text}
          onChangeText={isBlocked ? undefined : setText}
          multiline
          editable={!isBlocked}
          lang={locale}
          autoCorrect={true}
          keyboardType="default"
        />
        {/* Attachment */}
        <TouchableOpacity style={styles.iconBtn} onPress={() => { if (!isBlocked) setShowAttachPicker(true); }}>
          <Ionicons name="attach" size={24} color="#4a7fa5" />
        </TouchableOpacity>
        {/* Camera */}
        <TouchableOpacity style={styles.iconBtn} onPress={() => { if (!isBlocked) handleCamera(); }}>
          <Ionicons name="camera-outline" size={24} color="#4a7fa5" />
        </TouchableOpacity>
        {/* View once toggle — shown only when pendingMedia is active */}
        {pendingMedia && (
          <TouchableOpacity
            style={[styles.iconBtn, viewOnceEnabled && { backgroundColor: 'rgba(0,168,107,0.2)', borderRadius: 20 }]}
            onPress={() => setViewOnceEnabled(v => !v)}
          >
            <Ionicons name={viewOnceEnabled ? 'eye' : 'eye-outline'} size={22} color={viewOnceEnabled ? '#00A86B' : '#4a7fa5'} />
          </TouchableOpacity>
        )}
        {/* Send / mic */}
        {(text.trim() || pendingMedia) ? (
          <TouchableOpacity style={styles.sendBtn} onPress={handleSend} disabled={isBlocked || sendingMedia}>
            {sendingMedia
              ? <ActivityIndicator size="small" color="#fff" />
              : <Ionicons name="send" size={20} color="#fff" />}
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.sendBtn, isRecording && { backgroundColor: '#c62828' }]}
            onPressIn={isBlocked ? undefined : startRecording}
            onPressOut={isBlocked ? undefined : stopRecording}
            disabled={isBlocked}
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
            {(contextMsg?.type === 'text' || !contextMsg?.type) && contextMsg?.text && (
              <TouchableOpacity style={styles.contextItem} onPress={handleTranslate}>
                <Ionicons name="language-outline" size={20} color="#E8F4F8" />
                <Text style={styles.contextItemText}>
                  {translations[contextMsg?.id] ? 'Hide translation' : 'Translate'}
                </Text>
              </TouchableOpacity>
            )}
            {(contextMsg?.type === 'voice' || contextMsg?.type === 'audio') && contextMsg?.mediaUrl && (
              <TouchableOpacity style={styles.contextItem} onPress={handleTranscribe}>
                <Ionicons name="text-outline" size={20} color="#E8F4F8" />
                <Text style={styles.contextItemText}>
                  {transcriptions[contextMsg?.id] ? 'Hide transcription' : '🔤 Transcribe'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Media Action Sheet (tap image/video) ─────────────────────────── */}
      <Modal
        visible={!!mediaSheetMsg}
        transparent
        animationType="fade"
        onRequestClose={() => setMediaSheetMsg(null)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setMediaSheetMsg(null)}
        >
          {mediaSheetMsg && (
            <View style={styles.contextMenuBox}>
              <View style={styles.mediaSheetThumbWrap}>
                {mediaSheetMsg.type === 'video' ? (
                  <View style={styles.pendingVideoThumb}>
                    <Ionicons name="videocam" size={26} color="#E8F4F8" />
                  </View>
                ) : (
                  <Image
                    source={{ uri: mediaSheetMsg.mediaUrl || mediaSheetMsg.gifUrl }}
                    style={styles.mediaSheetThumb}
                    resizeMode="cover"
                  />
                )}
              </View>
              <TouchableOpacity style={styles.contextItem} onPress={() => editMedia(mediaSheetMsg)}>
                <Ionicons name="create-outline" size={20} color="#E8F4F8" />
                <Text style={styles.contextItemText}>✏️  Edit</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.contextItem} onPress={() => saveMediaToDevice(mediaSheetMsg)}>
                <Ionicons name="download-outline" size={20} color="#E8F4F8" />
                <Text style={styles.contextItemText}>💾  Save to device</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.contextItem} onPress={() => shareMedia(mediaSheetMsg)}>
                <Ionicons name="share-social-outline" size={20} color="#E8F4F8" />
                <Text style={styles.contextItemText}>📤  Share</Text>
              </TouchableOpacity>
              {mediaSheetMsg.senderId === user?.uid && (
                <TouchableOpacity style={styles.contextItem} onPress={() => deleteMessage(mediaSheetMsg)}>
                  <Ionicons name="trash-outline" size={20} color="#ff4444" />
                  <Text style={[styles.contextItemText, { color: '#ff4444' }]}>🗑️  Delete</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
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
            <TouchableOpacity
              style={styles.contextItem}
              onPress={changeWallpaper}
            >
              <Ionicons name="color-palette-outline" size={20} color="#E8F4F8" />
              <Text style={styles.contextItemText}>Change wallpaper</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.contextItem}
              onPress={handleExportChat}
            >
              <Ionicons name="share-outline" size={20} color="#E8F4F8" />
              <Text style={styles.contextItemText}>Export chat</Text>
            </TouchableOpacity>
            {contactUid && (
              <TouchableOpacity
                style={styles.contextItem}
                onPress={() => {
                  setShowMoreMenu(false);
                  if (isBlocked) {
                    unblockContact();
                  } else {
                    Alert.alert(
                      'Block Contact',
                      `Block ${chatName || 'this contact'}? They won't be able to send you messages.`,
                      [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Block', style: 'destructive', onPress: blockContact },
                      ]
                    );
                  }
                }}
              >
                <Ionicons name={isBlocked ? 'shield-checkmark-outline' : 'ban-outline'} size={20} color={isBlocked ? '#00A86B' : '#ff4444'} />
                <Text style={[styles.contextItemText, { color: isBlocked ? '#00A86B' : '#ff4444' }]}>
                  {isBlocked ? 'Unblock contact' : 'Block contact'}
                </Text>
              </TouchableOpacity>
            )}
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
            <TouchableOpacity
              style={styles.attachOption}
              onPress={() => { setShowAttachPicker(false); setShowGifModal(true); }}
            >
              <View style={styles.attachIcon}><Text style={{ fontSize: 20, color: '#00A86B', fontWeight: 'bold' }}>GIF</Text></View>
              <Text style={styles.attachLabel}>GIF</Text>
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
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 12,
    paddingHorizontal: 12,
    gap: 8,
    backgroundColor: '#0d1b2a',
  },
  headerAvatar: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: '#00A86B',
    justifyContent: 'center', alignItems: 'center',
  },
  headerAvatarText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  headerNameBlock: { flex: 1, justifyContent: 'center' },
  headerName: { color: '#E8F4F8', fontSize: 16, fontWeight: '600' },
  onlineStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  onlineDotSmall: {
    width: 7, height: 7, borderRadius: 3.5,
    backgroundColor: '#00A86B',
  },
  onlineStatusText: { fontSize: 11, color: '#00A86B' },
  lastSeenText: { fontSize: 11, color: '#4a7fa5', marginTop: 2 },

  searchBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#0d1b2a', paddingHorizontal: 12, paddingVertical: 8,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  searchInput: { flex: 1, color: '#E8F4F8', fontSize: 15 },

  blockedBanner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#1a0a0a', paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,68,68,0.3)',
  },
  blockedBannerText: { color: '#ff4444', fontSize: 13, fontWeight: '600' },
  unblockBtn: {
    backgroundColor: '#00A86B', borderRadius: 8,
    paddingHorizontal: 12, paddingVertical: 6,
  },
  unblockBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },

  msgRow: { marginBottom: 2 },
  msgRowRight: { alignItems: 'flex-end' },
  msgRowLeft: { alignItems: 'flex-start' },
  bubble: { maxWidth: '80%', borderRadius: 12, padding: 10, paddingBottom: 6 },
  bubbleMine: { backgroundColor: '#00A86B', borderBottomRightRadius: 2 },
  bubbleOther: {
    backgroundColor: '#0f2033', borderBottomLeftRadius: 2,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.15)',
  },
  msgText: { fontSize: 15, color: '#a8c8e8', lineHeight: 20 },
  msgTime: { fontSize: 10, color: '#4a7fa5', marginTop: 3 },
  msgMetaRow: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    alignSelf: 'flex-end', marginTop: 3,
  },
  ticks: { fontSize: 12, fontWeight: '700', letterSpacing: -1 },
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
  mapImage: { width: 200, height: 120, borderRadius: 8, marginBottom: 4 },
  audioRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  audioDur: { fontSize: 14, color: '#4a7fa5' },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  locationText: { fontSize: 12, color: '#4a7fa5', flex: 1 },
  locationHint: { fontSize: 11, color: '#4a7fa5', marginTop: 2 },

  linkPreviewCard: {
    marginTop: 8, borderRadius: 8, backgroundColor: '#0d1b2a',
    overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  msgVideo: {
    width: 220,
    height: 220,
    borderRadius: 12,
    backgroundColor: '#000',
  },
  linkPreviewImage: { width: '100%', height: 100 },
  linkPreviewTitle: { fontSize: 13, fontWeight: 'bold', color: '#E8F4F8', padding: 8, paddingBottom: 2 },
  linkPreviewDesc: { fontSize: 11, color: '#4a7fa5', paddingHorizontal: 8, paddingBottom: 4 },
  linkPreviewDomain: { fontSize: 11, color: '#00A86B', paddingHorizontal: 8, paddingBottom: 8 },
  linkUrl: { fontSize: 13, color: '#00A86B', marginTop: 4, textDecorationLine: 'underline' },
  translationBox: { marginTop: 4, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: 'rgba(74,127,165,0.1)', borderRadius: 8, borderLeftWidth: 2, borderLeftColor: '#4a7fa5' },
  translationText: { fontSize: 13, color: '#E8F4F8', fontStyle: 'italic', marginBottom: 3 },
  translationHide: { fontSize: 10, color: '#4a7fa5' },

  recBar: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#0f2033',
    paddingHorizontal: 16, paddingVertical: 10, gap: 10,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
  },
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

  inputRow: {
    flexDirection: 'row', alignItems: 'flex-end', backgroundColor: '#0d1b2a',
    paddingHorizontal: 8, paddingVertical: 8,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)', gap: 6,
  },
  iconBtn: { padding: 8 },
  textInput: {
    flex: 1, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: 10, fontSize: 15,
    maxHeight: 100, color: '#E8F4F8',
  },
  sendBtn: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: '#00A86B',
    justifyContent: 'center', alignItems: 'center',
  },

  // Pending media preview bar
  pendingBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#0d1b2a', paddingHorizontal: 12, paddingVertical: 10, gap: 10,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
  },
  pendingThumbWrap: { position: 'relative' },
  pendingThumb: { width: 64, height: 64, borderRadius: 8 },
  pendingVideoThumb: {
    width: 64, height: 64, borderRadius: 8, backgroundColor: '#0f2033',
    justifyContent: 'center', alignItems: 'center',
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
  },
  pendingOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    borderRadius: 8, backgroundColor: 'rgba(6,13,20,0.7)',
    justifyContent: 'center', alignItems: 'center',
  },
  pendingOverlayText: { color: '#00A86B', fontSize: 13, fontWeight: 'bold' },
  pendingInfo: { flex: 1 },
  pendingTitle: { color: '#E8F4F8', fontSize: 13, fontWeight: '600', marginBottom: 2 },
  pendingSub: { color: '#4a7fa5', fontSize: 11 },
  progressTrack: {
    height: 4, borderRadius: 2, marginTop: 8,
    backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden',
  },
  progressFill: { height: 4, backgroundColor: '#00A86B' },
  pendingCancel: {
    width: 32, height: 32, borderRadius: 16,
    backgroundColor: '#0f2033', justifyContent: 'center', alignItems: 'center',
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
  },

  // Calculator panel (Midnight Blue theme)
  calcPanel: {
    backgroundColor: '#0d1b2a',
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
    padding: 12, paddingBottom: 8,
  },
  calcDisplayWrap: {
    backgroundColor: '#0f2033', borderRadius: 10,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
    paddingHorizontal: 14, paddingVertical: 10, marginBottom: 10,
  },
  calcDisplay: { color: '#E8F4F8', fontSize: 28, fontWeight: '600', textAlign: 'right' },
  calcRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  calcKey: {
    flex: 1, height: 44, borderRadius: 10,
    backgroundColor: '#0f2033', justifyContent: 'center', alignItems: 'center',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)',
  },
  calcKeyOp: { backgroundColor: '#0d1b2a', borderColor: 'rgba(0,168,107,0.4)' },
  calcKeyText: { color: '#E8F4F8', fontSize: 18, fontWeight: '600' },
  calcKeyOpText: { color: '#00A86B' },
  calcSendBtn: {
    flex: 2, height: 44, borderRadius: 10, backgroundColor: '#00A86B',
    justifyContent: 'center', alignItems: 'center',
  },
  calcSendText: { color: '#fff', fontSize: 15, fontWeight: 'bold' },

  // Media action sheet
  mediaSheetThumbWrap: { alignSelf: 'stretch', alignItems: 'center', marginBottom: 12 },
  mediaSheetThumb: { width: 160, height: 120, borderRadius: 10 },
  msgVideoMenuBtn: {
    position: 'absolute', top: 6, right: 6,
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: 'rgba(6,13,20,0.75)',
    justifyContent: 'center', alignItems: 'center',
  },

  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center', alignItems: 'center',
  },
  contextMenuBox: {
    backgroundColor: '#0d1b2a', borderRadius: 16,
    padding: 16, width: 300, elevation: 8,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)',
  },
  reactionPickerRow: { flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 8 },
  reactionPickerBtn: { padding: 4 },
  contextDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.08)', marginVertical: 8 },
  contextItem: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 12, paddingHorizontal: 4,
  },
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

  gifModalOverlay: {
    flex: 1, backgroundColor: '#060d14',
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
  },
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

  // Call bubble
  callBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f2033',
    borderWidth: 1,
    borderColor: 'rgba(0,168,107,0.2)',
    borderRadius: 12,
    padding: 12,
    gap: 12,
    maxWidth: 240,
  },
  callIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,168,107,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  callBubbleInfo: { flex: 1 },
  callBubbleTitle: { fontSize: 14, fontWeight: '600', color: '#E8F4F8' },
  callBubbleSub: { fontSize: 12, color: '#4a7fa5', marginTop: 2 },

  // Video note button (and calculator button row)
  aboveInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0d1b2a',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
  },
  videoNoteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  videoNoteBtnText: { fontSize: 13, color: '#00A86B' },
  calculatorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  calculatorBtnText: { fontSize: 13, color: '#00A86B' },
});
