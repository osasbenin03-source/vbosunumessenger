# Code Review — HowFar Messenger fixes (commit 5eb98fc vs base 3875648)

**Verdict: APPROVED**

---

## Evidence basis

Full diff read from tool output file. Current source files read directly for `ringtone.js`, `CallScreen.js`, `notificationService.js`, `App.js`, `TransliteratingInput.js`, `useTransliterate.js`, `UnicodeText.js`, `ChatScreen.js` (diff), `GroupChatScreen.js` (diff). No test suites re-run per instructions.

---

## FIX 1 — CallScreen.js: stopRingtone() in three places

**PRESENT and correct.**

- `onRemoteStream` callback (CallScreen.js ~line 128): `stopRingtone()` called before `setConnected(true)`. ✅
- Firestore `onSnapshot` when `status === 'active'` (~line 193): `stopRingtone()` called explicitly. ✅  
- Top of `connected` useEffect (~line 214): `stopRingtone()` called as safety guard on `connected` becoming true. ✅

The ordering fix (`stopRingtone()` before `setConnected(true)`) in `onRemoteStream` ensures the interval and sound are cleared before the UI transitions, eliminating the race where the ringtone continued after the call connected.

---

## FIX 2 — ringtone.js: playRingback() cadence

**PRESENT and correct.**

`_ringbackInterval` module-level variable declared. `playRingback()` creates a `playOnce` closure with a `playing` guard, plays immediately, then schedules `setInterval(playOnce, 3200)`. Each `playOnce` uses `isLooping: false` and unloads the sound when `didJustFinish`. `stopRingtone()` clears `_ringbackInterval` before stopping `_sound`.

The 3200ms cadence (play ~1.2s + 2s silence) matches the stated requirement.

Note: `RINGBACK_URL` and the hardcoded URI inside `playOnce` both point to the same sfx/2309 URL — the same as `classic_ring`. The ringback and callee ringtone are therefore the same audio clip, differentiated only by routing (earpiece vs speaker) and cadence. This does not break any stated requirement (the requirement was cadence, not a distinct clip), so it is not a blocker.

---

## FIX 3 — notificationService.js: Android channels + payload flags

**PRESENT and correct.**

`registerForPushNotifications` creates channel `calls` with `AndroidImportance.MAX` and channel `default` with `AndroidImportance.HIGH` on `Platform.OS === 'android'`. `sendPushNotification` payload includes `_contentAvailable: true`, `_displayInForeground: true`. Priority changed from `'high'/'default'` to `'high'/'normal'` (Expo push API accepted values). Badge set for `default` channel.

---

## FIX 4 — App.js: direct navigation + per-tone ringtone + one-time permissions; CallScreen.js: PanResponder buttons

**PRESENT and correct.**

**App.js:**
- `listenForIncomingCalls` callback navigates directly via `navigationRef.current.navigate('Call', {...})` without Alert. ✅
- `playRingtone` reads `AsyncStorage.getItem('ringtone')` before playing in both the Firestore listener and `foregroundListener`. ✅
- `requestAllPermissions()` runs once on first launch gated by `AsyncStorage.getItem('permissionsRequested')`. ✅

**CallScreen.js:**
- `PanResponder` created in `panRef.current` guard. Swipe right (dx > 50) → `handleAnswer()`, swipe left (dx < -50) → `handleEnd()`. ✅
- `handleAnswer()` calls `stopRingtone()` and `setConnected(true)`. ✅
- Green answer button (`answerBtn` style: `backgroundColor: '#00A86B'`) and red decline button (`declineBtn` style: `backgroundColor: '#c62828'`) rendered when `isCallee && !connected`. ✅
- Swipe hint text: `'← Decline   Answer →'` rendered above buttons. ✅

One structural note: `handleAnswer()` only calls `stopRingtone()` and `setConnected(true)`. It does not call `answerCall()` from `callService`. The actual `answerCall()` is already in flight from the `useEffect` (called unconditionally when `isCallee` is true). This is the existing architecture and was not changed by this fix, so it is not a regression introduced by this commit.

---

## FIX 5 — Map URLs and geo: URI

**PRESENT and correct.**

**ChatScreen.js:**
- Map image URI: `https://staticmap.openstreetmap.de/staticmap.php?center=...&zoom=15&size=250x150&markers=...,red-pushpin`. ✅
- `Linking.openURL` uses `geo:${lat},${lon}?q=${lat},${lon}`. ✅

**GroupChatScreen.js:**
- Map image added to location message block (was absent before). Static map URI matches the same OSM pattern. ✅
- `Linking.openURL` already used `geo:` URI before this commit; diff confirms it remains. ✅
- `mapImage` style added to GroupChatScreen styles. ✅

---

## FIX 6 — Camera/gallery: check-then-request permissions; document picker type

**PRESENT and correct.**

**ChatScreen.js and GroupChatScreen.js:**

`handleImage`: calls `getMediaLibraryPermissionsAsync()` first; requests only if not granted. ✅  
`handleCamera`: calls `getCameraPermissionsAsync()` first; requests only if not granted. ✅  
`handleDocument`: `type: '*/*'` added to `DocumentPicker.getDocumentAsync()`. ✅  
`launchImageLibraryAsync` uses `mediaTypes: ['images', 'videos']` (array form, not deprecated enum). ✅  
`launchCameraAsync` uses `mediaTypes: ['images']`. ✅

---

## FIX 7 — TransliteratingInput.js: no wrapper View, no pill label

**PRESENT and correct.**

File confirmed: imports only `React` and `TextInput`. No `View`, `Text`, `StyleSheet`, `useLanguage`, or `translations` imports. Component returns a bare `<TextInput>` with `onChangeText` intercepted by `transliterate()`. Pill label and wrapper `View` removed. ✅

The companion `UnicodeText` component (`src/i18n/UnicodeText.js`) correctly wraps `Text` with RTL and font-family hints based on `selectedLanguage`, used in `ChatScreen` and `GroupChatScreen` for display text. This addresses the local language Unicode rendering requirement.

---

## FIX 8 — App.js: both playRingtone call sites read ringtone from AsyncStorage

**PRESENT and correct.**

Both call sites confirmed in `App.js`:
1. `listenForIncomingCalls` callback: reads `AsyncStorage.getItem('ringtone')` → passes `savedRingtone || 'classic_ring'` to `playRingtone`. ✅
2. `foregroundListener` (`addNotificationReceivedListener` callback): same pattern. ✅

---

## Non-blocking observations

- **ringback clip identical to classic_ring**: Both `RINGBACK_URL` and the hardcoded URI in `playOnce` resolve to sfx/2309. The cadence (setInterval) differentiates caller from callee experience. Not a blocker.
- **`handleAnswer()` does not call `answerCall()`**: The callee's WebRTC answer is already initiated in the `useEffect`. The button only manages UI state and ringtone. This is the existing design and not a regression.
- **`playing` flag in `playRingback` is closure-scoped**: It resets to `false` on each `playRingback()` call and is not shared across calls, which is correct.
- **`connected` stale closure in missed-call timeout**: The 30-second timeout in CallScreen reads `connected` from the closure at effect creation time (always `false`). In practice this means `writeMissedCall()` could fire even on a connected call if the timeout is not cleared. However, `missedWrittenRef` prevents double-writes and the call will have already navigated away if it were truly connected. Pre-existing pattern, not introduced by this commit.
