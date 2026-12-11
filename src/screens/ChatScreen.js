import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity,
  StyleSheet, StatusBar, KeyboardAvoidingView, Platform,
  Alert, Linking, Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Location from 'expo-location';
import { listenMessages, sendMessage, markAsRead } from '../services/messagingService';
import { uploadMedia } from '../services/mediaService';
import { useAuth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import TransliteratingInput from '../i18n/TransliteratingInput';

const GOOGLE_MAPS_API_KEY = 'AIzaSyASfdIsY19ZYkwpNWxHA1n-ohhqLnIg3yE';

export default function ChatScreen({ navigation, route }) {
  const { chatId, chatName, contactUid, hasUnread } = route.params || {};
  const { user } = useAuth();
  const { locale } = useLanguage();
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

  useEffect(() => {
    if (!chatId) return;
    // Pass currentUid so listenMessages can mark messages delivered
    const unsub = listenMessages(chatId, msgs => {
      setMessages(msgs);
      markAsRead(chatId, user?.uid).catch(() => {});
      // Scroll to first unread on initial load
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

  async function handleSend() {
    if (!text.trim() || !user?.uid) return;
    const t = text.trim();
    setText('');
    try {
      await sendMessage(chatId, { senderId: user.uid, text: t, type: 'text' });
    } catch (err) {
      Alert.alert('Error', 'Message failed to send');
      setText(t);
    }
  }

  async function playVoiceNote(msgId, url) {
    // If already playing this one, stop it
    if (playingId === msgId) {
      try { await soundRef.current?.stopAsync(); await soundRef.current?.unloadAsync(); } catch (_) {}
      soundRef.current = null;
      setPlayingId(null);
      return;
    }
    // Stop any currently playing sound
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
        // Verify the recorded file exists
        const info = await FileSystem.getInfoAsync(uri);
        if (!info.exists) throw new Error('Recording file not found');
        setUploading(true);
        // Upload with explicit audio type (content-type: audio/m4a)
        const url = await uploadMedia(uri, 'audio', chatId);
        await sendMessage(chatId, { senderId: user.uid, text: '', type: 'voice', mediaUrl: url, duration });
      }
    } catch (err) {
      Alert.alert('Error', 'Voice note failed: ' + err.message);
    } finally {
      setUploading(false);
    }
  }

  // Tick display: single grey ✓ = sent, double grey ✓✓ = delivered, double blue ✓✓ = read
  function getTicks(msg) {
    const myUid = user?.uid;
    const readBy = msg.readBy || [];
    const deliveredTo = msg.deliveredTo || [];
    // Check if anyone other than the sender has read it
    const otherRead = readBy.some(u => u !== myUid);
    // Check if anyone other than the sender has received it
    const otherDelivered = deliveredTo.some(u => u !== myUid);
    if (otherRead) {
      // Double blue ticks
      return { text: '\u2713\u2713', color: '#4fc3f7' };
    }
    if (otherDelivered) {
      // Double grey ticks
      return { text: '\u2713\u2713', color: 'rgba(255,255,255,0.85)' };
    }
    // Single grey tick (sent)
    return { text: '\u2713', color: 'rgba(255,255,255,0.6)' };
  }

  function renderMessage({ item }) {
    const isMine = item.senderId === user?.uid;
    const ticks = isMine ? getTicks(item) : null;

    return (
      <View style={[styles.msgRow, isMine ? styles.msgRowRight : styles.msgRowLeft]}>
        <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleOther]}>
          {item.type === 'image' && item.mediaUrl && (
            <Image source={{ uri: item.mediaUrl }} style={styles.msgImage} resizeMode="cover" />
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
            <Text style={[styles.msgText, isMine && { color: '#fff' }]}>{item.text}</Text>
          ) : null}
          {/* Show address text for location messages as well */}
          {item.type === 'location' && !item.latitude && item.text ? (
            <Text style={[styles.msgText, isMine && { color: '#fff' }]}>{item.text}</Text>
          ) : null}
          <View style={styles.msgMetaRow}>
            <Text style={[styles.msgTime, isMine && { color: 'rgba(255,255,255,0.7)' }]}>
              {item.createdAt?.seconds
                ? new Date(item.createdAt.seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : ''}
            </Text>
            {isMine && ticks && (
              <Text style={[styles.ticks, { color: ticks.color }]}>{ticks.text}</Text>
            )}
          </View>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar barStyle="dark-content" backgroundColor="#008751" />
      <LinearGradient colors={['#008751', '#e8f5e9', '#008751']} style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={24} color="#003d20" />
        </TouchableOpacity>
        <View style={styles.headerAvatar}>
          <Text style={styles.headerAvatarText}>{chatName?.charAt(0).toUpperCase() || '?'}</Text>
        </View>
        <Text style={styles.headerName} numberOfLines={1}>{chatName || 'Chat'}</Text>
        <TouchableOpacity
          style={{ marginLeft: 'auto' }}
          onPress={() => navigation.navigate('Call', {
            callId: `${user?.uid}_${contactUid}_${Date.now()}`,
            callType: 'voice', callerId: user?.uid, calleeId: contactUid,
            callerName: user?.displayName || 'User', isCallee: false,
          })}
        >
          <Ionicons name="call-outline" size={22} color="#003d20" />
        </TouchableOpacity>
        <TouchableOpacity
          style={{ marginLeft: 16 }}
          onPress={() => navigation.navigate('Call', {
            callId: `${user?.uid}_${contactUid}_${Date.now()}`,
            callType: 'video', callerId: user?.uid, calleeId: contactUid,
            callerName: user?.displayName || 'User', isCallee: false,
          })}
        >
          <Ionicons name="videocam-outline" size={22} color="#003d20" />
        </TouchableOpacity>
      </LinearGradient>

      <FlatList
        ref={flatRef}
        data={messages}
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

      <View style={styles.inputRow}>
        <TouchableOpacity style={styles.iconBtn} onPress={handleImage}>
          <Ionicons name="attach" size={24} color="#666" />
        </TouchableOpacity>
        <TouchableOpacity style={styles.iconBtn} onPress={handleLocation}>
          <Ionicons name="location-outline" size={24} color="#666" />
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
    gap: 10,
  },
  headerAvatar: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: 'rgba(0,56,32,0.2)',
    justifyContent: 'center', alignItems: 'center',
  },
  headerAvatarText: { color: '#003d20', fontWeight: 'bold', fontSize: 16 },
  headerName: { color: '#003d20', fontSize: 16, fontWeight: '600', flex: 1 },
  msgRow: { marginBottom: 2 },
  msgRowRight: { alignItems: 'flex-end' },
  msgRowLeft: { alignItems: 'flex-start' },
  bubble: { maxWidth: '80%', borderRadius: 12, padding: 10, paddingBottom: 6 },
  bubbleMine: { backgroundColor: '#00A86B', borderBottomRightRadius: 2 },
  bubbleOther: { backgroundColor: '#1E2A3A', borderBottomLeftRadius: 2, elevation: 4, borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)', shadowColor: '#00A86B', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  msgText: { fontSize: 15, color: '#E8E8F0', lineHeight: 20 },
  msgTime: { fontSize: 10, color: '#8888A0', marginTop: 3 },
  msgMetaRow: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    alignSelf: 'flex-end', marginTop: 3,
  },
  ticks: { fontSize: 12, fontWeight: '700', letterSpacing: -1 },
  msgImage: { width: 200, height: 150, borderRadius: 8, marginBottom: 4 },
  mapImage: { width: 200, height: 120, borderRadius: 8, marginBottom: 4 },
  audioRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  audioDur: { fontSize: 14, color: '#8888A0' },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  locationText: { fontSize: 12, color: '#8888A0', flex: 1 },
  locationHint: { fontSize: 11, color: '#8888A0', marginTop: 2 },
  recBar: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#1A1A2E',
    paddingHorizontal: 16, paddingVertical: 10, gap: 10,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
  },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#ff4444' },
  recText: { flex: 1, fontSize: 14, fontWeight: '600', color: '#E8E8F0' },
  recStop: { padding: 4 },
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
});
