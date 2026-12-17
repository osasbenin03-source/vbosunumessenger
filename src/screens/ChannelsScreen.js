import React, { useState, useEffect } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  TextInput, Alert, ActivityIndicator, StatusBar, Modal, ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  collection, doc, getDocs, addDoc, getDoc, setDoc,
  onSnapshot, query, orderBy, serverTimestamp, increment, updateDoc,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from '../hooks/useAuth';

export default function ChannelsScreen({ navigation }) {
  const { user } = useAuth();
  const [channels, setChannels] = useState([]);
  const [following, setFollowing] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState(null);
  const [posts, setPosts] = useState([]);
  const [postText, setPostText] = useState('');

  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'channels'), snap => {
      setChannels(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      setLoading(false);
    }, () => setLoading(false));
    return unsub;
  }, []);

  useEffect(() => {
    if (!user?.uid) return;
    getDoc(doc(db, 'userChannels', user.uid))
      .then(snap => {
        if (snap.exists()) setFollowing(new Set(snap.data().following || []));
      }).catch(() => {});
  }, [user?.uid]);

  useEffect(() => {
    if (!selectedChannel) return;
    const unsub = onSnapshot(
      query(collection(db, 'channels', selectedChannel.id, 'posts'), orderBy('createdAt', 'desc')),
      snap => setPosts(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => {}
    );
    return unsub;
  }, [selectedChannel?.id]);

  async function handleFollow(channel) {
    if (!user?.uid) return;
    const isFollowing = following.has(channel.id);
    const next = new Set(following);
    if (isFollowing) next.delete(channel.id);
    else next.add(channel.id);
    setFollowing(next);
    await setDoc(doc(db, 'userChannels', user.uid), { following: [...next] }, { merge: true });
    await updateDoc(doc(db, 'channels', channel.id), {
      followersCount: increment(isFollowing ? -1 : 1),
    }).catch(() => {});
  }

  async function handleCreate() {
    if (!newName.trim()) return Alert.alert('Error', 'Enter a channel name');
    setCreating(true);
    try {
      await addDoc(collection(db, 'channels'), {
        name: newName.trim(),
        description: newDesc.trim(),
        adminUid: user.uid,
        adminName: user.displayName || user.phoneNumber || 'Admin',
        followersCount: 0,
        createdAt: serverTimestamp(),
      });
      setShowCreate(false);
      setNewName('');
      setNewDesc('');
    } catch (err) {
      Alert.alert('Error', 'Could not create channel');
    }
    setCreating(false);
  }

  async function handlePost() {
    if (!postText.trim() || !selectedChannel) return;
    try {
      await addDoc(collection(db, 'channels', selectedChannel.id, 'posts'), {
        text: postText.trim(),
        adminUid: user.uid,
        createdAt: serverTimestamp(),
      });
      setPostText('');
    } catch (_) {}
  }

  if (selectedChannel) {
    const isAdmin = selectedChannel.adminUid === user?.uid;
    return (
      <View style={styles.root}>
        <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />
        <View style={styles.header}>
          <TouchableOpacity onPress={() => setSelectedChannel(null)} style={{ padding: 4 }}>
            <Ionicons name="arrow-back" size={24} color="#E8F4F8" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>{selectedChannel.name}</Text>
            <Text style={styles.headerSub}>{selectedChannel.followersCount || 0} followers</Text>
          </View>
          <TouchableOpacity onPress={() => handleFollow(selectedChannel)}>
            <Text style={[styles.followBtn, following.has(selectedChannel.id) && styles.followingBtn]}>
              {following.has(selectedChannel.id) ? 'Following' : 'Follow'}
            </Text>
          </TouchableOpacity>
        </View>
        <FlatList
          data={posts}
          keyExtractor={i => i.id}
          contentContainerStyle={{ padding: 12 }}
          renderItem={({ item }) => (
            <View style={styles.postCard}>
              <Text style={styles.postText}>{item.text}</Text>
              <Text style={styles.postTime}>
                {item.createdAt?.seconds ? new Date(item.createdAt.seconds * 1000).toLocaleString() : ''}
              </Text>
            </View>
          )}
          ListEmptyComponent={<Text style={{ color: '#4a7fa5', textAlign: 'center', marginTop: 40 }}>No posts yet</Text>}
        />
        {isAdmin && (
          <View style={styles.postInput}>
            <TextInput
              style={styles.postTextInput}
              placeholder="Post to channel..."
              placeholderTextColor="#4a7fa5"
              value={postText}
              onChangeText={setPostText}
              multiline
            />
            <TouchableOpacity style={styles.sendBtn} onPress={handlePost} disabled={!postText.trim()}>
              <Ionicons name="send" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  }

  const myChannels = channels.filter(c => following.has(c.id));
  const discover = channels.filter(c => !following.has(c.id));

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Channels</Text>
        <TouchableOpacity onPress={() => setShowCreate(true)} style={{ padding: 4 }}>
          <Ionicons name="add" size={26} color="#00A86B" />
        </TouchableOpacity>
      </View>

      {loading ? (
        <ActivityIndicator color="#00A86B" style={{ marginTop: 40 }} />
      ) : (
        <ScrollView>
          {myChannels.length > 0 && (
            <Text style={styles.sectionTitle}>FOLLOWING</Text>
          )}
          {myChannels.map(ch => <ChannelRow key={ch.id} channel={ch} following={following} onFollow={handleFollow} onOpen={setSelectedChannel} />)}
          <Text style={styles.sectionTitle}>DISCOVER</Text>
          {discover.length === 0
            ? <Text style={{ color: '#4a7fa5', textAlign: 'center', marginTop: 20 }}>No channels yet — create one!</Text>
            : discover.map(ch => <ChannelRow key={ch.id} channel={ch} following={following} onFollow={handleFollow} onOpen={setSelectedChannel} />)
          }
        </ScrollView>
      )}

      <Modal visible={showCreate} animationType="slide" transparent onRequestClose={() => setShowCreate(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>Create Channel</Text>
            <TextInput style={styles.modalInput} placeholder="Channel name" placeholderTextColor="#4a7fa5" value={newName} onChangeText={setNewName} autoFocus />
            <TextInput style={[styles.modalInput, { height: 80 }]} placeholder="Description (optional)" placeholderTextColor="#4a7fa5" value={newDesc} onChangeText={setNewDesc} multiline />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              <TouchableOpacity style={[styles.modalBtn, { backgroundColor: '#0f2033', flex: 1 }]} onPress={() => setShowCreate(false)}>
                <Text style={{ color: '#4a7fa5', textAlign: 'center' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalBtn, { flex: 1 }]} onPress={handleCreate} disabled={creating}>
                {creating ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', textAlign: 'center', fontWeight: 'bold' }}>Create</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function ChannelRow({ channel, following, onFollow, onOpen }) {
  return (
    <TouchableOpacity style={styles.channelRow} onPress={() => onOpen(channel)}>
      <View style={styles.channelAvatar}>
        <Text style={styles.channelAvatarText}>{(channel.name || 'C').charAt(0).toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.channelName}>{channel.name}</Text>
        <Text style={styles.channelDesc} numberOfLines={1}>{channel.description || 'No description'}</Text>
        <Text style={styles.channelFollowers}>{channel.followersCount || 0} followers</Text>
      </View>
      <TouchableOpacity
        style={[styles.followBtnSmall, following.has(channel.id) && styles.followingBtnSmall]}
        onPress={() => onFollow(channel)}
      >
        <Text style={[styles.followBtnText, following.has(channel.id) && { color: '#4a7fa5' }]}>
          {following.has(channel.id) ? '✓' : 'Follow'}
        </Text>
      </TouchableOpacity>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0d1b2a', paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44, paddingBottom: 12, paddingHorizontal: 16, gap: 10 },
  headerTitle: { flex: 1, fontSize: 20, fontWeight: 'bold', color: '#E8F4F8' },
  headerSub: { fontSize: 11, color: '#4a7fa5' },
  sectionTitle: { fontSize: 11, fontWeight: '700', color: '#00A86B', paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#0a1520', letterSpacing: 1 },
  channelRow: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' },
  channelAvatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  channelAvatarText: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  channelName: { fontSize: 15, fontWeight: '600', color: '#E8F4F8' },
  channelDesc: { fontSize: 12, color: '#4a7fa5', marginTop: 1 },
  channelFollowers: { fontSize: 11, color: '#4a7fa5', marginTop: 2 },
  followBtnSmall: { backgroundColor: '#00A86B', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  followingBtnSmall: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#4a7fa5' },
  followBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  followBtn: { color: '#00A86B', fontWeight: '700', fontSize: 14, paddingHorizontal: 8 },
  followingBtn: { color: '#4a7fa5' },
  postCard: { backgroundColor: '#0f2033', borderRadius: 12, padding: 14, marginBottom: 10 },
  postText: { color: '#E8F4F8', fontSize: 15, lineHeight: 22 },
  postTime: { color: '#4a7fa5', fontSize: 11, marginTop: 6 },
  postInput: { flexDirection: 'row', alignItems: 'flex-end', padding: 12, gap: 8, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)', backgroundColor: '#0d1b2a' },
  postTextInput: { flex: 1, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, color: '#E8F4F8', maxHeight: 100 },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  modalBox: { backgroundColor: '#0d1b2a', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#E8F4F8', marginBottom: 16 },
  modalInput: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 10, padding: 12, fontSize: 15, color: '#E8F4F8', backgroundColor: 'rgba(255,255,255,0.07)', marginBottom: 10 },
  modalBtn: { backgroundColor: '#00A86B', borderRadius: 10, padding: 14 },
});
