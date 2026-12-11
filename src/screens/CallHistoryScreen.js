import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  StatusBar,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { formatDistanceToNow } from 'date-fns';
import {
  collection,
  query,
  where,
  getDocs,
  orderBy,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from '../hooks/useAuth';

const THEME = {
  bg: '#0D0D1A',
  surface: '#1A1A2E',
  input: '#16213E',
  text: '#E8E8F0',
  secondary: '#8888A0',
  accent: '#00A86B',
  missed: '#c62828',
};

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return null;
  const m = String(Math.floor(seconds / 60)).padStart(2, '0');
  const s = String(seconds % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function getTimestamp(item) {
  const ts = item.timestamp || item.createdAt || item.missedAt;
  if (!ts) return null;
  if (ts.toDate) return ts.toDate();
  if (ts.seconds) return new Date(ts.seconds * 1000);
  return new Date(ts);
}

export default function CallHistoryScreen({ navigation }) {
  const { user } = useAuth();
  const [calls, setCalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadCalls = useCallback(async () => {
    if (!user?.uid) return;
    try {
      // Two queries for 'calls' collection (Firestore doesn't support OR across fields)
      const callerQ = query(
        collection(db, 'calls'),
        where('callerId', '==', user.uid),
        orderBy('createdAt', 'desc'),
      );
      const calleeQ = query(
        collection(db, 'calls'),
        where('calleeId', '==', user.uid),
        orderBy('createdAt', 'desc'),
      );

      // Query missedCalls collection for both sides
      const missedCallerQ = query(
        collection(db, 'missedCalls'),
        where('callerId', '==', user.uid),
      );
      const missedCalleeQ = query(
        collection(db, 'missedCalls'),
        where('calleeId', '==', user.uid),
      );

      const [callerSnap, calleeSnap, missedCallerSnap, missedCalleeSnap] = await Promise.all([
        getDocs(callerQ),
        getDocs(calleeQ),
        getDocs(missedCallerQ),
        getDocs(missedCalleeQ),
      ]);

      // Build a set of callIds that are missed
      const missedCallIds = new Set();
      [...missedCallerSnap.docs, ...missedCalleeSnap.docs].forEach(d => {
        const cid = d.data().callId;
        if (cid) missedCallIds.add(cid);
      });

      // Merge caller + callee docs, deduplicate by doc id
      const seen = new Set();
      const merged = [];
      [...callerSnap.docs, ...calleeSnap.docs].forEach(d => {
        if (!seen.has(d.id)) {
          seen.add(d.id);
          merged.push({ id: d.id, ...d.data(), _isMissedByCollection: missedCallIds.has(d.id) });
        }
      });

      // Also include missedCalls entries that may not appear in calls collection
      [...missedCallerSnap.docs, ...missedCalleeSnap.docs].forEach(d => {
        const data = d.data();
        const relatedCallId = data.callId;
        // Skip if already included via main calls collection
        if (relatedCallId && seen.has(relatedCallId)) return;
        const fakeId = 'missed_' + d.id;
        if (!seen.has(fakeId)) {
          seen.add(fakeId);
          merged.push({
            id: fakeId,
            callerId: data.callerId,
            calleeId: data.calleeId,
            callerName: data.callerName,
            callType: data.callType || 'voice',
            status: 'missed',
            createdAt: data.missedAt || data.timestamp,
            _isMissedByCollection: true,
          });
        }
      });

      // Sort by timestamp descending
      merged.sort((a, b) => {
        const tA = getTimestamp(a);
        const tB = getTimestamp(b);
        if (!tA && !tB) return 0;
        if (!tA) return 1;
        if (!tB) return -1;
        return tB - tA;
      });

      setCalls(merged);
    } catch (err) {
      console.warn('[CallHistoryScreen] load error:', err?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    loadCalls();
  }, [loadCalls]);

  function onRefresh() {
    setRefreshing(true);
    loadCalls();
  }

  function getDirection(item) {
    if (item.status === 'missed' || item._isMissedByCollection) {
      // If the current user was the caller on a missed call, it still shows missed for callee
      // Direction: missed means callee never answered
      if (item.callerId === user.uid) return 'outgoing'; // caller perspective: they called, no answer
      return 'missed'; // callee perspective: they missed it
    }
    if (item.callerId === user.uid) return 'outgoing';
    return 'incoming';
  }

  function getDirectionIcon(direction) {
    if (direction === 'outgoing') return { name: 'call-outline', color: THEME.accent };
    if (direction === 'missed') return { name: 'call-outline', color: THEME.missed };
    return { name: 'arrow-down-outline', color: THEME.accent };
  }

  function getContactName(item) {
    if (item.callerId === user.uid) {
      // We're the caller — show callee name if stored, else calleeId
      return item.calleeName || item.calleeId || 'Unknown';
    }
    return item.callerName || item.callerId || 'Unknown';
  }

  function renderItem({ item }) {
    const direction = getDirection(item);
    const icon = getDirectionIcon(direction);
    const name = getContactName(item);
    const initial = (name || 'U').charAt(0).toUpperCase();
    const ts = getTimestamp(item);
    const timeAgo = ts ? formatDistanceToNow(ts, { addSuffix: true }) : '';
    const duration = formatDuration(item.duration);
    const callTypeLabel = item.callType === 'video' ? 'Video' : 'Voice';

    return (
      <View style={styles.row}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        <View style={styles.rowInfo}>
          <Text style={styles.nameText} numberOfLines={1}>{name}</Text>
          <View style={styles.rowMeta}>
            <Ionicons name={icon.name} size={14} color={icon.color} style={{ marginRight: 4 }} />
            <Text style={[styles.metaText, direction === 'missed' && { color: THEME.missed }]}>
              {direction === 'outgoing' ? 'Outgoing' : direction === 'missed' ? 'Missed' : 'Incoming'}
            </Text>
            <Text style={styles.metaDot}> · </Text>
            <Text style={styles.metaText}>{callTypeLabel}</Text>
            {duration && (
              <>
                <Text style={styles.metaDot}> · </Text>
                <Text style={styles.metaText}>{duration}</Text>
              </>
            )}
          </View>
        </View>
        <Text style={styles.timeText}>{timeAgo}</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0D0D1A" />

      {/* Header — green → white → green gradient */}
      <LinearGradient
        colors={['#00A86B', '#ffffff', '#00A86B']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.header}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Ionicons name="arrow-back" size={24} color="#0D0D1A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Calls</Text>
        <View style={{ width: 40 }} />
      </LinearGradient>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={THEME.accent} size="large" />
        </View>
      ) : calls.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="call-outline" size={56} color={THEME.secondary} />
          <Text style={styles.emptyText}>No call history yet</Text>
        </View>
      ) : (
        <FlatList
          data={calls}
          keyExtractor={item => item.id}
          renderItem={renderItem}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={THEME.accent}
              colors={[THEME.accent]}
            />
          }
          contentContainerStyle={{ paddingBottom: 20 }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: THEME.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 48,
    paddingBottom: 14,
    paddingHorizontal: 16,
  },
  backBtn: { width: 40, alignItems: 'flex-start' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#0D0D1A' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  emptyText: { color: THEME.secondary, fontSize: 15 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: THEME.surface,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: THEME.surface,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  avatarText: { color: THEME.accent, fontSize: 18, fontWeight: 'bold' },
  rowInfo: { flex: 1 },
  nameText: { color: THEME.text, fontSize: 15, fontWeight: '600', marginBottom: 3 },
  rowMeta: { flexDirection: 'row', alignItems: 'center' },
  metaText: { color: THEME.secondary, fontSize: 12 },
  metaDot: { color: THEME.secondary, fontSize: 12 },
  timeText: { color: THEME.secondary, fontSize: 11, marginLeft: 8, flexShrink: 0 },
});
