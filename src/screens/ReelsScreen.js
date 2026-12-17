import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  Dimensions, Share, Alert, StatusBar,
} from 'react-native';
import { Video } from 'expo-av';
import { Ionicons } from '@expo/vector-icons';
import {
  collection, query, orderBy, limit, startAfter, getDocs,
  doc, getDoc, setDoc, updateDoc, deleteDoc, increment, serverTimestamp,
  where, arrayUnion,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from '../hooks/useAuth';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const PAGE_SIZE = 20;

// ── View tracking ──────────────────────────────────────────────────────────
async function trackView(reelId, uid, watchPercent) {
  const key = `${reelId}_${uid}`;
  await setDoc(doc(db, 'reelViews', key), {
    reelId, uid, watchPercent,
    createdAt: serverTimestamp(),
  }, { merge: true });
  await updateDoc(doc(db, 'reels', reelId), { views: increment(1) }).catch(() => {});
}

// ── Single reel card ───────────────────────────────────────────────────────
function ReelCard({ item, isVisible, uid, muted, onMuteToggle }) {
  const videoRef = useRef(null);
  const [liked, setLiked] = useState(false);
  const [likeCount, setLikeCount] = useState(item.likes || 0);
  const [followed, setFollowed] = useState(false);
  const visibleSince = useRef(null);
  const viewTracked = useRef(false);

  // Track visibility timer
  useEffect(() => {
    if (isVisible) {
      visibleSince.current = Date.now();
      viewTracked.current = false;
    } else {
      visibleSince.current = null;
    }
  }, [isVisible]);

  // Track view after 2 seconds of visibility
  useEffect(() => {
    if (!isVisible || viewTracked.current) return;
    const timer = setTimeout(async () => {
      if (!viewTracked.current && uid) {
        viewTracked.current = true;
        await trackView(item.id, uid, 0).catch(() => {});
      }
    }, 2000);
    return () => clearTimeout(timer);
  }, [isVisible, item.id, uid]);

  // Load like state
  useEffect(() => {
    if (!uid) return;
    const key = `${item.id}_${uid}`;
    getDoc(doc(db, 'reelLikes', key))
      .then(snap => setLiked(snap.exists()))
      .catch(() => {});
  }, [item.id, uid]);

  // Play / pause based on visibility
  useEffect(() => {
    if (!videoRef.current) return;
    if (isVisible) {
      videoRef.current.playAsync().catch(() => {});
    } else {
      videoRef.current.pauseAsync().catch(() => {});
    }
  }, [isVisible]);

  async function handleLike() {
    if (!uid) return;
    const key = `${item.id}_${uid}`;
    const likeRef = doc(db, 'reelLikes', key);
    const reelRef = doc(db, 'reels', item.id);
    if (liked) {
      setLiked(false);
      setLikeCount(c => Math.max(0, c - 1));
      try {
        await deleteDoc(likeRef);
        await updateDoc(reelRef, { likes: increment(-1) });
      } catch (_) {}
    } else {
      setLiked(true);
      setLikeCount(c => c + 1);
      try {
        await setDoc(likeRef, { reelId: item.id, uid, createdAt: serverTimestamp() });
        await updateDoc(reelRef, { likes: increment(1) });
      } catch (_) {}
    }
  }

  async function handleShare() {
    try {
      await Share.share({ url: item.videoUrl, message: item.caption || '' });
    } catch (_) {}
  }

  async function handleFollow() {
    if (!uid || !item.uid) return;
    setFollowed(true);
    try {
      await updateDoc(doc(db, 'users', uid), {
        following: arrayUnion(item.uid),
      });
    } catch (_) {}
  }

  function handleVideoUpdate(status) {
    if (!status.isLoaded || !uid || viewTracked.current) return;
    const duration = status.durationMillis || 0;
    const position = status.positionMillis || 0;
    if (duration > 0) {
      const pct = (position / duration) * 100;
      if (pct > 50 && item.uid && uid) {
        // Update preferences for >50% watch
        updateDoc(doc(db, 'userPreferences', uid), {
          likedCreators: arrayUnion(item.uid),
        }).catch(() => {});
      }
    }
  }

  // Parse hashtags for colored rendering
  function renderCaption(caption) {
    if (!caption) return null;
    const parts = caption.split(/(#\w+)/g);
    return (
      <Text style={styles.captionText}>
        {parts.map((part, i) =>
          part.startsWith('#')
            ? <Text key={i} style={styles.hashtag}>{part}</Text>
            : <Text key={i}>{part}</Text>
        )}
      </Text>
    );
  }

  return (
    <View style={styles.reelCard}>
      <Video
        ref={videoRef}
        source={{ uri: item.videoUrl }}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
        isLooping
        shouldPlay={isVisible}
        isMuted={muted}
        onPlaybackStatusUpdate={handleVideoUpdate}
      />

      {/* Mute / unmute — top right */}
      <TouchableOpacity style={styles.muteBtn} onPress={onMuteToggle}>
        <Text style={styles.muteIcon}>{muted ? '🔇' : '🔊'}</Text>
      </TouchableOpacity>

      {/* Right action bar */}
      <View style={styles.actionBar}>
        {/* Like */}
        <TouchableOpacity style={styles.actionBtn} onPress={handleLike}>
          <Text style={[styles.actionIcon, liked && styles.likedIcon]}>❤️</Text>
          <Text style={styles.actionCount}>{likeCount}</Text>
        </TouchableOpacity>

        {/* Comment */}
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={() => Alert.alert('Comments coming soon')}
        >
          <Text style={styles.actionIcon}>💬</Text>
          <Text style={styles.actionCount}>{item.comments || 0}</Text>
        </TouchableOpacity>

        {/* Share */}
        <TouchableOpacity style={styles.actionBtn} onPress={handleShare}>
          <Text style={styles.actionIcon}>↗️</Text>
          <Text style={styles.actionCount}>{item.shares || 0}</Text>
        </TouchableOpacity>

        {/* Follow */}
        {item.uid !== uid && (
          <TouchableOpacity style={styles.actionBtn} onPress={handleFollow}>
            <Ionicons
              name={followed ? 'person-check' : 'person-add-outline'}
              size={24}
              color="#fff"
            />
          </TouchableOpacity>
        )}
      </View>

      {/* Bottom overlay — creator + caption */}
      <View style={styles.bottomOverlay}>
        <View style={styles.creatorRow}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarLetter}>
              {(item.displayName || '?').charAt(0).toUpperCase()}
            </Text>
          </View>
          <Text style={styles.creatorName}>{item.displayName || 'Unknown'}</Text>
        </View>
        {renderCaption(item.caption)}
      </View>
    </View>
  );
}

// ── Main screen ────────────────────────────────────────────────────────────
export default function ReelsScreen() {
  const { user } = useAuth();
  const [reels, setReels] = useState([]);
  const [lastDoc, setLastDoc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [visibleIndex, setVisibleIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  // Track which orderBy was used on the initial load so pagination uses the same ordering.
  const [sortMode, setSortMode] = useState('createdAt'); // 'createdAt' | 'views'

  async function loadReels(after = null) {
    if (loading || (!hasMore && after)) return;
    setLoading(true);
    try {
      let q;

      if (!after) {
        // First load: try region-based, fall back to global
        let userRegion = null;
        if (user?.uid) {
          const userSnap = await getDoc(doc(db, 'users', user.uid));
          userRegion = userSnap.exists() ? userSnap.data().region : null;
        }

        if (userRegion) {
          q = query(
            collection(db, 'reels'),
            where('region', '==', userRegion),
            orderBy('createdAt', 'desc'),
            limit(PAGE_SIZE)
          );
          setSortMode('createdAt');
        } else {
          q = query(
            collection(db, 'reels'),
            orderBy('views', 'desc'),
            limit(PAGE_SIZE)
          );
          setSortMode('views');
        }
      } else {
        // Use the same ordering as the initial load so startAfter cursor is valid.
        if (sortMode === 'views') {
          q = query(
            collection(db, 'reels'),
            orderBy('views', 'desc'),
            startAfter(after),
            limit(PAGE_SIZE)
          );
        } else {
          q = query(
            collection(db, 'reels'),
            orderBy('createdAt', 'desc'),
            startAfter(after),
            limit(PAGE_SIZE)
          );
        }
      }

      const snap = await getDocs(q);
      const items = snap.docs.map(d => ({ id: d.id, ...d.data() }));

      if (items.length < PAGE_SIZE) setHasMore(false);
      if (snap.docs.length > 0) setLastDoc(snap.docs[snap.docs.length - 1]);

      setReels(prev => after ? [...prev, ...items] : items);
    } catch (_) {}
    setLoading(false);
  }

  useEffect(() => {
    loadReels();
  }, []);

  function onViewableItemsChanged({ viewableItems }) {
    if (viewableItems.length > 0) {
      setVisibleIndex(viewableItems[0].index);
    }
  }

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 80 });
  const onViewRef = useRef(onViewableItemsChanged);

  function handleEndReached() {
    if (hasMore && lastDoc) loadReels(lastDoc);
  }

  const renderItem = useCallback(({ item, index }) => (
    <ReelCard
      item={item}
      isVisible={index === visibleIndex}
      uid={user?.uid}
      muted={muted}
      onMuteToggle={() => setMuted(m => !m)}
    />
  ), [visibleIndex, muted, user?.uid]);

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#000" />
      <FlatList
        data={reels}
        keyExtractor={item => item.id}
        renderItem={renderItem}
        pagingEnabled
        snapToInterval={SCREEN_HEIGHT}
        snapToAlignment="start"
        decelerationRate="fast"
        showsVerticalScrollIndicator={false}
        onViewableItemsChanged={onViewRef.current}
        viewabilityConfig={viewabilityConfig.current}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        getItemLayout={(_, index) => ({
          length: SCREEN_HEIGHT,
          offset: SCREEN_HEIGHT * index,
          index,
        })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },

  reelCard: {
    width: '100%',
    height: SCREEN_HEIGHT,
    backgroundColor: '#000',
  },

  muteBtn: {
    position: 'absolute',
    top: (StatusBar.currentHeight || 44) + 12,
    right: 16,
    zIndex: 10,
    backgroundColor: 'rgba(0,0,0,0.4)',
    borderRadius: 20,
    padding: 8,
  },
  muteIcon: { fontSize: 20 },

  actionBar: {
    position: 'absolute',
    right: 12,
    bottom: 100,
    alignItems: 'center',
    gap: 20,
    zIndex: 10,
  },
  actionBtn: { alignItems: 'center' },
  actionIcon: { fontSize: 28 },
  likedIcon: { tintColor: '#ff4444' },
  actionCount: { color: '#fff', fontSize: 12, marginTop: 2 },

  bottomOverlay: {
    position: 'absolute',
    left: 0,
    right: 72,
    bottom: 0,
    padding: 16,
    paddingBottom: 24,
    zIndex: 10,
  },
  creatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  avatarCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#00A86B',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
    borderWidth: 2,
    borderColor: '#fff',
  },
  avatarLetter: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  creatorName: { color: '#fff', fontWeight: '700', fontSize: 15 },
  captionText: { color: '#fff', fontSize: 14, lineHeight: 20 },
  hashtag: { color: '#00A86B', fontWeight: '600' },
});
