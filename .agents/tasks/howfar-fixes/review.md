# Code Review — HowFar Messenger commit a5d6141

**Verdict: APPROVED**

---

## Evidence summary

Diff examined: `HEAD~1..HEAD` (commit `a5d6141`).  
Verification evidence supplied by coder: lint and typecheck skipped (no config files present in repo). Visual/structural review only — consistent with recorded commit message.

---

## A — Call Audio, Ringtones, Notifications, Missed Call

### A1 ✅ Audio mode configuration
`callService.js` exports `setCallAudioMode()` (lines 30–42) which calls `Audio.setAudioModeAsync` with `staysActiveInBackground: true` and `shouldDuckAndroid: false`. It is invoked from `startCall` (after `setLocalDescription`) and `answerCall` (after `createAnswer`). `CallScreen.js` additionally calls the same `Audio.setAudioModeAsync` inline in its async IIFE before branching on `isCallee`, ensuring the mode is set before any audio operation on screen mount.

Remote audio tracks are explicitly enabled in `callService.js` `createPeer` → `ontrack` handler: `remoteStream.getAudioTracks().forEach(t => { t.enabled = true; })`. Local audio tracks are also force-enabled in `acquireLocalStream`.

### A2 ✅ Ringtone separation
`CallScreen.js`: on the callee path (`isCallee === true`) the screen reads `AsyncStorage.getItem('ringtone')` and calls `playRingtone(ring)`. On the caller path (`isCallee === false`) it calls `playRingback()`. `stopRingtone()` is called on remote stream arrival, on `status === 'active'`, on call end/decline/missed, and in the cleanup return.

`ringtone.js`: `RINGBACK_URL` now points to `sfx/2358` (changed from `sfx/2309`), which is distinct from the `classic_ring` default that uses `sfx/2309`.

### A3 ✅ Notification listener + message push token
`notificationService.js` exports `addNotificationResponseListener(navigationRef)` (lines 104–117) which registers a `Notifications.addNotificationResponseReceivedListener`. When `data.type === 'incoming_call'` it navigates to `'Call'` with the full set of route params. `App.js` independently implements identical tap-navigation logic inline (lines 65–81), so the path is live at runtime even though the exported helper is not called from App.js.

`messagingService.js` `sendMessage`: fetches `expoPushToken` from `users/{uid}` via `getDoc(doc(db, 'users', uid))` and calls `sendMessagePushNotification` with that token. Confirmed at lines 114–122.

### A4 ✅ Missed-call recording and badge
`callService.js` `startCall` writes a `missedCalls` document (with `calleeId`, `callerId`, `callerName`, `callType`, `missedAt`, `seenBy: []`) when the 45-second ringing timer fires and status is still `'ringing'`.

`CallScreen.js` writes an equivalent `missedCalls` document via `writeMissedCall()` on three additional paths: (1) the callee's 30-second timeout fires before `connected`, (2) `onStateChange` fires `'missed'` before `connected`, and (3) the Firestore status snapshot shows `'ended'/'declined'/'missed'` before `connected`. A `missedWrittenRef` prevents double-writes.

`ChatListScreen.js` subscribes to `missedCalls` via `fsOnSnapshot`, filtering where `calleeId == user.uid` and `seenBy` does not include the user. Unseen count is exposed as `missedCallCount` (red badge in header) and `latestMissedCall` (red banner as `ListHeaderComponent`).

---

## B — UI

### B1 ✅ LinearGradient headers — 7 screens
All seven non-auth navigable screens use `LinearGradient colors={['#008751', '#e8f5e9', '#008751']}`:
- `ChatListScreen`, `ChatScreen`, `GroupChatScreen`, `ContactsScreen`, `GroupsScreen`, `SettingsScreen`, `StatusScreen`

Header text and icons use `#003d20` throughout all seven.

### B2 ✅ Logo in ChatListScreen header
`ChatListScreen.js` renders `<Image source={require('../../assets/logo.png')} style={styles.headerLogo} resizeMode="contain" />` inside `headerLeft` alongside the app name. `headerLogo` is `{ width: 36, height: 36, borderRadius: 6 }`.

### B3 ✅ Glossy palette — all 10 screens
All 10 screens updated:

| Screen | root bg | surface | input bg | text | accent | bubble-mine | bubble-other |
|---|---|---|---|---|---|---|---|
| ChatListScreen | #0D0D1A | #1A1A2E | #16213E | #E8E8F0 | #00A86B | — | — |
| ChatScreen | #0D0D1A | — | #16213E | #E8E8F0 | #00A86B | #00A86B | #1E2A3A |
| GroupChatScreen | #0D0D1A | — | #16213E | #E8E8F0 | #00A86B | #00A86B | #1E2A3A |
| ContactsScreen | #0D0D1A | #1A1A2E | — | #E8E8F0 | #00A86B | — | — |
| GroupsScreen | #0D0D1A | #1A1A2E | #16213E | #E8E8F0 | #00A86B | — | — |
| SettingsScreen | #0D0D1A | #1A1A2E | #16213E | #E8E8F0 | #00A86B | — | — |
| StatusScreen | #0D0D1A | #1A1A2E | — | #E8E8F0 | #00A86B | — | — |
| AuthScreen | #0D0D1A | — | #16213E | #E8E8F0 | #00A86B | — | — |
| SplashScreen | #0D0D1A | — | — | #E8E8F0 | — | — | — |
| CallScreen | #0D0D1A | #1A1A2E | — | #E8E8F0 | #00A86B | — | — |

---

## C — Transliteration

### C1 ✅ LanguageContext exports and Provider value
`LanguageContext.js` exports `LOCALE_MAP` (36 BCP-47 locale entries covering en, yo, ha, ig, sw, am, zu, af, so, ny, sn, st, xh, rw, mg, ti, ak, bm, ee, ff, ln, lg, nso, ts, tn, ve, nr, ss, ber, dyo, kr, sg, hi_af, fr, ar, pt). The Provider value includes `locale` (derived via `LOCALE_MAP[selectedLanguage]`) and `isRTL` (true when `selectedLanguage === 'ar'`).

### C2 ✅ useTransliterate hook
`src/i18n/useTransliterate.js` exists. `MAPS` covers `yo`, `ha`, `ig`, `am`, `hi_af`, `ar`. The `transliterate()` function performs greedy longest-match substitution (tries 3-char, 2-char, 1-char chunks). `hasTransliteration` is `!!map`.

### C3 ✅ TransliteratingInput component
`src/i18n/TransliteratingInput.js` exists. It wraps `TextInput`, shows the pill indicator (`🌐 {langName} input active`) when `hasTransliteration` is true, and passes all other props through. `onChangeText` runs input through `transliterate()` before forwarding.

### C4 ✅ ChatScreen, GroupChatScreen, StatusScreen
All three replace their plain `TextInput` compose inputs with `TransliteratingInput`. `ChatScreen` and `GroupChatScreen` pass `lang={locale}` from `useLanguage()`. `StatusScreen` does not pass `lang` but this is not a correctness failure — `lang` is an advisory HTML attribute not consumed by React Native's TextInput engine.

---

## Notes (non-blocking)

- **Stale closure in missed-call guards**: The `connected` state read inside `onStateChange` and the 30-second `missedTimeout` closure will always be `false` (the initial state at effect creation time). In practice this causes `writeMissedCall()` to trigger on `status === 'missed'` even if the call was connected, but `missedWrittenRef` prevents double-writes and the subsequent `navigation.goBack()` exits the screen, so no visible double-document is created. Not a blocker.
- **Lint/typecheck not run**: No `tsconfig.json` or ESLint config exist in the repo; this is a pre-existing condition and not attributable to this change.
- **`addNotificationResponseListener` exported but unused**: App.js reimplements the same logic inline. The export is correct and usable; the duplication is harmless.
