# Tone management implementation notes

## Review-fix pass (second iteration)

All findings from `.agents/tasks/tones/review.json` (verdict CHANGES_REQUESTED) were addressed:

1. **Upload routed through the voice-note path** — `TonePickerScreen.handleUploadTone` now
   calls `uploadMedia(uri, 'document', 'tones', name)`. In `mediaService` (untouched) the
   `'document'` type selects Telegram `sendDocument`, which preserves the original bytes and
   MIME instead of forcing `sendVoice`/`audio/ogg`, so mp3/m4a/wav ringtones survive the
   round trip and stay playable in expo-av on both platforms. `getExtension` still derives
   the real extension from the picked file name.
2. **Device-default call ring silent in-app** — `playRingtone(SYSTEM_DEFAULT)` in
   `src/services/ringtone.js` now runs the background-audio configuration
   (`playSystemDefaultRingtone`, `staysActiveInBackground: true`) and then falls through to
   the bundled `classic_ring` looping sound, so the callee's in-app `CallScreen` rings for
   the whole incoming-call window. Background/killed-app ringing continues to be covered by
   the `calls` Android channel's `sound: 'default'`. `useSystemRingtone` /
   `getSystemRingtoneUri` behaviour is unchanged (notification tier still defers to the OS
   default sound).
3. **Foreground double sound** — the `setNotificationHandler` callback is now async and sets
   `shouldPlaySound: await shouldPlayDefaultNotificationSound()`, which returns true only
   when `notification_tone` is unset or `__system_default__`. With a custom or `silent`
   selection the handler stays quiet while the received-notification listener plays the
   user's tone. The local-notification fallback in `sendMessagePushNotification` also omits
   `sound: 'default'` and calls `playNotificationTone()` instead for non-default tiers.
4. **Dangling selection after delete** — `handleDeleteTone` compares the deleted tone
   against both the in-screen `selected` state and the stored AsyncStorage value (by URL
   and by `usertone:<docId>` reference) and, on a match, immediately rewrites the stored
   `ringtone`/`notification_tone` key to `'__system_default__'` and removes its `_name`
   sibling, so leaving via the back arrow can no longer strand a dead selection.
5. **Legacy `notificationTone` key shown but never played** — `SettingsScreen.loadToneSelections`
   migrates the legacy value into `notification_tone` (and removes the legacy key) on read,
   and `notificationService.storedNotificationTone()` applies the same fallback at playback,
   so the displayed choice and the audible tone agree for upgraded users.
6. **Bot token persisted in tone URLs** — mitigated within the permitted file set: uploaded
   tones are now stored in AsyncStorage as `usertone:<docId>` references (exported
   `USER_TONE_PREFIX`), never as Telegram download URLs, and `ringtone.js` resolves the URL
   from the owner-scoped Firestore document in memory at play time
   (`resolveToneUrl`). No credential-bearing URL is persisted locally anymore. The
   `userTones/{uid}/tones` documents still keep the `url` field required by the brief
   because `mediaService.js` (out of scope) offers no token-free resolver; switching the doc
   to store the Telegram `file_id`/`file_path` and resolving the URL at play time is the
   remaining follow-up and needs a small additive export in `mediaService.js`.
7. **Rules deploy** — informational: `firestore.rules` carries the owner-only `userTones`
   rule verbatim; it must be re-deployed (`firebase deploy --only firestore:rules`) before
   the picker's reads/writes succeed. Untracked workflow artifacts elsewhere in the tree
   were left untouched.

## What was built

Three-tier tone management for HowFar Messenger:

1. Device/system default — `SYSTEM_DEFAULT` sentinel (`'__system_default__'`) stored in
   AsyncStorage (`ringtone` for calls, `notification_tone` for messages). `playRingtone`
   routes this through `useSystemRingtone`/`playSystemDefaultRingtone`, which configures
   expo-av background playback (`staysActiveInBackground: true`, the SDK 50 equivalent of
   `shouldPlayInBackground`) and otherwise defers to the platform's default sound behaviour
   (expo-notifications channels keep `sound: 'default'`). `getSystemRingtoneUri()` returns
   null, as specified.
2. Built-in tones — the existing `RINGTONE_OPTIONS` plus the notification list, now exported
   from `src/services/ringtone.js` as `NOTIFICATION_TONE_OPTIONS`.
3. User-uploaded tones — `src/screens/TonePickerScreen.js` picks an audio file with
   expo-document-picker (`type: 'audio/*'`), uploads via `mediaService.uploadMedia(uri,
   'document', 'tones', name)` (Telegram `sendDocument`, original bytes preserved), and
   stores `{ name, url, createdAt }` in Firestore
   `userTones/{uid}/tones/{id}` (live `onSnapshot` list, per-row delete with confirm).

`playRingtone()` now additionally accepts the sentinel, `usertone:<docId>` references and
`https://` custom URLs while keeping its previous behaviour for built-in keys and
`'silent'`; `playToneOnce()` plays any stored selection once (notification tones/previews),
resolving uploaded-tone references from Firestore in memory. `toneLabelFor()` maps any
stored value to a subtitle label. All previously existing ringtone.js functions are preserved
(`useSystemRingtone` is exported as an alias of the internal `playSystemDefaultRingtone`
only so lint's hook-name rule stays satisfied).

`src/services/notificationService.js` gains `playNotificationTone()`: reads
`notification_tone` from AsyncStorage; unset or `__system_default__` → do nothing extra
(OS/expo-notifications default sound), built-in key or custom `https://` URL → play via
ringtone.js/expo-av. It is invoked from the foreground received-notification listener for
`type === 'message'` notifications. Background/killed-app push payloads still carry the OS
default sound because `fcmService.js` internals are out of scope per the brief.

`src/screens/SettingsScreen.js`: Ringtone and Notification tone rows now navigate to the
`TonePicker` stack screen with `mode: 'ringtone' | 'notification'`; each row's subtitle shows
the current selection (uploaded tone name from the `ringtone_name` /
`notification_tone_name` keys, else the built-in label / "Device default"). The old in-screen
tone modal pickers and their preview code were removed. The legacy `notificationTone`
AsyncStorage key is migrated into `notification_tone` (and removed) during
`loadToneSelections`. A `focus` listener refreshes the subtitles when returning from the
picker.

`src/navigation/AppNavigator.js`: registered `TonePicker` as a stack screen reachable from
Settings (inside `MainStack`).

`firestore.rules`: added owner-only rules for `match /userTones/{uid}/tones/{toneId}`.

Known limitation (documented for review): expo-av on SDK 50 cannot read the OS ringtone
picker's URI, so the "device default" tier means "platform default sound behaviour"
(expo-notifications channel default plus expo-av default playback config) rather than
literally loading the user's chosen system ringtone file.

## Commands run and results

Review-fix pass (this iteration):

- `npx expo lint` → failed again for the same pre-existing reason: Expo SDK 50 CLI has no
  `lint` subcommand and parsed "lint" as a project root (`Invalid project root: ...\lint`,
  exit code 1).
- `node -e` TypeScript capability probe → `tsconfig: false`, zero `.ts`/`.tsx` files under
  `src/`, so `npx tsc --noEmit` does not apply to this JavaScript-only project.
- `npx eslint --no-eslintrc --config node_modules/eslint-config-expo/default.js <changed files>`
  (TonePickerScreen.js, SettingsScreen.js, ringtone.js, notificationService.js,
  AppNavigator.js) → 2 errors + 5 warnings, all pre-existing and identical in kind to the
  first iteration's baseline: `no-undef` on `setInterval`/`clearInterval` inside
  `ringtone.js`'s untouched `playRingback`, and the five SettingsScreen warnings
  (`phoneNumber` unused, exhaustive-deps, three unused `err` catch params). No finding
  introduced by this pass.

First iteration (recorded for continuity):

- `npx expo lint` → failed: Expo SDK 50 CLI has no `lint` subcommand; it parsed "lint" as a
  project root and exited with `Invalid project root: D:\wireless whatsapp\lint` (exit code 1).
- `npx eslint --no-eslintrc --config node_modules/eslint-config-expo/default.js <changed files>`
  → exit code 1 due to two pre-existing `no-undef` errors in
  `src/services/ringtone.js` (`setInterval`/`clearInterval` in `playRingback`, code untouched
  by this change) plus five pre-existing SettingsScreen warnings (`phoneNumber` unused,
  exhaustive-deps, three unused `err` catch params).
- Baseline lint of untouched files (`src/screens/CallScreen.js`, `src/utils/ringtone.js`) →
  same class of `no-undef` errors (`setTimeout`/`setInterval`/`clearInterval`) and unused-var /
  exhaustive-deps warnings, confirming those findings are project-wide and pre-existing
  (the repo has no ESLint config file; the bundled `eslint-config-expo/default.js` was used).
- `npx tsc --noEmit` → not run: the project is JavaScript-only (no `tsconfig.json`, no `.ts`
  entry points), so it is not TypeScript-capable.

## Files changed

- `src/services/ringtone.js`
- `src/services/notificationService.js`
- `src/screens/TonePickerScreen.js` (new)
- `src/screens/SettingsScreen.js`
- `src/navigation/AppNavigator.js`
- `firestore.rules`
- `.agents/tasks/tones/notes.md` (this file)

No npm packages were installed; no files outside the listed set were modified; nothing was
committed.
