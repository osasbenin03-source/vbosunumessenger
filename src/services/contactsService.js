import { collection, query, where, getDocs, limit } from 'firebase/firestore';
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

// Build a phoneNumber -> saved contact name map from the device phone book.
// Cached after the first successful read.
let phonebookMapPromise = null;
async function getPhonebookMap() {
  const { status } = await ExpoContacts.getPermissionsAsync();
  if (status !== 'granted') {
    phonebookMapPromise = null;
    return {};
  }
  if (phonebookMapPromise) return phonebookMapPromise;

  phonebookMapPromise = (async () => {
    try {
      const { data } = await ExpoContacts.getContactsAsync({
        fields: [ExpoContacts.Fields.Name, ExpoContacts.Fields.PhoneNumbers],
      });
      const map = {};
      for (const contact of data || []) {
        if (!contact.name) continue;
        for (const pn of contact.phoneNumbers || []) {
          const normalized = normalizePhone(pn.number);
          if (normalized) map[normalized] = contact.name;
        }
      }
      return map;
    } catch (err) {
      phonebookMapPromise = null;
      console.warn('[contacts] phone book read failed:', err?.message);
      return {};
    }
  })();
  return phonebookMapPromise;
}

// Search ALL registered users by number - no phone book required
export async function searchByNumber(input, currentUid) {
  const normalized = normalizePhone(input);
  const results = new Map();
  const phonebook = await getPhonebookMap();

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
    const all = await getDocs(query(collection(db, 'publicProfiles'), limit(100)));
    all.forEach(d => {
      if (d.id !== currentUid && !results.has(d.id)) {
        const phone = d.data().phoneNumber || '';
        if (phone.replace(/\D/g, '').endsWith(last9)) {
          results.set(d.id, { uid: d.id, ...d.data() });
        }
      }
    });
  }

  // Attach phone book names where the contact is saved
  for (const r of results.values()) {
    if (r.phoneNumber && phonebook[r.phoneNumber]) {
      r.contactName = phonebook[r.phoneNumber];
    }
  }

  return [...results.values()];
}

// Search ALL registered users by display name (client-side filter,
// no Firestore composite index required) plus phone book names.
export async function searchByName(name, currentUid) {
  if (!name?.trim()) return [];
  const lower = name.trim().toLowerCase();
  const results = new Map();

  // Fetch registered users and filter client-side
  const snap = await getDocs(query(collection(db, 'publicProfiles'), limit(100)));
  const phonebook = await getPhonebookMap();

  snap.forEach(d => {
    if (d.id === currentUid) return;
    const data = d.data();
    const displayName = (data.displayName || '').toLowerCase();
    const phone = data.phoneNumber || '';
    const savedName = phonebook[phone] || '';
    // Match against the app display name OR the phone book name
    if (displayName.includes(lower) || savedName.toLowerCase().includes(lower)) {
      results.set(d.id, {
        uid: d.id,
        ...data,
        contactName: savedName || undefined,
      });
    }
  });

  // Phone book contacts whose name matches but are not registered yet are not
  // searchable here (no chat possible until they register).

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
