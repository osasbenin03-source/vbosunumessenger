import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, StatusBar, AppState, PanResponder } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';
import { Camera } from 'expo-camera';
import * as Notifications from 'expo-notifications';
import { startCall, answerCall, endCall, declineCall, cleanupCall } from '../services/callService';
import { useAuth } from '../hooks/useAuth';
import { doc, getDoc, onSnapshot, collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../config/firebase';
import { playRingback, playRingtone, stopRingtone } from '../services/ringtone';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Cached copy of the stored ringtone selection, refreshed from AsyncStorage
// at module load and after every read below. It lets the callee's eager first
// ring honour a stored 'Silent' choice synchronously: without it a silent
// user would hear the bundled default ring until the async swap stops it.
let cachedRingtone;
try {
  AsyncStorage.getItem('ringtone')
    .then(value => { cachedRingtone = value; })
    .catch(() => {});
} catch (_) {}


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
  const [calleeRinging, setCalleeRinging] = useState(false); // true once callee's device is ringing

  const isVideo = callType === 'video';
  const [cameraOn, setCameraOn] = useState(isVideo);
  const [frontCamera, setFrontCamera] = useState(true);

  const timerRef = useRef(null);
  const missedWrittenRef = useRef(false);
  const notifIdRef = useRef(null);
  const appStateRef = useRef(AppState.currentState);

  const panRef = useRef(null);
  const answeredRef = useRef(false);
  const answeringRef = useRef(false);
  const callbacksRef = useRef(null); // store callbacks so handleAnswer can use same object

  // Build callbacks once and store in ref
  if (!callbacksRef.current) {
    callbacksRef.current = {
      onLocalStream: s => setLocalStream(s),
      onRemoteStream: s => { setRemoteStream(s); stopRingtone(); setConnected(true); },
      onStateChange: status => {
        if (['ended', 'declined', 'missed'].includes(status)) {
          stopRingtone(); cleanupCall(); navigation.goBack();
        }
      },
    };
  }

  if (!panRef.current) {
    panRef.current = PanResponder.create({
      onStartShouldSetPanResponder: () => !connected && isCallee,
      onMoveShouldSetPanResponder: () => !connected && isCallee,
      onPanResponderRelease: (evt, gestureState) => {
        if (!connected && isCallee) {
          if (gestureState.dx > 50) handleAnswer();
          else if (gestureState.dx < -50) handleEnd();
        }
      },
    });
  }

  async function handleAnswer() {
    if (answeredRef.current || answeringRef.current) return;
    answeringRef.current = true;
    if (!callId || !user?.uid) {
      answeringRef.current = false;
      stopRingtone();
      return;
    }
    // Fire-and-forget: never block answering on a camera permission dialog.
    if (isVideo) {
      Camera.requestCameraPermissionsAsync().catch(() => {});
    }
    try {
      await answerCall(callId, user.uid, callbacksRef.current);
      answeredRef.current = true;
      // Keep ringing until the answer is actually written — answerCall() may
      // briefly wait for the caller's offer to land on the call doc.
      stopRingtone();
    } catch (err) {
      answeredRef.current = false;
      setCallError(err.message);
    }
    answeringRef.current = false;
  }

  async function handleSendMessage() {
    // Decline call and go to chat
    stopRingtone();
    cleanupCall();
    try { await declineCall(callId); } catch (_) {}
    navigation.goBack();
    // Navigate to chat with the caller
    if (callerId) {
      navigation.navigate('Chat', {
        chatId: null,
        chatName: callerName || 'Unknown',
        contactUid: callerId,
      });
    }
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
    let missedTimer = null;

    // Callee: ring IMMEDIATELY — playRingtone is the very first action of
    // the callee branch, before any AsyncStorage/Firestore read, permission
    // request or audio setup, so a slow connection can never delay the ring.
    // The ring starts with the cached saved selection when one is already
    // known (module-load cache), falling back to the bundled default tone;
    // a cached 'Silent' selection skips the eager ring entirely so silent
    // users hear nothing instead of a short default blip. A fresh
    // AsyncStorage read then swaps in the current selection if it differs.
    // The auto-miss timer is armed synchronously right behind it.
    let eagerTone = 'classic_ring';
    if (isCallee) {
      // Use the cached selection for the eager ring only when it resolves
      // synchronously ('silent', builtin keys, https URLs). A `usertone:`
      // reference needs a Firestore read before it can sound, so those users
      // still get the instant bundled ring and the async swap afterwards.
      if (cachedRingtone && !cachedRingtone.startsWith('usertone:')) {
        eagerTone = cachedRingtone;
      }
      if (eagerTone !== 'silent') {
        playRingtone(eagerTone).catch(() => {});
      }
      missedTimer = setTimeout(() => {
        if (!cancelled && !answeredRef.current) {
          writeMissedCall();
          stopRingtone();
          navigation.goBack();
        }
      }, 45000);
      (async () => {
        // playRingtone routes itself through the speaker; answerCall switches to
        // the earpiece once the user accepts, so no blocking setup is needed here.
        let ring = null;
        try { ring = await AsyncStorage.getItem('ringtone'); } catch (_) {}
        cachedRingtone = ring;
        if (!cancelled && !answeredRef.current && ring && ring !== eagerTone) {
          playRingtone(ring).catch(() => {});
        }
        // Status guard, fetched in parallel with the ringing: if the call
        // already left 'ringing' (ended/declined/missed/answered elsewhere)
        // before this screen mounted, stop ringing immediately instead of
        // ringing for a call that is already over. The Firestore listener
        // below handles the missed-call record and cleanup.
        try {
          const snap = await getDoc(doc(db, 'calls', callId));
          const status = snap.exists() ? snap.data()?.status : null;
          if (!cancelled && !answeredRef.current && status && status !== 'ringing') {
            stopRingtone();
            clearTimeout(missedTimer);
            navigation.goBack();
          }
        } catch (_) {}
      })();
    }

    (async () => {
      // Callee: do NOT apply the earpiece/recording audio mode here — it would
      // re-route the looping ringtone away from the speaker while it plays.
      // answerCall() applies the call audio mode once the user accepts.
      if (isCallee) return;

      try {
        await Audio.setAudioModeAsync({
          allowsRecordingIOS: true,
          playsInSilentModeIOS: true,
          staysActiveInBackground: true,
          playThroughEarpieceAndroid: true,
          shouldDuckAndroid: false,
        });
      } catch (_) {}

      // Caller: start the call with shared callbacks
      playRingback().catch(() => {});
      startCall(callId, callerId, callerName, calleeId, callType, callbacksRef.current).catch(err => {
        if (!cancelled) { stopRingtone(); setCallError(err.message); }
      });
    })();

    // Firestore listener for BOTH caller and callee
    const unsub = onSnapshot(doc(db, 'calls', callId), snap => {
      if (!snap.exists()) return;
      const data = snap.data();
      const status = data?.status;

      if (!isCallee && status === 'ringing' && data?.calleeJoined) {
        setCalleeRinging(true);
      }
      if (status === 'active') {
        stopRingtone();
        setConnected(true);
      }
      if (['ended', 'declined', 'missed'].includes(status)) {
        if (isCallee && !answeredRef.current) writeMissedCall();
        stopRingtone();
        clearTimeout(missedTimer);
        cleanupCall();
        navigation.goBack();
      }
    });

    return () => {
      cancelled = true;
      clearTimeout(missedTimer);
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
      <StatusBar barStyle="light-content" backgroundColor="#060d14" />

      {isVideo && RTCView && remoteStreamURL ? (
        <>
          <RTCView
            streamURL={remoteStreamURL}
            style={styles.remoteVideo}
            objectFit="cover"
          />
          {/* Local PiP */}
          {localStreamURL && cameraOn && (
            <RTCView
              streamURL={localStreamURL}
              style={styles.localVideo}
              objectFit="cover"
              zOrder={1}
            />
          )}
          {/* Top-right vertical icon stack for video call */}
          <View style={styles.videoTopRight}>
            <TouchableOpacity style={styles.videoIconBtn}>
              <Ionicons name="person-add-outline" size={22} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity style={styles.videoIconBtn} onPress={flipCamera}>
              <Ionicons name="camera-reverse-outline" size={22} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity style={styles.videoIconBtn} onPress={toggleCamera}>
              <Ionicons name={cameraOn ? 'videocam-outline' : 'videocam-off-outline'} size={22} color="#fff" />
            </TouchableOpacity>
          </View>
        </>
      ) : (
        <>
          {/* Voice call top header row */}
          <View style={styles.voiceTopBar}>
            <TouchableOpacity style={{ padding: 8 }}>
              <Ionicons name="chevron-down-outline" size={22} color="#4a7fa5" />
            </TouchableOpacity>
            <Text style={styles.voiceTopName} numberOfLines={1}>
              {isCallee ? callerName : (route.params?.chatName || 'User')}
            </Text>
            <TouchableOpacity style={{ padding: 8 }}>
              <Ionicons name="person-add-outline" size={22} color="#4a7fa5" />
            </TouchableOpacity>
          </View>
          <Text style={styles.encryptedLabel}>🔒 End-to-end encrypted</Text>

          {/* Avatar */}
          <View style={styles.voiceCenter}>
            <View style={[styles.avatar, connected && styles.avatarConnected]}>
              <Text style={styles.avatarText}>{(callerName || 'U').charAt(0).toUpperCase()}</Text>
            </View>
            <Text style={styles.name}>{isCallee ? callerName : (route.params?.chatName || 'User')}</Text>
            <Text style={styles.status}>
              {callError
                ? '⚠️ Connection failed'
                : connected
                  ? `Connected ${formatTime(seconds)}`
                  : isCallee
                    ? 'Incoming call...'
                    : calleeRinging
                      ? 'Ringing...'
                      : 'Calling...'}
            </Text>
          </View>
        </>
      )}

      {/* Hidden 1x1 RTCView: required on Android for remote audio routing on voice calls */}
      {!isVideo && RTCView && remoteStreamURL ? (
        <RTCView streamURL={remoteStreamURL} style={styles.hiddenAudio} />
      ) : null}

      {/* Controls panel */}
      {isVideo ? (
        /* Video call bottom pill bar */
        isCallee && !connected ? (
          <View style={styles.incomingVideoControls}>
            <Text style={styles.incomingVideoHint}>Incoming video call</Text>
            <View style={styles.incomingBtns}>
              <TouchableOpacity
                style={styles.declineBtn}
                onPress={handleEnd}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                accessibilityRole="button"
                accessibilityLabel="Decline video call"
              >
                <Ionicons name="call" size={30} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.answerBtn}
                onPress={handleAnswer}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                accessibilityRole="button"
                accessibilityLabel="Pick up video call"
              >
                <Ionicons name="videocam" size={30} color="#fff" />
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.videoControlsBar}>
            <TouchableOpacity style={styles.videoCtrlBtn}>
              <Ionicons name="ellipsis-horizontal" size={22} color="#fff" />
              <Text style={styles.ctrlLabel}>More</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.videoCtrlBtn, speaker && styles.ctrlBtnActive]}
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
              <Ionicons name={speaker ? 'volume-high' : 'volume-high-outline'} size={22} color="#fff" />
              <Text style={styles.ctrlLabel}>Speaker</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.videoCtrlBtn, !cameraOn && styles.ctrlBtnActive]} onPress={toggleCamera}>
              <Ionicons name={cameraOn ? 'videocam-outline' : 'videocam-off-outline'} size={22} color="#fff" />
              <Text style={styles.ctrlLabel}>Camera</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.videoCtrlBtn, muted && styles.ctrlBtnActive]} onPress={toggleMute}>
              <Ionicons name={muted ? 'mic-off' : 'mic-outline'} size={22} color="#fff" />
              <Text style={styles.ctrlLabel}>{muted ? 'Unmute' : 'Mute'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.videoEndBtn} onPress={handleEnd}>
              <Ionicons name="call" size={24} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
            </TouchableOpacity>
          </View>
        )
      ) : (
        /* Voice call bottom card */
        <View style={styles.voiceControlsCard}>
          {isCallee && !connected ? (
            <View style={styles.incomingControls}>
              <Text style={styles.swipeHint}>← Decline   Answer →</Text>
              <View style={styles.incomingBtns} {...panRef.current.panHandlers}>
                <TouchableOpacity
                  style={styles.declineBtn}
                  onPress={handleEnd}
                  hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                  accessibilityRole="button"
                  accessibilityLabel="Decline voice call"
                >
                  <Ionicons name="call" size={30} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.answerBtn}
                  onPress={handleAnswer}
                  hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                  accessibilityRole="button"
                  accessibilityLabel="Pick up voice call"
                >
                  <Ionicons name="call" size={30} color="#fff" />
                </TouchableOpacity>
              </View>
              {/* Send message instead of answering */}
              <TouchableOpacity style={styles.msgInsteadBtn} onPress={handleSendMessage}>
                <Ionicons name="chatbubble-outline" size={16} color="#4a7fa5" />
                <Text style={styles.msgInsteadText}>Send a message</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              {/* Row 1 */}
              <View style={styles.ctrlRow}>
                <View style={styles.ctrlItem}>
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
                  </TouchableOpacity>
                  <Text style={styles.ctrlLabel}>Speaker</Text>
                </View>
                <View style={styles.ctrlItem}>
                  <TouchableOpacity
                    style={[styles.ctrlBtn, !cameraOn && isVideo && styles.ctrlBtnActive]}
                    onPress={isVideo ? toggleCamera : undefined}
                  >
                    <Ionicons name="videocam-outline" size={24} color="#fff" />
                  </TouchableOpacity>
                  <Text style={styles.ctrlLabel}>Video</Text>
                </View>
                <View style={styles.ctrlItem}>
                  <TouchableOpacity style={[styles.ctrlBtn, muted && styles.ctrlBtnActive]} onPress={toggleMute}>
                    <Ionicons name={muted ? 'mic-off' : 'mic-outline'} size={24} color="#fff" />
                  </TouchableOpacity>
                  <Text style={styles.ctrlLabel}>{muted ? 'Unmute' : 'Mute'}</Text>
                </View>
              </View>
              {/* Row 2 */}
              <View style={styles.ctrlRow}>
                <View style={styles.ctrlItem}>
                  <TouchableOpacity style={styles.ctrlBtn}>
                    <Ionicons name="ellipsis-horizontal" size={24} color="#fff" />
                  </TouchableOpacity>
                  <Text style={styles.ctrlLabel}>More</Text>
                </View>
                <View style={styles.ctrlItem}>
                  <TouchableOpacity style={styles.ctrlBtn}>
                    <Ionicons name="share-outline" size={24} color="#fff" />
                  </TouchableOpacity>
                  <Text style={styles.ctrlLabel}>Share</Text>
                </View>
                <View style={styles.ctrlItem}>
                  <TouchableOpacity style={styles.endBtn} onPress={handleEnd}>
                    <Ionicons name="call" size={28} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
                  </TouchableOpacity>
                  <Text style={styles.ctrlLabel}>End</Text>
                </View>
              </View>
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14', justifyContent: 'space-between' },

  // Voice call top bar
  voiceTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  voiceTopName: {
    flex: 1,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '600',
    color: '#E8F4F8',
  },
  encryptedLabel: {
    textAlign: 'center',
    fontSize: 12,
    color: '#4a7fa5',
    marginTop: 4,
    marginBottom: 8,
  },

  // Voice call center content
  voiceCenter: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
  },
  avatar: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: '#00A86B',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarConnected: {
    shadowColor: '#00A86B',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 16,
    elevation: 8,
  },
  avatarText: { color: '#fff', fontSize: 48, fontWeight: 'bold' },
  name: { color: '#E8F4F8', fontSize: 24, fontWeight: 'bold', textAlign: 'center' },
  status: { color: '#4a7fa5', fontSize: 15 },

  // Video call streams
  remoteVideo: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000' },
  localVideo: {
    position: 'absolute', top: 60, right: 16,
    width: 110, height: 160, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000',
  },
  hiddenAudio: { width: 1, height: 1, position: 'absolute', top: 0, left: 0 },

  // Video call top-right icon stack
  videoTopRight: {
    position: 'absolute',
    top: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    right: 16,
    gap: 12,
    zIndex: 2,
  },
  videoIconBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(13,27,42,0.75)',
    justifyContent: 'center',
    alignItems: 'center',
  },

  // Voice call bottom card
  voiceControlsCard: {
    backgroundColor: 'rgba(13,27,42,0.95)',
    borderRadius: 24,
    marginHorizontal: 12,
    marginBottom: 32,
    padding: 20,
    paddingBottom: 24,
  },
  ctrlRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    marginBottom: 16,
  },
  ctrlItem: { alignItems: 'center', gap: 6 },
  ctrlBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255,255,255,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  ctrlBtnActive: { backgroundColor: 'rgba(255,255,255,0.3)' },
  ctrlLabel: { color: '#4a7fa5', fontSize: 11, marginTop: 2 },
  endBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#c62828',
    justifyContent: 'center',
    alignItems: 'center',
  },

  // Incoming call controls
  incomingControls: { alignItems: 'center', paddingVertical: 16, width: '100%' },
  swipeHint: { color: 'rgba(232,244,248,0.6)', fontSize: 14, marginBottom: 24, letterSpacing: 1 },
  incomingBtns: { flexDirection: 'row', justifyContent: 'center', gap: 60, alignItems: 'center' },
  incomingVideoControls: {
    position: 'absolute',
    bottom: 48,
    left: 24,
    right: 24,
    alignItems: 'center',
    gap: 20,
  },
  incomingVideoHint: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  declineBtn: { width: 80, height: 80, borderRadius: 40, backgroundColor: '#c62828', justifyContent: 'center', alignItems: 'center' },
  answerBtn: { width: 80, height: 80, borderRadius: 40, backgroundColor: '#00A86B', justifyContent: 'center', alignItems: 'center' },
  msgInsteadBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 20, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(74,127,165,0.3)' },
  msgInsteadText: { color: '#4a7fa5', fontSize: 13 },

  // Video call bottom pill bar
  videoControlsBar: {
    position: 'absolute',
    bottom: 32,
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    backgroundColor: 'rgba(13,27,42,0.9)',
    borderRadius: 40,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  videoCtrlBtn: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
  },
  videoEndBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#c62828',
    justifyContent: 'center',
    alignItems: 'center',
  },
});
