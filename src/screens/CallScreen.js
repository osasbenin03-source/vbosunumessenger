import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, StatusBar } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';
import { startCall, answerCall, endCall, declineCall, cleanupCall } from '../services/callService';
import { useAuth } from '../hooks/useAuth';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';
import { playRingback, stopRingtone } from '../services/ringtone';

let RTCView = null;
try {
  RTCView = require('react-native-webrtc').RTCView || null;
} catch (_) {
  RTCView = null;
}

export default function CallScreen({ navigation, route }) {
  const { callId, callType, callerId, calleeId, callerName, isCallee } = route.params || {};
  const { user } = useAuth();
  const [connected, setConnected] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(false);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [callError, setCallError] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!user?.uid || !callId) return;
    let cancelled = false;

    const callbacks = {
      onLocalStream: s => { if (!cancelled) setLocalStream(s); },
      onRemoteStream: s => {
        if (!cancelled) {
          setRemoteStream(s);
          setConnected(true);
          stopRingtone(); // stop ringback the moment remote audio arrives
        }
      },
      onStateChange: status => {
        if (!cancelled && ['ended', 'declined', 'missed'].includes(status)) {
          stopRingtone();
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
      // Caller hears ringback while waiting
      playRingback().catch(() => {});
      startCall(callId, callerId, callerName, calleeId, callType, callbacks).catch(err => {
        if (!cancelled) {
          stopRingtone();
          setCallError(err.message);
        }
      });
    }

    // Listen for call status changes
    const unsub = onSnapshot(doc(db, 'calls', callId), snap => {
      if (!snap.exists()) return;
      const status = snap.data()?.status;
      if (status === 'active') {
        stopRingtone(); // stop ringback when callee answers
        if (!connected) setConnected(true);
      }
      if (['ended', 'declined', 'missed'].includes(status)) {
        stopRingtone();
        cleanup();
        navigation.goBack();
      }
    });

    return () => {
      cancelled = true;
      stopRingtone();
      unsub();
    };
  }, [callId, user?.uid, isCallee]);

  useEffect(() => {
    if (connected) {
      timerRef.current = setInterval(() => setSeconds(s => s + 1), 1000);
    }
    return () => clearInterval(timerRef.current);
  }, [connected]);

  useEffect(() => {
    Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      playThroughEarpieceAndroid: !speaker,
    }).catch(() => {});
  }, [speaker]);

  function cleanup() {
    clearInterval(timerRef.current);
    cleanupCall();
  }

  async function handleEnd() {
    stopRingtone();
    cleanup();
    if (isCallee && !connected) {
      await declineCall(callId);
    } else {
      await endCall(callId);
    }
    navigation.goBack();
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (localStream) {
      localStream.getAudioTracks().forEach(t => { t.enabled = !next; });
    }
  }

  function formatTime(s) {
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  const isVideo = callType === 'video';
  const remoteStreamURL = remoteStream?.toURL?.() || remoteStream?.id;
  const localStreamURL = localStream?.toURL?.() || localStream?.id;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#1a2a1a" />

      {isVideo && RTCView && remoteStreamURL ? (
        <>
          <RTCView
            streamURL={remoteStreamURL}
            style={styles.remoteVideo}
            objectFit="cover"
          />
          {localStreamURL && (
            <RTCView
              streamURL={localStreamURL}
              style={styles.localVideo}
              objectFit="cover"
              zOrder={1}
            />
          )}
        </>
      ) : (
        <View style={styles.info}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{(callerName || 'U').charAt(0).toUpperCase()}</Text>
          </View>
          <Text style={styles.name}>{isCallee ? callerName : (route.params?.chatName || 'User')}</Text>
          <Text style={styles.status}>
            {callError ? '⚠️ Connection failed' : connected ? formatTime(seconds) : isCallee ? 'Incoming...' : 'Calling...'}
          </Text>
          <Text style={styles.callType}>{isVideo ? 'Video Call' : 'Voice Call'}</Text>
        </View>
      )}

      {/* Hidden 1x1 RTCView: required on Android for remote audio routing on voice calls */}
      {!isVideo && RTCView && remoteStreamURL ? (
        <RTCView streamURL={remoteStreamURL} style={styles.hiddenAudio} />
      ) : null}

      <View style={[styles.controls, isVideo && styles.controlsVideo]}>
        <TouchableOpacity
          style={[styles.ctrlBtn, muted && styles.ctrlBtnActive]}
          onPress={toggleMute}
        >
          <Ionicons name={muted ? 'mic-off' : 'mic-outline'} size={24} color="#fff" />
          <Text style={styles.ctrlLabel}>{muted ? 'Unmute' : 'Mute'}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.endBtn} onPress={handleEnd}>
          <Ionicons name="call" size={28} color="#fff" />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.ctrlBtn, speaker && styles.ctrlBtnActive]}
          onPress={() => setSpeaker(!speaker)}
        >
          <Ionicons name={speaker ? 'volume-high' : 'volume-high-outline'} size={24} color="#fff" />
          <Text style={styles.ctrlLabel}>Speaker</Text>
        </TouchableOpacity>

      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#1a2a1a', justifyContent: 'space-between' },
  info: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, paddingTop: 60 },
  avatar: { width: 100, height: 100, borderRadius: 50, backgroundColor: '#008751', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#fff', fontSize: 40, fontWeight: 'bold' },
  name: { color: '#fff', fontSize: 26, fontWeight: 'bold', textAlign: 'center' },
  status: { color: 'rgba(255,255,255,0.7)', fontSize: 16 },
  callType: { color: 'rgba(255,255,255,0.5)', fontSize: 13 },
  remoteVideo: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000' },
  localVideo: {
    position: 'absolute', top: 60, right: 16,
    width: 110, height: 160, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000',
  },
  hiddenAudio: { width: 1, height: 1, position: 'absolute', top: 0, left: 0 },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingBottom: 60, gap: 24 },
  controlsVideo: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  ctrlBtn: { width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(255,255,255,0.15)', justifyContent: 'center', alignItems: 'center' },
  ctrlBtnActive: { backgroundColor: 'rgba(255,255,255,0.35)' },
  ctrlLabel: { color: '#fff', fontSize: 10, marginTop: 4 },
  endBtn: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#c62828', justifyContent: 'center', alignItems: 'center' },
});
