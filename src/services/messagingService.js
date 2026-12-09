import {
  collection, doc, addDoc, getDoc, getDocs,
  query, where, orderBy, limit, onSnapshot,
  serverTimestamp, updateDoc, writeBatch, setDoc,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { sendPushNotification } from './notificationService';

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
    groupName: name,
    participants,
    createdBy: creatorUid,
    chatId: chatRef.id,
    createdAt: serverTimestamp(),
  });
  return chatRef.id;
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

export async function sendMessage(chatId, { senderId, text, type = 'text', mediaUrl = null, duration = null, replyTo = null, latitude = null, longitude = null, address = null }) {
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

  // Send push notifications to other participants
  try {
    const chatSnap = await getDoc(doc(db, 'chats', chatId));
    if (chatSnap.exists()) {
      const chatData = chatSnap.data();
      const participants = chatData.participants || [];
      const others = participants.filter(uid => uid !== senderId);
      for (const uid of others) {
        try {
          // Increment unread count
          await updateDoc(doc(db, 'chats', chatId), {
            [`unreadCounts.${uid}`]: (chatData.unreadCounts?.[uid] || 0) + 1,
          });
        } catch (_) {}
        try {
          const userSnap = await getDoc(doc(db, 'users', uid));
          const pushToken = userSnap.data()?.pushToken;
          if (pushToken) {
            const title = chatData.isGroup ? (chatData.groupName || 'Group') : 'New message';
            await sendPushNotification(pushToken, title, text || type);
          }
        } catch (_) {}
      }
    }
  } catch (_) {}

  return msgRef.id;
}

export function listenMessages(chatId, callback) {
  const q = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(50)
  );
  return onSnapshot(q, snap => {
    const msgs = snap.docs.map(d => ({ id: d.id, ...d.data() })).reverse();
    callback(msgs);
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

export async function markAsRead(chatId, uid) {
  try {
    await updateDoc(doc(db, 'chats', chatId), {
      [`unreadCounts.${uid}`]: 0,
    });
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
