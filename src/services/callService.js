import {
  collection, doc, setDoc, updateDoc, addDoc,
  onSnapshot, serverTimestamp, getDoc,
} from 'firebase/firestore';
import { db } from '../config/firebase';

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  {
    urls: ['turn:openrelay.metered.live:80', 'turn:openrelay.metered.live:443', 'turns:openrelay.metered.live:443?transport=tcp'],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

let pc = null;
let localStream = null;
let remoteStream = null;
let callUnsub = null;
let candUnsub = null;
let missedTimer = null;

export async function startCall(callId, callerId, callerName, calleeId, callType, callbacks = {}) {
  pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

  localStream = await mediaDevices.getUserMedia({
    audio: true,
    video: callType === 'video' ? { facingMode: 'user' } : false,
  });
  callbacks.onLocalStream?.(localStream);
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

  pc.ontrack = e => {
    remoteStream = e.streams[0];
    callbacks.onRemoteStream?.(remoteStream);
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  await setDoc(doc(db, 'calls', callId), {
    callerId, callerName: callerName || callerId, calleeId,
    callType: callType || 'voice',
    status: 'ringing',
    offer: { type: offer.type, sdp: offer.sdp },
    createdAt: serverTimestamp(),
  });

  let callDocReady = false;
  const pending = [];

  const writeCand = c => addDoc(collection(db, 'calls', callId, 'candidates'), {
    from: callerId,
    candidate: { candidate: c.candidate || '', sdpMid: c.sdpMid || '', sdpMLineIndex: c.sdpMLineIndex ?? 0, usernameFragment: c.usernameFragment || null },
  }).catch(() => {});

  pc.onicecandidate = e => {
    if (e.candidate) {
      if (callDocReady) writeCand(e.candidate);
      else pending.push(e.candidate);
    }
  };

  callDocReady = true;
  pending.forEach(writeCand);

  callUnsub = onSnapshot(doc(db, 'calls', callId), async snap => {
    const data = snap.data();
    if (!data) return;
    if (data.answer && pc.signalingState === 'have-local-offer') {
      await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
    }
    if (['ended', 'declined', 'missed'].includes(data.status)) {
      callbacks.onStateChange?.(data.status);
    }
  });

  candUnsub = onSnapshot(collection(db, 'calls', callId, 'candidates'), snap => {
    snap.docChanges().forEach(ch => {
      if (ch.type === 'added') {
        const d = ch.doc.data();
        if (d.from !== callerId) {
          pc.addIceCandidate(new RTCIceCandidate(d.candidate)).catch(() => {});
        }
      }
    });
  });

  missedTimer = setTimeout(async () => {
    try {
      const snap = await getDoc(doc(db, 'calls', callId));
      if (snap.data()?.status === 'ringing') {
        await updateDoc(doc(db, 'calls', callId), { status: 'missed', endedAt: serverTimestamp() });
      }
    } catch (_) {}
  }, 45000);

  return callId;
}

export async function answerCall(callId, calleeId, callbacks = {}) {
  const callSnap = await getDoc(doc(db, 'calls', callId));
  const callData = callSnap.data();
  if (!callData?.offer) throw new Error('Call offer not found');

  pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

  localStream = await mediaDevices.getUserMedia({
    audio: true,
    video: callData.callType === 'video' ? { facingMode: 'user' } : false,
  });
  callbacks.onLocalStream?.(localStream);
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

  pc.ontrack = e => {
    remoteStream = e.streams[0];
    callbacks.onRemoteStream?.(remoteStream);
  };

  await pc.setRemoteDescription(new RTCSessionDescription(callData.offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);

  pc.onicecandidate = e => {
    if (e.candidate) {
      addDoc(collection(db, 'calls', callId, 'candidates'), {
        from: calleeId,
        candidate: { candidate: e.candidate.candidate || '', sdpMid: e.candidate.sdpMid || '', sdpMLineIndex: e.candidate.sdpMLineIndex ?? 0, usernameFragment: e.candidate.usernameFragment || null },
      }).catch(() => {});
    }
  };

  await updateDoc(doc(db, 'calls', callId), {
    answer: { type: answer.type, sdp: answer.sdp },
    status: 'active',
    answeredAt: serverTimestamp(),
  });

  candUnsub = onSnapshot(collection(db, 'calls', callId, 'candidates'), snap => {
    snap.docChanges().forEach(ch => {
      if (ch.type === 'added') {
        const d = ch.doc.data();
        if (d.from !== calleeId) {
          pc.addIceCandidate(new RTCIceCandidate(d.candidate)).catch(() => {});
        }
      }
    });
  });

  callUnsub = onSnapshot(doc(db, 'calls', callId), snap => {
    const data = snap.data();
    if (data && ['ended', 'declined', 'missed'].includes(data.status)) {
      callbacks.onStateChange?.(data.status);
    }
  });
}

export async function declineCall(callId) {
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
