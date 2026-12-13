import {
  collection, doc, setDoc, updateDoc, addDoc, getDoc,
  onSnapshot, serverTimestamp, arrayUnion,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { sendCallPushNotification } from './notificationService';
import { Audio } from 'expo-av';

let WebRTC = {};
try {
  WebRTC = require('react-native-webrtc') || {};
} catch (_) {}

const RTCPeerConnection = WebRTC.RTCPeerConnection
  || (typeof window !== 'undefined' && window.RTCPeerConnection);
const RTCSessionDescription = WebRTC.RTCSessionDescription
  || (typeof window !== 'undefined' && window.RTCSessionDescription);
const RTCIceCandidate = WebRTC.RTCIceCandidate
  || (typeof window !== 'undefined' && window.RTCIceCandidate);
const mediaDevices = WebRTC.mediaDevices
  || (typeof navigator !== 'undefined' && navigator.mediaDevices);

let localStream = null;
const peers = new Map();
const unsubscribers = [];
let callUnsub = null;
let meteredIceServers = null;

async function getIceServers() {
  if (!meteredIceServers) {
    const servers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ];
    try {
      const res = await fetch(
        'https://9jamessenger.metered.live/api/v1/turn/credentials?apiKey=f0b49c4612253f873ff682834f93bd27be91'
      );
      if (res.ok) {
        const data = await res.json();
        const iceList = Array.isArray(data) ? data : data?.iceServers;
        if (Array.isArray(iceList) && iceList.length > 0) servers.push(...iceList);
      }
    } catch (_) {}
    meteredIceServers = servers;
  }
  return meteredIceServers;
}

function pairId(uid1, uid2) {
  return [uid1, uid2].sort().join('__');
}

function serializeCandidate(candidate) {
  return {
    candidate: candidate.candidate || '',
    sdpMid: candidate.sdpMid || '',
    sdpMLineIndex: candidate.sdpMLineIndex ?? 0,
    usernameFragment: candidate.usernameFragment || null,
  };
}

async function acquireLocalStream() {
  const stream = await mediaDevices.getUserMedia({ audio: true, video: false });
  localStream = stream;
  stream.getAudioTracks().forEach(track => { track.enabled = true; });
  return stream;
}

async function createPeerPair(callId, currentUid, otherUid, callbacks) {
  if (!RTCPeerConnection || !RTCSessionDescription || !RTCIceCandidate) {
    throw new Error('WebRTC is unavailable');
  }

  const id = pairId(currentUid, otherUid);
  if (peers.has(id)) return;

  const peer = new RTCPeerConnection({ iceServers: await getIceServers() });
  peers.set(id, peer);

  localStream?.getTracks().forEach(track => peer.addTrack(track, localStream));

  let remoteDescriptionSet = false;
  const pendingCandidates = [];
  const peerRef = doc(db, 'groupCalls', callId, 'peers', id);
  const candidatesRef = collection(db, 'groupCalls', callId, 'peers', id, 'candidates');

  peer.ontrack = event => {
    const stream = event.streams?.[0];
    if (stream) callbacks.onRemoteStream?.(otherUid, stream);
  };

  peer.onicecandidate = event => {
    if (event.candidate) {
      addDoc(candidatesRef, {
        from: currentUid,
        candidate: serializeCandidate(event.candidate),
      }).catch(() => {});
    }
  };

  const candidateUnsub = onSnapshot(candidatesRef, snap => {
    snap.docChanges().forEach(change => {
      if (change.type !== 'added') return;
      const data = change.doc.data();
      if (data.from === currentUid || !data.candidate) return;
      if (remoteDescriptionSet) {
        peer.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
      } else {
        pendingCandidates.push(data.candidate);
      }
    });
  });
  unsubscribers.push(candidateUnsub);

  const offerer = currentUid < otherUid;
  const peerUnsub = onSnapshot(peerRef, async snap => {
    if (!snap.exists()) return;
    const data = snap.data();
    try {
      if (offerer && data.answer && peer.signalingState === 'have-local-offer') {
        await peer.setRemoteDescription(new RTCSessionDescription(data.answer));
        remoteDescriptionSet = true;
        for (const candidate of pendingCandidates) {
          peer.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
        }
        pendingCandidates.length = 0;
      } else if (!offerer && data.offer && peer.signalingState === 'stable') {
        await peer.setRemoteDescription(new RTCSessionDescription(data.offer));
        remoteDescriptionSet = true;
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        await setDoc(peerRef, {
          answer: { type: answer.type, sdp: answer.sdp },
        }, { merge: true });
        for (const candidate of pendingCandidates) {
          peer.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
        }
        pendingCandidates.length = 0;
      }
    } catch (_) {}
  });
  unsubscribers.push(peerUnsub);

  if (offerer) {
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await setDoc(peerRef, {
      offerer: currentUid,
      offer: { type: offer.type, sdp: offer.sdp },
    }, { merge: true });
  }
}

async function connectAllPeers(callId, currentUid, participants, callbacks) {
  const others = participants.filter(uid => uid !== currentUid);
  await Promise.all(others.map(uid => createPeerPair(callId, currentUid, uid, callbacks)));
}

function listenForCallEnd(callId, callbacks) {
  callUnsub = onSnapshot(doc(db, 'groupCalls', callId), snap => {
    const status = snap.data()?.status;
    if (status === 'ended') callbacks.onStateChange?.('ended');
  });
  unsubscribers.push(callUnsub);
}

export async function startGroupCall(groupId, callerId, callerName, participants, callbacks = {}) {
  const callId = doc(collection(db, 'groupCalls')).id;
  const allParticipants = [...new Set([callerId, ...(participants || [])])];

  await setDoc(doc(db, 'groupCalls', callId), {
    groupId,
    callerId,
    callerName,
    participants: allParticipants,
    joined: [callerId],
    status: 'ringing',
    callType: 'voice',
    createdAt: serverTimestamp(),
  });

  const stream = await acquireLocalStream();
  callbacks.onLocalStream?.(stream);
  await connectAllPeers(callId, callerId, allParticipants, callbacks);
  listenForCallEnd(callId, callbacks);

  for (const uid of allParticipants.filter(id => id !== callerId)) {
    try {
      const userSnap = await getDoc(doc(db, 'users', uid));
      const token = userSnap.data()?.fcmToken;
      if (token) {
        await sendCallPushNotification(token, 'Incoming Group Call', `${callerName || 'Someone'} started a group call`, {
          type: 'group_call',
          callId,
          groupId,
          callerId,
          callerName,
          calleeId: uid,
          callType: 'voice',
          participants: JSON.stringify(allParticipants),
        });
      }
    } catch (_) {}
  }

  return callId;
}

export async function answerGroupCall(callId, currentUid, participants, callbacks = {}) {
  const stream = await acquireLocalStream();
  callbacks.onLocalStream?.(stream);
  await connectAllPeers(callId, currentUid, participants, callbacks);
  await updateDoc(doc(db, 'groupCalls', callId), {
    joined: arrayUnion(currentUid),
    status: 'active',
  });
  listenForCallEnd(callId, callbacks);
}

export async function endGroupCall(callId) {
  try {
    await updateDoc(doc(db, 'groupCalls', callId), {
      status: 'ended',
      endedAt: serverTimestamp(),
    });
  } catch (_) {}
  cleanupGroupCall();
}

export function toggleGroupCallMute(muted) {
  localStream?.getAudioTracks().forEach(track => { track.enabled = !muted; });
}

export function cleanupGroupCall() {
  unsubscribers.splice(0).forEach(unsub => {
    try { unsub(); } catch (_) {}
  });
  if (callUnsub) {
    try { callUnsub(); } catch (_) {}
    callUnsub = null;
  }
  peers.forEach(peer => {
    try { peer.close(); } catch (_) {}
  });
  peers.clear();
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }
}
