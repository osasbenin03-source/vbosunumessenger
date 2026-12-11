import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity,
  StyleSheet, StatusBar, KeyboardAvoidingView, Platform,
  Alert, Linking, Image, Modal, ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Audio } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { getDoc, doc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { listenMessages, sendMessage, markAsRead, getParticipantNames } from '../services/messagingService';
import { uploadMedia } from '../services/mediaService';
import { useAuth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import TransliteratingInput from '../i18n/TransliteratingInput';

export default function GroupChatScreen({ navigation, route }) {
  const { chatId, chatName } = route.params || {};
  const { user } = useAuth();
  const { locale } = useLanguage();
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [recording, setRecording] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [memberNames, setMemberNames] = useState({});
  const [participants, setParticipants] = useState([]);
  const flatRef = useRef(null);
  const timerRef = useRef(null);

  // Load participant names for sender labels
  useEffect(() => {
    if (!chatId) return;
    getDoc(doc(db, 'chats', chatId)).then(snap => {
      if (!snap.exists()) return;
      const p = snap.data().participants || [];
      setParticipants(p);
      getParticipantNames(p).then(names => setMemberNames(names));
    }).catch(() => {});
  }, [chatId]);

  useEffect(() => {
    if (!chatId) return;
    const unsub = listenMessages(chatId, msgs => {
      setMessages(msgs);
      markAsRead(chatId, user?.uid).catch(() => {});
    });
    return unsub;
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

  function renderMessage({ item }) {
    const isMine = item.senderId === user?.uid;
    const senderDisplayName = memberNames[item.senderId] || item.senderName || item.senderId;
    return (
      <View style={[styles.msgRow, isMine ? styles.msgRowRight : styles.msgRowLeft]}>
        {!isMine && (
          <Text style={styles.senderName}>{senderDisplayName}</Text>
        )}
        <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleOther]}>
          {item.type === 'image' && item.mediaUrl && (
            <Image source={{ uri: item.mediaUrl }} style={styles.msgImage} resizeMode="cover" />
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
              <View style={styles.locationRow}>
                <Ionicons name="location" size={20} color={isMine ? '#fff' : '#008751'} />
                <Text style={[styles.locationText, isMine && { color: '#fff' }]}>{item.address || `${item.latitude?.toFixed(4)}, ${item.longitude?.toFixed(4)}`}</Text>
              </View>
              <Text style={[styles.locationHint, isMine && { color: 'rgba(255,255,255,0.7)' }]}>Tap to view on map</Text>
            </TouchableOpacity>
          )}
          {(item.type === 'text' || (!item.type)) && item.text ? (
            <Text style={[styles.msgText, isMine && { color: '#fff' }]}>{item.text}</Text>
          ) : null}
          <Text style={[styles.msgTime, isMine && { color: 'rgba(255,255,255,0.7)' }]}>
            {item.createdAt?.seconds ? new Date(item.createdAt.seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
          </Text>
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
        <View style={[styles.headerAvatar, { backgroundColor: 'rgba(0,56,32,0.2)' }]}>
          <Ionicons name="people" size={18} color="#003d20" />
        </View>
        <Text style={styles.headerName} numberOfLines={1}>{chatName || 'Group'}</Text>
        <TouchableOpacity
          style={{ marginLeft: 'auto', padding: 4 }}
          onPress={() => Alert.alert('Group Calls', 'Group calls coming soon')}
        >
          <Ionicons name="call-outline" size={22} color="#003d20" />
        </TouchableOpacity>
        <TouchableOpacity
          style={{ marginLeft: 12, padding: 4 }}
          onPress={() => setShowInfo(true)}
        >
          <Ionicons name="information-circle-outline" size={24} color="#003d20" />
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

      {/* Group Info Modal */}
      <Modal visible={showInfo} animationType="slide" transparent>
        <View style={styles.infoOverlay}>
          <View style={styles.infoBox}>
            <View style={styles.infoHeader}>
              <Text style={styles.infoTitle}>{chatName || 'Group'}</Text>
              <TouchableOpacity onPress={() => setShowInfo(false)}>
                <Ionicons name="close" size={24} color="#8E8E8E" />
              </TouchableOpacity>
            </View>
            <Text style={styles.infoSubtitle}>{participants.length} member{participants.length !== 1 ? 's' : ''}</Text>
            <ScrollView style={{ maxHeight: 320 }}>
              {participants.map(uid => (
                <View key={uid} style={styles.memberRow}>
                  <View style={styles.memberAvatar}>
                    <Text style={styles.memberAvatarText}>
                      {(memberNames[uid] || uid).charAt(0).toUpperCase()}
                    </Text>
                  </View>
                  <Text style={styles.memberName}>
                    {memberNames[uid] || uid}
                    {uid === user?.uid ? ' (You)' : ''}
                  </Text>
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0D0D1A' },
  header: { flexDirection: 'row', alignItems: 'center', paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 12, paddingHorizontal: 12, gap: 10 },
  headerAvatar: { width: 36, height: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  headerName: { color: '#003d20', fontSize: 16, fontWeight: '600', flex: 1 },
  senderName: { fontSize: 11, color: '#00A86B', marginBottom: 2, marginLeft: 4 },
  msgRow: { marginBottom: 2 },
  msgRowRight: { alignItems: 'flex-end' },
  msgRowLeft: { alignItems: 'flex-start' },
  bubble: { maxWidth: '80%', borderRadius: 12, padding: 10, paddingBottom: 6 },
  bubbleMine: { backgroundColor: '#00A86B', borderBottomRightRadius: 2 },
  bubbleOther: { backgroundColor: '#1E2A3A', borderBottomLeftRadius: 2, elevation: 4, borderWidth: 1, borderColor: 'rgba(0,168,107,0.2)', shadowColor: '#00A86B', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  msgText: { fontSize: 15, color: '#E8E8F0', lineHeight: 20 },
  msgTime: { fontSize: 10, color: '#8888A0', marginTop: 3, alignSelf: 'flex-end' },
  msgImage: { width: 200, height: 150, borderRadius: 8, marginBottom: 4 },
  audioRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  audioDur: { fontSize: 14, color: '#8888A0' },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  locationText: { fontSize: 13, color: '#8888A0', flex: 1 },
  locationHint: { fontSize: 11, color: '#8888A0', marginTop: 2 },
  recBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1A1A2E', paddingHorizontal: 16, paddingVertical: 10, gap: 10, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)' },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#ff4444' },
  recText: { flex: 1, fontSize: 14, fontWeight: '600', color: '#E8E8F0' },
  recStop: { padding: 4 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', backgroundColor: '#0D0D1A', paddingHorizontal: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)', gap: 6 },
  iconBtn: { padding: 8 },
  textInput: { flex: 1, backgroundColor: '#16213E', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, maxHeight: 100, color: '#E8E8F0' },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  infoOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  infoBox: { backgroundColor: '#1A1A2E', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  infoHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  infoTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8E8F0' },
  infoSubtitle: { fontSize: 13, color: '#8888A0', marginBottom: 16 },
  memberRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12 },
  memberAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  memberAvatarText: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  memberName: { fontSize: 15, color: '#E8E8F0' },
});
