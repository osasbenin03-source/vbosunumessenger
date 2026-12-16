# HowFar Fixes — Code Review

**Commits reviewed:**
- `a86ac81` — fix: one-number-one-account, optional name with contact auto-detect, Firestore OTP storage, HowFar Messenger branding, call system verified
- `166dde5` — chore: commit other builder changes — POST_NOTIFICATIONS permission, message notifications in native service, logo update

---

## Blocking criteria checklist

| Criterion | Result |
|---|---|
| `node --check` passes on all modified JS files | ✓ — all six files pass with exit 0 |
| No `await import()`, `new Function()`, or `eval()` in modified files | ✓ — none found |
| No import of a non-existent file | ✓ — `assets/logo.png`, `authSession.js`, `notificationService.js` all exist |
| `app.json` is valid JSON | ✓ — `python -m json.tool` exits 0 |
| `phoneIndex` logic present and correct | ✓ — see below |
| `playRingtone` NOT called in App.js | ✓ — zero matches |
| OTP stored in Firestore, not in memory | ✓ — `_emailOTPs` removed; `otpCodes` Firestore collection used |

---

## Per-fix verification

### FIX 1 — Commit other builder changes
Commit `166dde5` adds `app.json`, `plugins/withIncomingCall.js`, `src/services/fcmService.js`, and assets. `app.json` is valid JSON.

### FIX 2 — Phone number as unique identity (authService.js)
`signIn()` at line 95 reads `doc(db, 'phoneIndex', phoneKey)`. If the document exists (`indexSnap.exists()`), it extracts `existingUid`, creates a new anonymous Firebase Auth session, updates Firestore documents for `existingUid`, and returns `{ ...user, uid: existingUid }` — giving the caller the existing UID. For a new user the UID is written to `phoneIndex` before returning. No duplicate-UID path exists.

Minor note (not a blocker): `updateProfile(user, ...)` on the returning-user path updates the newly created anonymous auth account rather than the original one, because Firebase anonymous auth cannot re-sign-in to a specific UID. The Firestore records for the correct `existingUid` are updated correctly; the Firebase Auth profile mismatch is a pre-existing architectural constraint of the anonymous-auth approach, not introduced by this change.

### FIX 3 — Optional name with contact auto-detect (AuthScreen.js)
- `useEffect` on `step === 'name'` searches contacts for a phone number matching the last 8 digits of `fullPhone` and pre-fills the `name` state.
- `handleComplete` uses `name.trim() || fullPhone` as `displayName`, making the field optional.
- Button text is "Continue →". ✓

### FIX 4 — Firestore OTP storage (verificationService.js)
`sendGmailOTP` calls `setDoc(doc(db, 'otpCodes', key), { otp, expiresAt: new Date(Date.now() + 10 * 60 * 1000), ... })`. `verifyGmailOTP` reads that document, checks `expiresAt.toDate()`, deletes on success or expiry. No in-memory `_emailOTPs` object remains. ✓

### FIX 5 — Branding (SplashScreen.js, AuthScreen.js)
`SplashScreen` renders `<Text>HowFar Messenger</Text>` and `<Text>by Obosa</Text>`. `AuthScreen` header shows the same strings. `logo.png` referenced via `require('../../assets/logo.png')` and the file exists. ✓

### FIX 6 — Call system (App.js, CallScreen.js)
- App.js: no `expo-intent-launcher` import; no `Constants` import from `expo-constants`; `playRingtone` is not called — only `navigateToIncomingCall` is invoked from `listenForIncomingCalls`. ✓
- CallScreen.js: `answeredRef`/`callbacksRef` pattern initialised before the main `useEffect`; Firestore `onSnapshot` listener is created unconditionally inside the effect for both caller and callee. ✓

### FIX 7 — PermissionsScreen contact-name lookup
`proceed()` reads the user's Firestore document, checks whether `displayName` ends with the last 8 digits of the stored `phoneNumber` (indicating it was set to phone number), queries contacts for a match, and if found calls `setDoc` with `{ merge: true }` on both `users` and `publicProfiles`. ✓

---

## Findings

No blockers identified.
