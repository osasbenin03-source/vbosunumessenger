import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, StatusBar,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../hooks/useAuth';
import {
  startGroupCall, answerGroupCall, endGroupCall,
  cleanupGroupCall, toggleGroupCallMute,
} from '../services/groupCallService';

let RTCView = null;
try {
  RTCView = require('react-native-webrtc').RTCView || null;
} catch (_) {}

export default function GroupCallScreen({ navigation, route }) {
  const { user } = useAuth();
  const params = route.params || {};
  const [callId, setCallId] = useState(params.callId || null);
  const [remoteStreams, setRemoteStreams] = useState({});
  const [muted, setMuted] = useState(false);
  const callbacksRef = useRef(null);

  if (!callbacksRef.current) {
    callbacksRef.current = {
      onRemoteStream: (uid, stream) => {
        setRemoteStreams(prev => ({ ...prev, [uid]: stream }));
      },
      onStateChange: status => {
        if (status === 'ended') navigation.goBack();
      },
    };
  }

  useEffect(() => {
    if (!user?.uid) return;
    let cancelled = false;
    const participants = params.participants || [];

    (async () => {
      try {
        if (params.isCallee) {
          await answerGroupCall(params.callId, user.uid, participants, callbacksRef.current);
        } else {
          const id = await startGroupCall(
            params.groupId,
            user.uid,
            user.displayName || 'User',
            participants,
            callbacksRef.current
          );
          if (!cancelled) setCallId(id);
        }
      } catch (_) {
        navigation.goBack();
      }
    })();

    return () => {
      cancelled = true;
      cleanupGroupCall();
    };
  }, [user?.uid]);

  async function handleEnd() {
    if (callId) await endGroupCall(callId);
    navigation.goBack();
  }

  function handleMute() {
    const next = !muted;
    setMuted(next);
    toggleGroupCallMute(next);
  }

  const remoteEntries = Object.entries(remoteStreams);

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#060d14" />
      <Text style={styles.title}>{params.groupName || 'Group call'}</Text>
      <Text style={styles.subtitle}>
        {remoteEntries.length ? `${remoteEntries.length + 1} connected` : 'Connecting...'}
      </Text>

      {remoteEntries.map(([uid, stream]) => (
        <View key={uid} style={styles.member}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{uid.charAt(0).toUpperCase()}</Text>
          </View>
          <Text style={styles.memberName}>{uid}</Text>
          {RTCView && (
            <RTCView
              streamURL={stream?.toURL?.() || stream?.id}
              style={styles.hiddenAudio}
            />
          )}
        </View>
      ))}

      <View style={styles.controls}>
        <TouchableOpacity
          style={[styles.control, muted && styles.controlActive]}
          onPress={handleMute}
        >
          <Ionicons name={muted ? 'mic-off' : 'mic'} size={26} color="#fff" />
          <Text style={styles.controlText}>{muted ? 'Unmute' : 'Mute'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.endButton} onPress={handleEnd}>
          <Ionicons name="call" size={30} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14', paddingTop: 60, paddingHorizontal: 20 },
  title: { color: '#E8F4F8', fontSize: 24, fontWeight: '700', textAlign: 'center' },
  subtitle: { color: '#4a7fa5', fontSize: 14, textAlign: 'center', marginTop: 8 },
  member: { alignItems: 'center', marginTop: 24 },
  avatar: {
    width: 74, height: 74, borderRadius: 37,
    backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center',
  },
  avatarText: { color: '#fff', fontSize: 28, fontWeight: '700' },
  memberName: { color: '#E8F4F8', marginTop: 8 },
  hiddenAudio: { width: 1, height: 1 },
  controls: {
    position: 'absolute', bottom: 44, left: 0, right: 0,
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 36,
  },
  control: {
    width: 72, height: 72, borderRadius: 36,
    backgroundColor: '#0d1b2a', justifyContent: 'center', alignItems: 'center',
  },
  controlActive: { backgroundColor: '#4a7fa5' },
  controlText: { color: '#fff', fontSize: 11, marginTop: 4 },
  endButton: {
    width: 72, height: 72, borderRadius: 36,
    backgroundColor: '#c62828', justifyContent: 'center', alignItems: 'center',
  },
});
