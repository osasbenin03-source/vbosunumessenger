import {
  collection, doc, addDoc, getDoc, getDocs,
  query, where, orderBy, limit, onSnapshot,
  serverTimestamp, updateDoc, writeBatch, setDoc, arrayUnion,
} from 'firebase/firestore';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { db } from '../config/firebase';
import { sendPushNotification, sendMessagePushNotification } from './notificationService';

// ── Offline queue helpers ─────────────────────────────────────────────────

async function isOnline() {
  try {
    const r = await fetch('https://www.google.com/generate_204', { method: 'HEAD', cache: 'no-store' });
    return r.status === 204;
  } catch (_) { return false; }
}

async function loadPendingMessages() {
  try {
    const raw = await AsyncStorage.getItem('pendingMessages');
    return raw ? JSON.parse(raw) : [];
  } catch (_) { return []; }
}

async function savePendingMessages(msgs) {
  try {
    await AsyncStorage.setItem('pendingMessages', JSON.stringify(msgs));
  } catch (_) {}
}

export async function flushPendingMessages() {
  const pending = await loadPendingMessages();
  if (!pending.length) return;
  const sent = [];
  for (const item of pending) {
    try {
      await _sendMessageDirect(item.chatId, item.payload);
      sent.push(item);
    } catch (_) {
      break; // stop on first failure; keep remainder queued
    }
  }
  if (sent.length > 0) {
    const remaining = pending.filter(p => !sent.includes(p));
    await savePendingMessages(remaining);
  }
}

// Listen for foreground transitions and flush the queue when back online.
AppState.addEventListener('change', async (state) => {
  if (state === 'active') {
    const online = await isOnline();
    if (online) flushPendingMessages().catch(() => {});
  }
});

export async function createGroup(name, memberUids, creatorUid) {
  const participants = [creatorUid, ...memberUids.filter(u => u !== creatorUid)];
  const chatRef = await addDoc(collection(db, 'chats'), {
    isGroup: true,
    groupName: name,
    participants,
    createdBy: creatorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    lastMessage: null,
    unreadCounts: {},
  });
  await setDoc(doc(db, 'groups', chatRef.id), {
    name,
    members: participants,
    admins: [creatorUid],
    createdAt: serverTimestamp(),
  });
  return chatRef.id;
}

// Look up display names for a list of uids from publicProfiles/{uid}.
// Returns a map { uid: displayName }. Callers should cache the result.
export async function getParticipantNames(uids) {
  const names = {};
  await Promise.all((uids || []).map(async uid => {
    try {
      const snap = await getDoc(doc(db, 'publicProfiles', uid));
      if (snap.exists()) names[uid] = snap.data().displayName || 'Unknown';
    } catch (_) {}
  }));
  return names;
}

export async function getOrCreateChat(uid1, uid2) {
  // Look for existing chat
  const q = query(
    collection(db, 'chats'),
    where('participants', 'array-contains', uid1)
  );
  const snap = await getDocs(q);
  const existing = snap.docs.find(d => {
    const p = d.data().participants || [];
    return !d.data().isGroup && p.includes(uid2);
  });
  if (existing) return existing.id;

  // Create new chat
  const ref = await addDoc(collection(db, 'chats'), {
    participants: [uid1, uid2],
    isGroup: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    lastMessage: null,
    unreadCounts: {},
  });
  return ref.id;
}

// Internal: actually write to Firestore. Used directly and by flush.
async function _sendMessageDirect(chatId, payload) {
  const {
    senderId,
    text,
    type = 'text',
    mediaUrl = null,
    duration = null,
    replyTo = null,
    latitude = null,
    longitude = null,
    address = null,
    fileName = null,
    fileSize = null,
    mimeType = null,
    viewOnce = false,
    forwarded = false,
    gifUrl = null,
    question = null,
    options = null,
  } = payload;

  const batch = writeBatch(db);

  const msgRef = doc(collection(db, 'chats', chatId, 'messages'));
  const msgData = {
    senderId,
    text: text || '',
    type,
    mediaUrl,
    duration,
    replyTo,
    latitude,
    longitude,
    address,
    fileName,
    fileSize,
    mimeType,
    viewOnce: viewOnce || false,
    forwarded: forwarded || false,
    gifUrl,
    question,
    options,
    readBy: [senderId],
    createdAt: serverTimestamp(),
  };
  batch.set(msgRef, msgData);

  batch.update(doc(db, 'chats', chatId), {
    lastMessage: {
      text: text || type,
      type,
      senderId,
      createdAt: new Date(),
    },
    updatedAt: serverTimestamp(),
  });

  await batch.commit();

  // Push notifications
  try {
    const chatSnap = await getDoc(doc(db, 'chats', chatId));
    if (chatSnap.exists()) {
      const chatData = chatSnap.data();
      const participants = chatData.participants || [];
      const others = participants.filter(uid => uid !== senderId);
      for (const uid of others) {
        try {
          await updateDoc(doc(db, 'chats', chatId), {
            [`unreadCounts.${uid}`]: (chatData.unreadCounts?.[uid] || 0) + 1,
          });
        } catch (_) {}
        try {
          const userSnap = await getDoc(doc(db, 'users', uid));
          const pushToken = userSnap.data()?.fcmToken || userSnap.data()?.expoPushToken;
          if (pushToken) {
            let senderName = 'New message';
            try {
              const profileSnap = await getDoc(doc(db, 'publicProfiles', senderId));
              if (profileSnap.exists()) {
                senderName = profileSnap.data().displayName || senderName;
              }
            } catch (_) {}
            const notifTitle = chatData.isGroup
              ? (chatData.groupName || 'Group')
              : senderName;
            await sendMessagePushNotification(pushToken, notifTitle, text || type, {
              type: 'message',
              chatId,
              chatName: chatData.isGroup ? (chatData.groupName || 'Group') : 'Chat',
              senderId,
              groupName: chatData.isGroup ? (chatData.groupName || null) : null,
            });
          }
        } catch (_) {}
      }
    }
  } catch (_) {}

  return msgRef.id;
}

export async function sendMessage(chatId, {
  senderId,
  text,
  type = 'text',
  mediaUrl = null,
  duration = null,
  replyTo = null,
  latitude = null,
  longitude = null,
  address = null,
  fileName = null,
  fileSize = null,
  mimeType = null,
  viewOnce = false,
  forwarded = false,
  gifUrl = null,
  question = null,
  options = null,
}) {
  const payload = {
    senderId, text, type, mediaUrl, duration, replyTo,
    latitude, longitude, address, fileName, fileSize, mimeType,
    viewOnce, forwarded, gifUrl, question, options,
  };

  const online = await isOnline();
  if (!online) {
    const pending = await loadPendingMessages();
    pending.push({ chatId, payload, queuedAt: Date.now() });
    await savePendingMessages(pending);
    return 'queued';
  }

  return _sendMessageDirect(chatId, payload);
}

// Expose so UI can query pending queue length for indicators.
export async function getPendingMessages() {
  return loadPendingMessages();
}


export function listenMessages(chatId, callback, currentUid = null) {
  const q = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(50)
  );
  return onSnapshot(q, snap => {
    const msgs = snap.docs.map(d => ({ id: d.id, ...d.data() })).reverse();
    callback(msgs);

    // Mark newly arrived messages from others as 'delivered'
    if (currentUid) {
      snap.docChanges().forEach(change => {
        if (change.type === 'added') {
          const data = change.doc.data();
          if (data.senderId !== currentUid && !(data.deliveredTo || []).includes(currentUid)) {
            updateDoc(change.doc.ref, { deliveredTo: arrayUnion(currentUid) }).catch(() => {});
          }
        }
      });
    }
  }, err => {
    console.warn('[messaging] listen error:', err?.message);
    callback([]);
  });
}

export function listenChatList(uid, callback) {
  const q = query(
    collection(db, 'chats'),
    where('participants', 'array-contains', uid),
    orderBy('updatedAt', 'desc')
  );
  return onSnapshot(q, snap => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, err => {
    console.warn('[chatlist] listen error:', err?.message);
    callback([]);
  });
}

// Add uid to deliveredTo on all messages sent by the other participant.
// Called when the receiver's app syncs the chat (chat list listener fires),
// so the sender sees a double grey tick before the chat is opened.
export async function markAsDelivered(chatId, uid) {
  try {
    const q = query(
      collection(db, 'chats', chatId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    const batch = writeBatch(db);
    let count = 0;
    snap.forEach(d => {
      const data = d.data();
      if (data.senderId !== uid && !(data.deliveredTo || []).includes(uid)) {
        batch.update(d.ref, { deliveredTo: arrayUnion(uid) });
        count++;
      }
    });
    if (count > 0) await batch.commit();
  } catch (_) {}
}

export async function markAsRead(chatId, uid) {
  try {
    // Reset unread count on the chat
    await updateDoc(doc(db, 'chats', chatId), {
      [`unreadCounts.${uid}`]: 0,
    });
    // Batch-update individual messages the user hasn't read yet
    const q = query(
      collection(db, 'chats', chatId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    const batch = writeBatch(db);
    let count = 0;
    snap.forEach(d => {
      const data = d.data();
      if (data.senderId !== uid && !(data.readBy || []).includes(uid)) {
        batch.update(d.ref, {
          readBy: arrayUnion(uid),
          deliveredTo: arrayUnion(uid),
        });
        count++;
      }
    });
    if (count > 0) await batch.commit();
  } catch (_) {}
}

export async function deleteMessage(chatId, msgId) {
  try {
    await updateDoc(doc(db, 'chats', chatId, 'messages', msgId), {
      deletedAt: serverTimestamp(),
      text: '',
    });
  } catch (_) {}
}
