# Tone management, second pass: fixes verified, one foreground playback gap remains

This pass re-reviews the same uncommitted tone-management change after a fix iteration. Every finding from the first review was verified as addressed in code: uploads now route through the Telegram `sendDocument` branch, the device-default call ring falls back to a bundled looping ring, the notification handler's default sound is gated on the stored selection, deleting a selected tone rewrites the stored keys immediately, the legacy `notificationTone` key is migrated and honored at playback, and uploaded tones are stored locally as `usertone:<docId>` references instead of credential-bearing URLs. Scope also holds: only the six permitted paths changed, no package was added, every pre-existing `ringtone.js` export keeps its behavior, and the picker writes the existing `ringtone` and `notification_tone` keys.

**Watch for:** the foreground custom-notification-tone path is dead wiring — `notificationService.addNotificationReceivedListener`, the only caller of `playNotificationTone` from the notification pipeline, is exported but never registered anywhere in the app, while the gated handler now returns `shouldPlaySound: false` for custom selections. A user who picks a custom message tone and keeps the app open hears nothing when a message arrives.

**Verdict**: NEEDS_CHANGES

## High-level view

The selection contract settled into five stored shapes — the `__system_default__` sentinel, built-in ringtone or notification-tone keys, `silent`, `usertone:<docId>` references for uploads, and a legacy https passthrough — resolved centrally by `ringtone.js`, whose untouched callers (`CallScreen.js`, `src/utils/ringtone.js`) still read the same AsyncStorage keys and keep working for every legacy value.

The foreground message-tone pipeline now has two halves that don't meet: the handler half correctly suppresses the OS default sound when a custom tone is stored, but the playback half lives in a listener export that no app file registers. `App.js` owns the only live foreground listener and only navigates call notifications, and it is outside this change's permitted file set, so the suppression half currently stands alone and foreground message notifications with a custom tone are silent. The fix fits inside `notificationService.js`: play the tone from the handler callback itself, which receives the notification and can branch on `data.type === 'message'`.

`playToneOnce` begins by stopping the looping call ringtone, so once the foreground path is wired, a message arriving mid-ring will cut the incoming-call ring for the rest of the call window; the one-shot tone needs its own sound handle rather than borrowing the ringtone's. Two residual items stay open: the Telegram file URL persisted in each `userTones` Firestore document still embeds the bot token (mitigated to owner-only reads by the new rule and absent from local storage), and `firestore.rules` must be redeployed before the picker's reads and writes succeed.

<details>
<summary>Issues (5)</summary>

1. **Foreground custom tone never plays** — `addNotificationReceivedListener` is exported but registered nowhere; with a custom tone stored, the handler suppresses the OS default and no code path plays the custom tone for foreground message notifications. Play the tone from the `handleNotification` callback when `data.type === 'message'`, or self-register the listener at module scope in `notificationService.js`.
2. **Message tone stops the incoming-call ring** — `playToneOnce` opens with `stopRingtone()`, and `CallScreen` never restarts the loop, so message-tone playback during ringing silences the call ring for the rest of the window. Track the one-shot tone in its own sound handle instead of reusing the ringtone's.
3. **Sound gate is global, not message-scoped** — `shouldPlayDefaultNotificationSound` ignores notification type, so a custom message tone also silences the default sound of every other foreground notification (missed-call, generic). Scope the gate to `data.type === 'message'` inside the handler.
4. **Local fallback can double-fire the custom tone** — the FCM-failure fallback both calls `playNotificationTone()` directly and schedules a local notification carrying `type: 'message'`, so once issue 1 is fixed any foreground presentation of that local notification replays the tone audibly. Fire the direct call only when no presentation path will run, or key playback to presentation alone.
5. **Bot token persisted in Firestore tone docs** — `userTones/{uid}/tones` documents still store the `api.telegram.org/file/bot<token>/...` URL required by the brief. Owner-only rules limit exposure and AsyncStorage no longer persists it, but a follow-up storing the Telegram `file_id` and resolving the URL in memory needs a small additive export in the out-of-scope `mediaService.js`.

</details>

<details>
<summary>Details</summary>

### Prior findings: verification pass

Each first-pass concern was traced to its fix in the diff rather than taken from the notes. `handleUploadTone` now calls `uploadMedia(uri, 'document', 'tones', name)`, and `mediaService` maps `'document'` to `sendDocument` with `msg.document?.file_id` extraction, so original mp3/m4a/wav bytes survive the round trip. `playRingtone(SYSTEM_DEFAULT)` runs the background-audio configuration and then falls through to the bundled `classic_ring` loop with `staysActiveInBackground`, so the callee's in-app `CallScreen` rings through the incoming-call window; background ringing remains covered by the `calls` channel's default sound. The handler is now async and sets `shouldPlaySound: await shouldPlayDefaultNotificationSound()`, the local fallback omits `sound: 'default'` for non-default tiers, and it plays the stored tone directly instead. `handleDeleteTone` compares the deleted tone against both the on-screen selection and the stored key by URL and by `usertone:` reference and rewrites the stored key plus its `_name` sibling to the sentinel, so the back arrow can no longer strand a dead selection. Settings migrates the legacy `notificationTone` value into `notification_tone` on read and removes the legacy key, and `storedNotificationTone()` applies the same fallback at playback. AsyncStorage selections are stored as `usertone:<docId>` references resolved from the owner-scoped Firestore doc in memory at play time, so no credential-bearing URL is persisted locally.

### Foreground message tone: suppressed default with no replacement

The suppression half of the foreground pipeline is real and confirmed in `notificationService.js`. The playback half is not: repo-wide search shows `addNotificationReceivedListener` appears only at its definition and `playNotificationTone` is called only from inside that listener plus the local fallback branch of `sendMessagePushNotification`. `App.js` registers the app's only live `Notifications.addNotificationReceivedListener` and handles `data.type === 'incoming_call'` navigation only; it is outside this change's permitted file set. Net behavior, confirmed: with `notification_tone` holding a built-in key, a `usertone:` reference, or `silent`, a foreground message notification shows its alert and plays nothing. Only the device-default tier keeps its sound. The narrow live custom-tone path is the FCM-send-failure fallback, which plays the tone directly, but the normal foreground push path stays silent, which breaks the brief's tier contract for in-app message alerts. Because `handleNotification` receives the notification object, branching on `notification.request.content.data.type === 'message'` and calling `playNotificationTone()` there closes the gap entirely within the permitted file set; alternatively the module can register its own listener as an import side effect.

### One-shot playback collides with the call ring

`playToneOnce` starts with `await stopRingtone()`. `stopRingtone` unloads the shared `_sound` handle that `playRingtone` created, and nothing restarts it — `CallScreen` invokes `playRingtone` once when the incoming call appears. So any message-tone playback while a call is ringing ends the ring for the remainder of the incoming-call window, and the callee then sits on a silent call screen until answering or timeout. Today this is reachable through the local-fallback direct call; wiring the foreground fix makes it the ordinary path whenever a message lands during a ring. Keeping a separate `_toneSound` handle for one-shot playback, unloaded and replaced only by prior one-shots, removes the collision without touching the call path.

### Sound gating scope and the local fallback

The gate `shouldPlayDefaultNotificationSound` reads only the stored `notification_tone`, so its verdict applies to every foreground notification, not just message ones. A user who customizes the message tone thereby loses the default sound on missed-call and generic foreground notifications, whose tones this change never claims to manage. The handler callback receives each notification's data, so the gate can be type-scoped. Relatedly, the FCM-failure fallback both plays the tone directly and schedules a local notification whose content data carries `type: 'message'`; once the foreground fix lands, any presentation of that notification (the received listener, or the handler if playback is moved there) will play the tone a second time, and because `playToneOnce` restarts its sound the overlap is audible as a replay rather than a silent no-op. Keying playback to a single presentation path fixes both.

### Storage posture and rules deploy

The remaining credential exposure is the `url` field inside `userTones/{uid}/tones` documents, which the brief explicitly requires and which still embeds the Telegram bot token. The new Firestore rule restricts reads to the owning uid, and nothing outside the owner's device or that document now persists the URL; the notes correctly identify storing the Telegram `file_id` and resolving the URL at play time as the remaining follow-up, which needs a small additive export in `mediaService.js` and is out of scope here. The rule grants owner-only read/write including delete, which the picker's delete flow needs. The rules file is source only, so until `firebase deploy --only firestore:rules` runs, the picker's Firestore reads will fail (the listener degrades to an empty list) and uploads will throw into the existing error alert.

### Scope, callers, and stored keys

The `urlForValue` legacy fallback still maps unknown stored keys to `classic_ring`, which is what keeps the untouched `src/utils/ringtone.js` module and `CallScreen`'s direct `playRingtone(ring)` call safe for every legacy stored value, including the sentinel. The picker's `_name` sibling keys are removed when they don't apply, so no stale subtitle can outlive a selection change.

### Test coverage

No automated tests exist for this project; the recorded lint run reports only pre-existing findings (`no-undef` on the untouched ringback timers, unused-variable warnings in SettingsScreen), and typecheck does not apply to this JavaScript-only tree. Not tested anywhere, in descending order of risk: a foreground message notification arriving while a custom message tone is stored (the issue driving the verdict), a message arriving during an active incoming-call ring, the upload round trip for a non-ogg file on both platforms, playback of an uploaded tone resolved through the Firestore reference path, and the delete flow's immediate rewrite of the stored keys.

</details>

<details>
<summary>Files changed</summary>

- `src/services/ringtone.js` — sentinel and `USER_TONE_PREFIX` exports, `NOTIFICATION_TONE_OPTIONS`, Firestore-resolved `usertone:` references, `playToneOnce`, `toneLabelFor`, system-default stubs; existing exports unchanged.
- `src/services/notificationService.js` — gated handler sound, `playNotificationTone()` with legacy-key fallback, received-listener export (unwired) and fallback-path tone playback.
- `src/screens/TonePickerScreen.js` (new) — Midnight Blue picker with Device default / HowFar tones / My tones sections, preview playback, document-type upload into `userTones/{uid}/tones`, delete with stored-key rewrite, Done persisting `ringtone` or `notification_tone`.
- `src/screens/SettingsScreen.js` — tone rows navigate to the picker with the current selection as subtitle; legacy modals removed; legacy `notificationTone` key migrated on read.
- `src/navigation/AppNavigator.js` — `TonePicker` stack screen registered in `MainStack`.
- `firestore.rules` — owner-only read/write rule for `userTones/{uid}/tones/{toneId}`.
- `.agents/tasks/tones/notes.md` — implementation and verification notes.

Full diff: `git -C "d:\wireless whatsapp" diff` plus the untracked `src/screens/TonePickerScreen.js`.

</details>
