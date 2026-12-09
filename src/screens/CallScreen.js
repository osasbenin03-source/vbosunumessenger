import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, StatusBar } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';
import { startCall, answerCall, endCall, declineCall, cleanupCall } from '../services/callService';
import { useAuth } from '../hooks/useAuth';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';

export default function CallScreen({ navigation, route }) {
  const { callId, callType, callerId, calleeId, callerName, isCallee } = route.params || {};
  const { user } = useAuth();
  const [connected, setConnected] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [callError, setCallError] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!user?.uid || !callId) return;
    let cancelled = false;

    const callbacks = {
      onLocalStream: s => { if (!cancelled) setLocalStream(s); },
      onRemoteStream: s => { if (!cancelled) setRemoteStream(s); setConnected(true); },
      onStateChange: status => {
        if (!cancelled && ['ended', 'declined', 'missed'].includes(status)) {
          cleanup();
          navigation.goBack();
        }
      },
    };

    if (isCallee) {
      answerCall(callId, user.uid, callbacks).catch(err => {
        if (!cancelled) setCallError(err.message);
      });
    } else {
      startCall(callId, callerId, callerName, calleeId, callType, callbacks).catch(err => {
        if (!cancelled) setCallError(err.message);
      });
    }

    // Listen for call status changes
    const unsub = onSnapshot(doc(db, 'calls', callId), snap => {
      if (!snap.exists()) return;
      const status = snap.data()?.status;
      if (status === 'active' && !connected) setConnected(true);
      if (['ended', 'declined', 'missed'].includes(status)) {
        cleanup();
        navigation.goBack();
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [callId, user?.uid, isCallee]);

  useEffect(() => {
    if (connected) {
      timerRef.current = setInterval(() => setSeconds(s => s + 1), 1000);
    }
    return () => clearInterval(timerRef.current);
  }, [connected]);

  function cleanup() {
    clearInterval(timerRef.current);
    cleanupCall();
  }

  async function handleEnd() {
    cleanup();
    await endCall(callId);
    navigation.goBack();
  }

  function formatTime(s) {
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#1a2a1a" />

      {callType === 'video' && (
        <View style={styles.videoPlaceholder}>
          <Text style={styles.videoText}>Video call requires native build</Text>
        </View>
      )}

      <View style={styles.info}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{(callerName || 'U').charAt(0).toUpperCase()}</Text>
        </View>
        <Text style={styles.name}>{isCallee ? callerName : (route.params?.chatName || 'User')}</Text>
        <Text style={styles.status}>
          {callError ? '⚠️ Connection failed' : connected ? formatTime(seconds) : isCallee ? 'Incoming...' : 'Calling...'}
        </Text>
        <Text style={styles.callType}>{callType === 'video' ? 'Video Call' : 'Voice Call'}</Text>
      </View>

      <View style={styles.controls}>
        <TouchableOpacity
          style={[styles.ctrlBtn, muted && styles.ctrlBtnActive]}
          onPress={() => setMuted(!muted)}
        >
          <Ionicons name={muted ? 'mic-off' : 'mic-outline'} size={24} color="#fff" />
          <Text style={styles.ctrlLabel}>{muted ? 'Unmute' : 'Mute'}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.endBtn} onPress={handleEnd}>
          <Ionicons name="call" size={28} color="#fff" />
        </TouchableOpacity>

        <TouchableOpacity style={styles.ctrlBtn} onPress={async () => {
          try {
            await Audio.setAudioModeAsync({ playThroughEarpieceAndroid: false });
          } catch (_) {}
        }}>
          <Ionicons name="volume-high-outline" size={24} color="#fff" />
          <Text style={styles.ctrlLabel}>Speaker</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#1a2a1a', justifyContent: 'space-between' },
  videoPlaceholder: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center', alignItems: 'center' },
  videoText: { color: 'rgba(255,255,255,0.5)', fontSize: 14 },
  info: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, paddingTop: 60 },
  avatar: { width: 100, height: 100, borderRadius: 50, backgroundColor: '#008751', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#fff', fontSize: 40, fontWeight: 'bold' },
  name: { color: '#fff', fontSize: 26, fontWeight: 'bold', textAlign: 'center' },
  status: { color: 'rgba(255,255,255,0.7)', fontSize: 16 },
  callType: { color: 'rgba(255,255,255,0.5)', fontSize: 13 },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingBottom: 60, gap: 24 },
  ctrlBtn: { width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(255,255,255,0.15)', justifyContent: 'center', alignItems: 'center' },
  ctrlBtnActive: { backgroundColor: 'rgba(255,255,255,0.35)' },
  ctrlLabel: { color: '#fff', fontSize: 10, marginTop: 4 },
  endBtn: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#c62828', justifyContent: 'center', alignItems: 'center' },
});
