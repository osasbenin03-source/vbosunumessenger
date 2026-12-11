import React, { useState, useEffect } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, StatusBar, Alert, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import { collection, addDoc, query, where, orderBy, onSnapshot, serverTimestamp, Timestamp } from 'firebase/firestore';
import { db } from '../config/firebase';
import { uploadMedia } from '../services/mediaService';
import { useAuth } from '../hooks/useAuth';
import TransliteratingInput from '../i18n/TransliteratingInput';

export default function StatusScreen({ navigation }) {
  const { user } = useAuth();
  const [statuses, setStatuses] = useState([]);
  const [myStatuses, setMyStatuses] = useState([]);
  const [composing, setComposing] = useState(false);
  const [statusText, setStatusText] = useState('');

  useEffect(() => {
    if (!user?.uid) return;
    const expiry = Timestamp.fromDate(new Date(Date.now() - 24 * 60 * 60 * 1000));
    const q = query(collection(db, 'statuses'), where('expiresAt', '>', expiry), orderBy('expiresAt', 'desc'));
    return onSnapshot(q, snap => {
      const all = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setMyStatuses(all.filter(s => s.uid === user.uid));
      setStatuses(all.filter(s => s.uid !== user.uid));
    });
  }, [user?.uid]);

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
      Alert.alert('Error', 'Could not post status');
    }
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" backgroundColor="#008751" />
      <LinearGradient colors={['#008751', '#e8f5e9', '#008751']} style={styles.header}>
        <Text style={styles.headerTitle}>Status</Text>
        <View style={styles.headerActions}>
          <TouchableOpacity onPress={() => setComposing(true)}>
            <Ionicons name="pencil-outline" size={22} color="#003d20" />
          </TouchableOpacity>
          <TouchableOpacity onPress={postImageStatus} style={{ marginLeft: 16 }}>
            <Ionicons name="camera-outline" size={22} color="#003d20" />
          </TouchableOpacity>
        </View>
      </LinearGradient>

      {composing && (
        <View style={styles.composer}>
          <TransliteratingInput
            style={styles.composerInput}
            placeholder="What's happening?"
            placeholderTextColor="#8888A0"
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

      <FlatList
        data={[
          { id: 'my', title: 'My Status', data: myStatuses },
          { id: 'recent', title: 'Recent Updates', data: statuses },
        ]}
        keyExtractor={i => i.id}
        renderItem={({ item: section }) => (
          <View>
            <Text style={styles.sectionTitle}>{section.title}</Text>
            {section.data.length === 0 ? (
              <Text style={styles.emptySection}>{section.id === 'my' ? 'Tap pencil to add a status' : 'No recent updates'}</Text>
            ) : (
              section.data.map(s => (
                <View key={s.id} style={styles.statusItem}>
                  <View style={styles.statusAvatar}>
                    <Text style={styles.statusAvatarText}>{(s.displayName || '?').charAt(0).toUpperCase()}</Text>
                  </View>
                  <View style={styles.statusInfo}>
                    <Text style={styles.statusName}>{s.displayName}</Text>
                    {s.type === 'text' && <Text style={styles.statusText} numberOfLines={2}>{s.text}</Text>}
                    {s.type === 'image' && <Text style={styles.statusText}>📷 Photo</Text>}
                  </View>
                </View>
              ))
            )}
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0D0D1A' },
  header: { paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 14, paddingHorizontal: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  headerTitle: { color: '#003d20', fontSize: 20, fontWeight: 'bold' },
  headerActions: { flexDirection: 'row' },
  composer: { backgroundColor: '#1A1A2E', padding: 16, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)' },
  composerInput: { fontSize: 16, minHeight: 60, color: '#E8E8F0' },
  composerActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 16, marginTop: 8 },
  cancelBtn: { color: '#8888A0', fontSize: 15 },
  postBtn: { backgroundColor: '#00A86B', paddingHorizontal: 20, paddingVertical: 8, borderRadius: 20 },
  postBtnText: { color: '#fff', fontWeight: '600' },
  sectionTitle: { fontSize: 12, fontWeight: '700', color: '#00A86B', paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#1A1A2E', letterSpacing: 0.5 },
  emptySection: { fontSize: 13, color: '#8888A0', padding: 16 },
  statusItem: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)', backgroundColor: '#0D0D1A' },
  statusAvatar: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: '#00A86B' },
  statusAvatarText: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  statusInfo: { flex: 1 },
  statusName: { fontSize: 15, fontWeight: '600', color: '#E8E8F0' },
  statusText: { fontSize: 13, color: '#8888A0', marginTop: 2 },
});
