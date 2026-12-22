import {
  collection, doc, setDoc, updateDoc, addDoc,
  onSnapshot, serverTimestamp, getDoc,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { sendCallPushNotification } from './notificationService';
import { Audio } from 'expo-av';

// react-native-webrtc only exists on native platforms. On web, fall back to
// the browser globals (if any) so the module still loads during web export.
let WebRTC = {};
try {
  WebRTC = require('react-native-webrtc') || {};
} catch (_) {
  WebRTC = {};
}
const MediaStream = WebRTC.MediaStream || (typeof window !== 'undefined' && window.MediaStream);

const RTCPeerConnection = WebRTC.RTCPeerConnection
  || (typeof window !== 'undefined' && window.RTCPeerConnection);
const RTCSessionDescription = WebRTC.RTCSessionDescription
  || (typeof window !== 'undefined' && window.RTCSessionDescription);
const RTCIceCandidate = WebRTC.RTCIceCandidate
  || (typeof window !== 'undefined' && window.RTCIceCandidate);
const mediaDevices = WebRTC.mediaDevices
  || (typeof navigator !== 'undefined' && navigator.mediaDevices);

const METERED_TURN_URL = 'https://9jamessenger.metered.live/api/v1/turn/credentials?apiKey=f0b49c4612253f873ff682834f93bd27be91';

export async function setCallAudioMode() {
  try {
    // Keep earpiece as default — CallScreen handles speaker toggle
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
      staysActiveInBackground: true,
      shouldDuckAndroid: false,
      playThroughEarpieceAndroid: true,
    });
  } catch (err) {
    console.warn('[callService] setCallAudioMode error:', err?.message);
  }
}

let meteredIceServers = null;

async function getIceServers() {
  if (!meteredIceServers) {
    // Start with Google STUN only as fallback — no unreliable public TURN
    const servers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ];
    try {
      // Fetch fresh TURN credentials from Metered (active account, $30 balance)
      const res = await fetch(METERED_TURN_URL);
      if (res.ok) {
        const data = await res.json();
        // Metered returns array directly or { iceServers: [...] }
        const iceList = Array.isArray(data) ? data : data?.iceServers;
        if (Array.isArray(iceList) && iceList.length > 0) {
          servers.push(...iceList);
        }
      }
    } catch (_) {}
    meteredIceServers = servers;
  }
  return meteredIceServers;
}

let pc = null;
let localStream = null;
let remoteStream = null;
let callUnsub = null;
let candUnsub = null;
let missedTimer = null;

function serializeCandidate(c) {
  return {
    candidate: c.candidate || '',
    sdpMid: c.sdpMid || '',
    sdpMLineIndex: c.sdpMLineIndex ?? 0,
    usernameFragment: c.usernameFragment || null,
  };
}

function writeCandidate(callId, uid, candidate) {
  addDoc(collection(db, 'calls', callId, 'candidates'), {
    from: uid,
    candidate: serializeCandidate(candidate),
  }).catch(() => {});
}

function listenForCandidates(callId, uid, peer) {
  return onSnapshot(collection(db, 'calls', callId, 'candidates'), snap => {
    snap.docChanges().forEach(ch => {
      if (ch.type === 'added') {
        const d = ch.doc.data();
        if (d.from !== uid && d.candidate) {
          peer.addIceCandidate(new RTCIceCandidate(d.candidate)).catch(() => {});
        }
      }
    });
  });
}

async function createPeer(callbacks) {
  const iceServers = await getIceServers();
  const peer = new RTCPeerConnection({ iceServers });
  peer.ontrack = e => {
    if (e.streams && e.streams[0]) {
      remoteStream = e.streams[0];
    } else if (e.track) {
      if (!remoteStream) {
        remoteStream = MediaStream ? new MediaStream([e.track]) : null;
      } else {
        try { remoteStream.addTrack(e.track); } catch (_) {}
      }
    }
    if (remoteStream) {
      remoteStream.getAudioTracks().forEach(t => { t.enabled = true; });
      callbacks.onRemoteStream?.(remoteStream);
    }
  };
  return peer;
}

async function acquireLocalStream(callType) {
  const stream = await mediaDevices.getUserMedia({
    audio: true,
    video: callType === 'video' ? { facingMode: 'user' } : false,
  });
  localStream = stream;
  stream.getAudioTracks().forEach(t => { t.enabled = true; });
  return stream;
}

// Acquire local media for the requested call type, downgrading a video call to
// audio-only when camera capture fails instead of throwing and killing the call.
async function acquireLocalStreamWithFallback(callType) {
  if (callType !== 'video') return acquireLocalStream(callType);
  try {
    return await acquireLocalStream('video');
  } catch (err) {
    console.warn('[callService] video capture failed — falling back to audio-only:', err?.message);
    return acquireLocalStream('voice');
  }
}

export async function startCall(callId, callerId, callerName, calleeId, callType, callbacks = {}) {
  meteredIceServers = null; // reset so fresh TURN credentials are fetched each call
  pc = await createPeer(callbacks);
  await setCallAudioMode();

  const requestedType = callType || 'voice';

  // Write the call doc and notify the callee BEFORE acquiring local media, so
  // a camera failure can never leave the receiver unaware of the call.
  await setDoc(doc(db, 'calls', callId), {
    callerId, callerName: callerName || callerId, calleeId,
    callType: requestedType,
    status: 'ringing',
    createdAt: serverTimestamp(),
  });

  // Send push notification to callee so their device rings even if app is background
  try {
    const calleeSnap = await getDoc(doc(db, 'users', calleeId));
    const calleeData = calleeSnap.data();
    // Prefer FCM token for direct V1 delivery (works when app is killed)
    const calleeToken = calleeData?.fcmToken || calleeData?.expoPushToken;
    if (calleeToken) {
      await sendCallPushNotification(
        calleeToken,
        requestedType === 'video' ? 'Incoming video call' : 'Incoming Call',
        `${callerName || 'Someone'} is calling you`,
        { type: 'incoming_call', callId, callerId, callerName, calleeId, callType: requestedType }
      );
    }
  } catch (_) {}

  // Acquire local media only after the callee is already ringing. A failed
  // video capture falls back to audio-only instead of aborting the call.
  const stream = await acquireLocalStreamWithFallback(requestedType);
  const effectiveType = stream.getVideoTracks().length > 0 ? requestedType : 'voice';
  callbacks.onLocalStream?.(stream);
  stream.getTracks().forEach(t => pc.addTrack(t, stream));

  // Buffer candidates until remote description is set
  const pendingCandidates = [];
  let remoteDescSet = false;

  // Set onicecandidate BEFORE createOffer so no candidates are lost
  pc.onicecandidate = e => {
    if (e.candidate) writeCandidate(callId, callerId, e.candidate);
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  // The offer is ready only now — attach it to the call doc the callee already sees.
  try {
    await updateDoc(doc(db, 'calls', callId), {
      callType: effectiveType,
      offer: { type: offer.type, sdp: offer.sdp },
    });
  } catch (_) {}

  // Listen for remote candidates — buffer them until answer arrives
  candUnsub = onSnapshot(collection(db, 'calls', callId, 'candidates'), snap => {
    snap.docChanges().forEach(ch => {
      if (ch.type === 'added') {
        const d = ch.doc.data();
        if (d.from !== callerId && d.candidate) {
          if (remoteDescSet && pc) {
            pc.addIceCandidate(new RTCIceCandidate(d.candidate)).catch(() => {});
          } else {
            pendingCandidates.push(d.candidate);
          }
        }
      }
    });
  });

  callUnsub = onSnapshot(doc(db, 'calls', callId), async snap => {
    const data = snap.data();
    if (!data) return;
    if (data.answer && pc && pc.signalingState === 'have-local-offer') {
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
        remoteDescSet = true;
        // Apply buffered candidates now that remote description is set
        for (const c of pendingCandidates) {
          pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        pendingCandidates.length = 0;
      } catch (_) {}
    }
    if (['ended', 'declined', 'missed'].includes(data.status)) {
      callbacks.onStateChange?.(data.status);
    }
  });

  missedTimer = setTimeout(async () => {
    try {
      const snap = await getDoc(doc(db, 'calls', callId));
      if (snap.data()?.status === 'ringing') {
        await updateDoc(doc(db, 'calls', callId), { status: 'missed', endedAt: serverTimestamp() });
        try {
          await addDoc(collection(db, 'missedCalls'), {
            callId,
            callerId,
            calleeId,
            callerName: callerName || callerId,
            callType: callType || 'voice',
            missedAt: serverTimestamp(),
            seenBy: [],
          });
        } catch (_) {}
      }
    } catch (_) {}
  }, 45000);

  return callId;
}

// The call doc is created (status 'ringing') before the caller has attached
// its WebRTC offer, so the callee can accept while the caller is still
// acquiring media. Wait briefly for the offer instead of failing fast.
async function waitForCallOffer(callId, timeoutMs = 10000) {
  const snap = await getDoc(doc(db, 'calls', callId));
  const data = snap.data();
  if (data?.offer) return data;

  return new Promise(resolve => {
    let unsub = () => {};
    const timer = setTimeout(() => { unsub(); resolve(null); }, timeoutMs);
    unsub = onSnapshot(doc(db, 'calls', callId), s => {
      const d = s.data();
      if (!d) return;
      if (d.offer || d.status !== 'ringing') {
        clearTimeout(timer);
        unsub();
        resolve(d.offer ? d : null);
      }
    }, () => {
      clearTimeout(timer);
      unsub();
      resolve(null);
    });
  });
}

export async function answerCall(callId, calleeId, callbacks = {}) {
  clearTimeout(missedTimer);

  const callSnap = await getDoc(doc(db, 'calls', callId));
  let callData = callSnap.data();
  if (!callData?.offer) {
    callData = await waitForCallOffer(callId);
  }
  if (!callData?.offer) throw new Error('Call offer not found');

  pc = await createPeer(callbacks);

  const stream = await acquireLocalStreamWithFallback(callData.callType);
  callbacks.onLocalStream?.(stream);
  stream.getTracks().forEach(t => pc.addTrack(t, stream));

  // Set onicecandidate BEFORE setRemoteDescription/createAnswer so no candidates are lost
  pc.onicecandidate = e => {
    if (e.candidate) writeCandidate(callId, calleeId, e.candidate);
  };

  await pc.setRemoteDescription(new RTCSessionDescription(callData.offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await setCallAudioMode();

  await updateDoc(doc(db, 'calls', callId), {
    answer: { type: answer.type, sdp: answer.sdp },
    status: 'active',
    answeredAt: serverTimestamp(),
  });

  // Now safe to apply remote candidates — remote description already set
  candUnsub = listenForCandidates(callId, calleeId, pc);

  callUnsub = onSnapshot(doc(db, 'calls', callId), snap => {
    const data = snap.data();
    if (data && ['ended', 'declined', 'missed'].includes(data.status)) {
      callbacks.onStateChange?.(data.status);
    }
  });
}

export async function declineCall(callId) {
  cleanupCall();
  try { await updateDoc(doc(db, 'calls', callId), { status: 'declined', endedAt: serverTimestamp() }); } catch (_) {}
}

export async function endCall(callId) {
  clearTimeout(missedTimer);
  cleanupCall();
  try { await updateDoc(doc(db, 'calls', callId), { status: 'ended', endedAt: serverTimestamp() }); } catch (_) {}
}

export function cleanupCall() {
  if (callUnsub) { callUnsub(); callUnsub = null; }
  if (candUnsub) { candUnsub(); candUnsub = null; }
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  if (pc) { pc.close(); pc = null; }
  remoteStream = null;
}

export function listenForIncomingCalls(uid, callback) {
  const { query, where, collection: col } = require('firebase/firestore');
  const q = query(col(db, 'calls'), where('calleeId', '==', uid), where('status', '==', 'ringing'));
  return onSnapshot(q, snap => {
    snap.docChanges().forEach(ch => {
      if (ch.type === 'added' || ch.type === 'modified') {
        const d = ch.doc.data();
        callback({ callId: ch.doc.id, ...d });
      }
    });
  }, () => {});
}

