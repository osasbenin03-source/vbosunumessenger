import { collection, query, where, getDocs, orderBy, startAt, endAt } from 'firebase/firestore';
import * as ExpoContacts from 'expo-contacts';
import { parsePhoneNumber } from 'libphonenumber-js';
import { db } from '../config/firebase';

export function normalizePhone(raw) {
  if (!raw) return null;
  try {
    const cleaned = raw.replace(/[\s\-().]/g, '');
    if (cleaned.startsWith('+')) {
      const parsed = parsePhoneNumber(cleaned);
      return parsed?.isValid() ? parsed.format('E.164') : cleaned;
    }
    const withNG = parsePhoneNumber(cleaned, 'NG');
    if (withNG?.isValid()) return withNG.format('E.164');
    const withIN = parsePhoneNumber(cleaned, 'IN');
    if (withIN?.isValid()) return withIN.format('E.164');
    return null;
  } catch (_) {
    return null;
  }
}

// Search ALL registered users by number - no phone book required
export async function searchByNumber(input, currentUid) {
  const normalized = normalizePhone(input);
  const results = new Map();

  // Exact match
  if (normalized) {
    const q = query(collection(db, 'publicProfiles'), where('phoneNumber', '==', normalized));
    const snap = await getDocs(q);
    snap.forEach(d => {
      if (d.id !== currentUid) results.set(d.id, { uid: d.id, ...d.data() });
    });
  }

  // Last 9 digits fallback
  const digits = input.replace(/\D/g, '');
  if (digits.length >= 7) {
    const last9 = digits.slice(-9);
    const all = await getDocs(collection(db, 'publicProfiles'));
    all.forEach(d => {
      if (d.id !== currentUid && !results.has(d.id)) {
        const phone = d.data().phoneNumber || '';
        if (phone.replace(/\D/g, '').endsWith(last9)) {
          results.set(d.id, { uid: d.id, ...d.data() });
        }
      }
    });
  }

  return [...results.values()];
}

// Search ALL registered users by display name
export async function searchByName(name, currentUid) {
  if (!name?.trim()) return [];
  const lower = name.trim().toLowerCase();
  const results = new Map();

  // Firebase prefix search
  const q = query(
    collection(db, 'publicProfiles'),
    orderBy('displayName'),
    startAt(name.trim()),
    endAt(name.trim() + '\uf8ff')
  );
  const snap = await getDocs(q);
  snap.forEach(d => {
    if (d.id !== currentUid) results.set(d.id, { uid: d.id, ...d.data() });
  });

  // Also check phone book - if user has a contact with this name, find their number in Firebase
  try {
    const { status } = await ExpoContacts.getPermissionsAsync();
    if (status === 'granted') {
      const { data } = await ExpoContacts.getContactsAsync({
        fields: [ExpoContacts.Fields.Name, ExpoContacts.Fields.PhoneNumbers],
      });
      const matchingContacts = data.filter(c =>
        c.name?.toLowerCase().includes(lower)
      );
      for (const contact of matchingContacts) {
        for (const pn of contact.phoneNumbers || []) {
          const normalized = normalizePhone(pn.number);
          if (normalized) {
            const q2 = query(collection(db, 'publicProfiles'), where('phoneNumber', '==', normalized));
            const snap2 = await getDocs(q2);
            snap2.forEach(d => {
              if (d.id !== currentUid && !results.has(d.id)) {
                // Use the contact's saved name, not the app display name
                results.set(d.id, {
                  uid: d.id,
                  ...d.data(),
                  displayName: contact.name || d.data().displayName,
                  contactName: contact.name,
                });
              }
            });
          }
        }
      }
    }
  } catch (_) {}

  return [...results.values()];
}

// Combined search - tries number first, then name
export async function searchContacts(input, currentUid) {
  if (!input?.trim()) return [];
  const isNumber = /^[+\d\s\-().]{3,}$/.test(input.trim());
  if (isNumber) {
    return searchByNumber(input, currentUid);
  }
  return searchByName(input, currentUid);
}
