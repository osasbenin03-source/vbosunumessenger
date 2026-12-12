import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, StatusBar, AppState, PanResponder } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';
import { Camera } from 'expo-camera';
import * as Notifications from 'expo-notifications';
import { startCall, answerCall, endCall, declineCall, cleanupCall } from '../services/callService';
import { useAuth } from '../hooks/useAuth';
import { doc, onSnapshot, collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../config/firebase';
import { playRingback, playRingtone, stopRingtone } from '../services/ringtone';
import AsyncStorage from '@react-native-async-storage/async-storage';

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

  const isVideo = callType === 'video';
  const [cameraOn, setCameraOn] = useState(isVideo);
  const [frontCamera, setFrontCamera] = useState(true);

  const timerRef = useRef(null);
  const missedWrittenRef = useRef(false);
  const notifIdRef = useRef(null);
  const appStateRef = useRef(AppState.currentState);

  const panRef = useRef(null);
  if (!panRef.current) {
    panRef.current = PanResponder.create({
      onStartShouldSetPanResponder: () => !connected && isCallee,
      onMoveShouldSetPanResponder: () => !connected && isCallee,
      onPanResponderRelease: (evt, gestureState) => {
        if (!connected && isCallee) {
          if (gestureState.dx > 50) {
            handleAnswer();
          } else if (gestureState.dx < -50) {
            handleEnd();
          }
        }
      },
    });
  }

  async function handleAnswer() {
    stopRingtone();
    setConnected(true);
  }

  async function writeMissedCall() {
    if (missedWrittenRef.current) return;
    missedWrittenRef.current = true;
    try {
      await addDoc(collection(db, 'missedCalls'), {
        callId: callId || null,
        callerId: callerId || null,
        calleeId: calleeId || null,
        callerName: callerName || callerId || 'Unknown',
        timestamp: serverTimestamp(),
        seen: false,
        seenBy: [],
      });
    } catch (_) {}
  }

  // 2.3 — Background call notification
  useEffect(() => {
    if (!connected) return;

    const displayName = callerName || route.params?.chatName || 'User';

    const subscription = AppState.addEventListener('change', async nextState => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;

      if ((prev === 'active' || prev === 'inactive') && nextState === 'background') {
        // App going to background during active call — post persistent notification
        try {
          const id = await Notifications.scheduleNotificationAsync({
            content: {
              title: 'Call in progress',
              body: 'Tap to return to call with ' + displayName,
              data: { type: 'active_call' },
              sound: null,
            },
            trigger: null,
          });
          notifIdRef.current = id;
        } catch (_) {}
      } else if (nextState === 'active' && notifIdRef.current) {
        // Returned to foreground — cancel the notification
        try {
          await Notifications.cancelScheduledNotificationAsync(notifIdRef.current);
        } catch (_) {}
        notifIdRef.current = null;
      }
    });

    return () => {
      subscription.remove();
      // Cancel notification if call ends while in background
      if (notifIdRef.current) {
        Notifications.cancelScheduledNotificationAsync(notifIdRef.current).catch(() => {});
        notifIdRef.current = null;
      }
    };
  }, [connected]);

  useEffect(() => {
    if (!user?.uid || !callId) return;
    let cancelled = false;

    const callbacks = {
      onLocalStream: s => { if (!cancelled) setLocalStream(s); },
      onRemoteStream: s => {
        if (!cancelled) {
          setRemoteStream(s);
          stopRingtone();
          setConnected(true);
        }
      },
      onStateChange: status => {
        if (!cancelled && ['ended', 'declined', 'missed'].includes(status)) {
          if (isCallee && !connected && status === 'missed') {
            writeMissedCall();
          }
          stopRingtone();
          cleanup();
          navigation.goBack();
        }
      },
    };

    (async () => {
      try {
        // Default: audio through earpiece (like a real phone call).
        // User can switch to speaker by pressing the Speaker button.
        await Audio.setAudioModeAsync({
          allowsRecordingIOS: true,
          playsInSilentModeIOS: true,
          staysActiveInBackground: true,
          playThroughEarpieceAndroid: true,  // earpiece by default
          shouldDuckAndroid: false,
        });
      } catch (_) {}

      // 2.1 — Request camera permission before video call starts
      if (isVideo) {
        try {
          await Camera.requestCameraPermissionsAsync();
        } catch (_) {}
      }

      if (isCallee) {
        let ring = 'classic_ring';
        try { const s = await AsyncStorage.getItem('ringtone'); if (s) ring = s; } catch (_) {}
        playRingtone(ring).catch(() => {});
        const missedTimeout = setTimeout(() => {
          if (!cancelled && !connected) {
            writeMissedCall();
          }
        }, 30000);
        answerCall(callId, user.uid, callbacks).catch(err => {
          clearTimeout(missedTimeout);
          if (!cancelled) { stopRingtone(); setCallError(err.message); }
        });
      } else {
        playRingback().catch(() => {});
        startCall(callId, callerId, callerName, calleeId, callType, callbacks).catch(err => {
          if (!cancelled) {
            stopRingtone();
            setCallError(err.message);
          }
        });
      }
    })();

    const unsub = onSnapshot(doc(db, 'calls', callId), snap => {
      if (!snap.exists()) return;
      const status = snap.data()?.status;
      if (status === 'active') {
        stopRingtone();
        if (!connected) setConnected(true);
      }
      if (['ended', 'declined', 'missed'].includes(status)) {
        if (isCallee && !connected) {
          writeMissedCall();
        }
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
      stopRingtone(); // safety: ensure ringtone is stopped when connected
      timerRef.current = setInterval(() => setSeconds(s => s + 1), 1000);
    }
    return () => clearInterval(timerRef.current);
  }, [connected]);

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

  // 2.1 — Camera toggle
  function toggleCamera() {
    const next = !cameraOn;
    setCameraOn(next);
    if (localStream) {
      localStream.getVideoTracks().forEach(t => { t.enabled = next; });
    }
  }

  // 2.1 — Flip camera
  function flipCamera() {
    setFrontCamera(f => !f);
    try {
      if (localStream) {
        localStream.getVideoTracks().forEach(t => {
          if (t._switchCamera) t._switchCamera();
        });
      }
    } catch (_) {}
  }

  function formatTime(s) {
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  const remoteStreamURL = remoteStream?.toURL?.() || remoteStream?.id;
  const localStreamURL = localStream?.toURL?.() || localStream?.id;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1b2a" />

      {isVideo && RTCView && remoteStreamURL ? (
        <>
          <RTCView
            streamURL={remoteStreamURL}
            style={styles.remoteVideo}
            objectFit="cover"
          />
          {localStreamURL && cameraOn && (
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
        {isCallee && !connected && (
          <View style={styles.incomingControls}>
            <Text style={styles.swipeHint}>← Decline   Answer →</Text>
            <View style={styles.incomingBtns} {...panRef.current.panHandlers}>
              <TouchableOpacity style={styles.declineBtn} onPress={handleEnd}>
                <Ionicons name="call" size={28} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.answerBtn} onPress={handleAnswer}>
                <Ionicons name="call" size={28} color="#fff" />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {(!isCallee || connected) && (
          <>
            <TouchableOpacity
              style={[styles.ctrlBtn, muted && styles.ctrlBtnActive]}
              onPress={toggleMute}
            >
              <Ionicons name={muted ? 'mic-off' : 'mic-outline'} size={24} color="#fff" />
              <Text style={styles.ctrlLabel}>{muted ? 'Unmute' : 'Mute'}</Text>
            </TouchableOpacity>

            {isVideo && (
              <TouchableOpacity
                style={[styles.ctrlBtn, !cameraOn && styles.ctrlBtnActive]}
                onPress={toggleCamera}
              >
                <Ionicons
                  name={cameraOn ? 'videocam-outline' : 'videocam-off-outline'}
                  size={24}
                  color="#fff"
                />
                <Text style={styles.ctrlLabel}>{cameraOn ? 'Camera' : 'Camera off'}</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity style={styles.endBtn} onPress={handleEnd}>
              <Ionicons name="call" size={28} color="#fff" />
            </TouchableOpacity>

            {isVideo && (
              <TouchableOpacity style={styles.ctrlBtn} onPress={flipCamera}>
                <Ionicons name="camera-reverse-outline" size={24} color="#fff" />
                <Text style={styles.ctrlLabel}>Flip</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[styles.ctrlBtn, speaker && styles.ctrlBtnActive]}
              onPress={async () => {
                const next = !speaker;
                setSpeaker(next);
                try {
                  await Audio.setAudioModeAsync({
                    allowsRecordingIOS: true,
                    playsInSilentModeIOS: true,
                    staysActiveInBackground: true,
                    playThroughEarpieceAndroid: !next,
                    shouldDuckAndroid: false,
                  });
                } catch (_) {}
              }}
            >
              <Ionicons name={speaker ? 'volume-high' : 'volume-high-outline'} size={24} color="#fff" />
              <Text style={styles.ctrlLabel}>Speaker</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14', justifyContent: 'space-between' },
  info: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, paddingTop: 60, backgroundColor: '#0f2033', borderRadius: 24, margin: 16 },
  avatar: { width: 100, height: 100, borderRadius: 50, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#fff', fontSize: 40, fontWeight: 'bold' },
  name: { color: '#E8F4F8', fontSize: 26, fontWeight: 'bold', textAlign: 'center' },
  status: { color: 'rgba(232,244,248,0.7)', fontSize: 16 },
  callType: { color: 'rgba(232,244,248,0.5)', fontSize: 13 },
  remoteVideo: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000' },
  localVideo: {
    position: 'absolute', top: 60, right: 16,
    width: 110, height: 160, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000',
  },
  hiddenAudio: { width: 1, height: 1, position: 'absolute', top: 0, left: 0 },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingBottom: 60, gap: 16 },
  controlsVideo: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  ctrlBtn: { width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(255,255,255,0.15)', justifyContent: 'center', alignItems: 'center' },
  ctrlBtnActive: { backgroundColor: 'rgba(255,255,255,0.35)' },
  ctrlLabel: { color: '#E8F4F8', fontSize: 10, marginTop: 4 },
  endBtn: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#c62828', justifyContent: 'center', alignItems: 'center' },
  incomingControls: { alignItems: 'center', paddingBottom: 60, width: '100%' },
  swipeHint: { color: 'rgba(232,244,248,0.6)', fontSize: 14, marginBottom: 24, letterSpacing: 1 },
  incomingBtns: { flexDirection: 'row', justifyContent: 'center', gap: 60, alignItems: 'center' },
  declineBtn: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#c62828', justifyContent: 'center', alignItems: 'center' },
  answerBtn: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
});
