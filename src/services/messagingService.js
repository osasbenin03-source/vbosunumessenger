import {
  collection, doc, addDoc, getDoc, getDocs,
  query, where, orderBy, limit, onSnapshot,
  serverTimestamp, updateDoc, writeBatch, setDoc, arrayUnion, arrayRemove,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { sendMessagePushNotification } from './notificationService';

export async function createGroup(name, memberUids, creatorUid) {
  const participants = [creatorUid, ...memberUids.filter(u => u !== creatorUid)];
  const chatRef = await addDoc(collection(db, 'chats'), {
    isGroup: true,
    groupName: name,
    participants,
    admins: [creatorUid],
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

export async function addGroupMember(chatId, uid) {
  await updateDoc(doc(db, 'chats', chatId), {
    participants: arrayUnion(uid),
  });
  await setDoc(doc(db, 'groups', chatId), {
    members: arrayUnion(uid),
  }, { merge: true });
}

export async function removeGroupMember(chatId, uid) {
  await updateDoc(doc(db, 'chats', chatId), {
    participants: arrayRemove(uid),
    admins: arrayRemove(uid),
  });
  await setDoc(doc(db, 'groups', chatId), {
    members: arrayRemove(uid),
    admins: arrayRemove(uid),
  }, { merge: true });
}

export async function makeGroupAdmin(chatId, uid) {
  await updateDoc(doc(db, 'chats', chatId), {
    admins: arrayUnion(uid),
  });
  await setDoc(doc(db, 'groups', chatId), {
    admins: arrayUnion(uid),
  }, { merge: true });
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
  gifUrl = null,
  question = null,
  options = null,
}) {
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
          // Prefer FCM token for direct V1 delivery (works when app is killed)
          const pushToken = userSnap.data()?.fcmToken;
          if (pushToken) {
            // Fetch sender display name for the notification title
            let senderName = 'New message';
            try {
              const profileSnap = await getDoc(doc(db, 'publicProfiles', senderId));
              if (profileSnap.exists()) {
                senderName = profileSnap.data().displayName || senderName;
              }
            } catch (_) {}
            // For group chats, prefix with group name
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
