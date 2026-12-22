# Call wake / delayed-ring fixes — implementation + review-fix report

Repo: `d:\wireless whatsapp` (Expo SDK 50, RN 0.73.6, anonymous auth + Telegram Bot storage). All changes left **uncommitted**. Only `plugins/withIncomingCall.js`, `src/screens/CallScreen.js`, `src/services/fcmService.js` and this `.agents/tasks/call-wake-fixes/` directory were touched. The verbatim TASK was implemented first; this revision fixes every finding from `.agents/tasks/call-wake-fixes/review.json` (verdict `CHANGES_REQUESTED`) and its review doc `review.md`.

Conflict resolution (channel importance): where the background notes ask for `IMPORTANCE_MAX` and the explicit "File to fix" instructions ask for `IMPORTANCE_HIGH` + `setBypassDnd(true)` + `setLockscreenVisibility(VISIBILITY_PUBLIC)`, the explicit instructions were followed. `IMPORTANCE_MAX` is not a channel constant; heads-up/full-screen-intent delivery is reached at `IMPORTANCE_HIGH`, and the builder already carries `PRIORITY_MAX`.

## File: plugins/withIncomingCall.js

All changes are inside the Kotlin source templates the plugin emits at prebuild; they take effect after the next `npx expo prebuild`/EAS build regenerates `android/`.

### Problem 1 — screen wake / full-screen intent delivery

`incomingCallServiceSource()` → `showIncomingCallNotification()`:

- **Channel**: `NotificationManager.IMPORTANCE_HIGH` kept, with `.setBypassDnd(true)` and `.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC)` so DND and the lock screen can no longer suppress the full-screen intent. Existing `enableVibration(true)` / `vibrationPattern` kept.
- **Channel + builder sound**: the channel's `setSound(default ringtone, …)` and the builder's pre-O `.setSound(...)` now both use `AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING` (review finding 2 resolved by aligning the channel attributes with the task text instead of keeping the `USAGE_NOTIFICATION_RINGTONE` override).
- **Notification builder**: `.setOngoing(true)`; `.setVibrate(longArrayOf(0, 500, 500, 500))` replacing the old one-shot `DEFAULT_VIBRATE`; `.setTimeoutAfter(45000L)` matching the app's 45-second missed-call window; `CATEGORY_CALL`, `PRIORITY_MAX`, `VISIBILITY_PUBLIC` and `setFullScreenIntent(..., true)` unchanged.
- **Insistent ring**: after `.build()`, `notification.flags = notification.flags or android.app.Notification.FLAG_INSISTENT`, so the notification fallback path (used whenever the Telecom path fails — phone account unregistered, `READ_PHONE_STATE` not granted) loops the ringtone/vibration like a real incoming call.

`screenUnlockActivitySource()` → `forward()`:

- `Intent.FLAG_ACTIVITY_REORDER_TO_FRONT` added alongside the existing `FLAG_ACTIVITY_NEW_TASK or FLAG_ACTIVITY_CLEAR_TOP`, so a running `MainActivity` is brought forward with its navigation state instead of being recreated.
- **Review finding 1 fixed**: before forwarding, `forward()` reads `callId` from its intent data (`data?.getQueryParameter("callId")`) and calls `getSystemService(NotificationManager::class.java).cancel(callId.hashCode())` (wrapped in a best-effort try/catch). The insistent notification was posted with `callId.hashCode()` as its id, so this cancels exactly that notification the moment the full-screen path hands alerting over to the app — whether the handoff came from the notification's full-screen intent/content intent or from the Telecom answer path, which also routes through `ScreenUnlockActivity`. The looping device ringtone therefore stops when the call UI takes over, instead of playing over connected call audio until the 45-second `timeoutAfter`.

`connectionSource()` → `HowFarConnection.navigateToCallScreen()`:

- **Review finding 3 fixed**: the Telecom answer path's launch intent gains `Intent.FLAG_ACTIVITY_REORDER_TO_FRONT` alongside `FLAG_ACTIVITY_NEW_TASK or FLAG_ACTIVITY_CLEAR_TOP`, mirroring `ScreenUnlockActivity.forward()` so answering from the system call sheet also reuses a running `MainActivity` instead of recreating it.

No `foregroundServiceType` change is applicable: this service posts a notification and does not start a foreground service. Manifest permission set (`USE_FULL_SCREEN_INTENT`, `WAKE_LOCK`, `MANAGE_OWN_CALLS`, `READ_PHONE_STATE`) is unchanged and already present.

## File: src/screens/CallScreen.js

### Problem 2 — delayed ring / ring after call ended

Callee branch of the main mount effect (dep array `[callId, user?.uid, isCallee]`, unchanged):

1. `playRingtone(eagerTone)` (fire-and-forget) is the **very first action** of the callee branch — before the AsyncStorage read, any Firestore read, permission request or state update.
2. The 45-second missed-call `setTimeout` is armed synchronously immediately after it.
3. The saved ringtone selection is applied asynchronously and in parallel with the ringing: a fresh `AsyncStorage.getItem('ringtone')` runs while the tone is already looping, and `playRingtone(ring)` restarts the loop only when the fresh value differs from the tone already playing. All Firestore reads (including the caller-profile resolution inside `usertone:` handling in `src/services/ringtone.js`, untouched) happen in parallel with the ring, never before it.
4. **Stale-call guard**: after the tone swap, a one-shot `getDoc(doc(db, 'calls', callId))` checks `status`; anything other than `'ringing'` (ended/declined/missed/answered elsewhere) stops the ringtone, clears the missed timer and navigates back. The existing `onSnapshot` listener still performs the missed-call write, `cleanupCall()` and final navigation for terminal statuses.
5. `cancelled`/`answeredRef` guards prevent late async work from resurrecting the ring after unmount or answer.

### Review finding 5 fixed — silent users no longer hear a default blip

- A module-level `cachedRingtone` (in `CallScreen.js` only) is seeded from `AsyncStorage.getItem('ringtone')` at module load and refreshed after every read in this effect. The callee's eager first ring now:
  - plays the cached selection directly when it resolves synchronously (builtin ringtone/notification keys, `https://` URLs, `SYSTEM_DEFAULT`) — removing the default-then-restart hiccup for users with a saved tone;
  - skips the eager ring entirely when the cached selection is `'silent'`, so silent users hear nothing while the fresh read confirms the choice (the async swap path handles a tone changed since the cache was seeded: `playRingtone('silent')` stops any eager loop and resolves to no URL);
  - keeps the instant bundled ring for cached `usertone:` selections, because those require a Firestore read before they can sound — the async swap applies them as before.

Caller flow (`playRingback` + `startCall`), the Firestore listener, answer/decline/end handlers, camera-permission fire-and-forget in `handleAnswer`, and all UI are unchanged.

## File: src/services/fcmService.js

### Problem 3 — call push delivery semantics

Call messages (`channelId === 'calls'`) remain data-only with `android.priority: 'HIGH'`. In the call branch of the `android` config:

- `ttl: '0s'` — FCM discards an undeliverable call push instead of handing it to the device minutes later, so a phone coming back online never rings for a call that already ended. This complements the JS stale-status guard in `CallScreen`.
- `direct_boot_ok: true` retained.
- **Review finding 4 fixed**: the unrequested `notification: { priority: 'PRIORITY_MAX' }` block was dropped from the call branch. The message is data-only, so Android notification settings never apply to it; the native service already posts its own `PRIORITY_MAX` notification. Removing the block restores exactly the task's ask and eliminates a potential FCM 400 on the call-push path.

The non-call (`default` channel) message branch is byte-for-byte unchanged, so chat tray notifications keep working. Telegram bot token, service-account material and auth code untouched.

## Lint

- `npx expo lint` → fails in this repo (`Invalid project root: D:\wireless whatsapp\lint`); not a valid command for this SDK 50 project, and the repo ships no ESLint config file.
- Fallback (same task-scoped temp config `.agents/tasks/call-wake-fixes/eslintrc.temp.js` used by the first pass, pointing ESLint at the installed `eslint-config-expo`):

  `npx eslint --no-eslintrc --config ".agents\tasks\call-wake-fixes\eslintrc.temp.js" plugins/withIncomingCall.js src/screens/CallScreen.js src/services/fcmService.js`

- Result: exit code **0** — 0 errors, 3 warnings in `CallScreen.js`, all pre-existing (`frontCamera` unused; two `react-hooks/exhaustive-deps` warnings on dependency arrays not changed by this work). The other two files report no problems.

## Review findings — disposition

1. Insistent notification never cancelled on answer → **fixed** (`ScreenUnlockActivity.forward()` cancels `callId.hashCode()` before forwarding; Telecom answer path also routes through it).
2. Channel sound usage deviates from task → **aligned** (channel `setSound` now uses `USAGE_VOICE_COMMUNICATION_SIGNALLING`, matching the builder and the task text).
3. Telecom answer path not reordered to front → **fixed** (`HowFarConnection.navigateToCallScreen()` gains `FLAG_ACTIVITY_REORDER_TO_FRONT`).
4. Dead `android.notification` block on call pushes → **dropped**.
5. Silent-ring users get a default blip → **fixed** (module-load ringtone cache: cached `'silent'` skips the eager ring; other cached selections play directly).
6. Native fixes need a rebuild to ship → **deferred by scope**. Every Problem 1 fix lives in the plugin templates, and the gitignored `android/` tree still holds the old Kotlin until `npx expo prebuild -p android --clean` (or an EAS build) regenerates it. Running prebuild here would rewrite files outside the permitted set (`android/**`) and could discard manual native state not captured by plugins, so it is left to the build/release step. **A device test before that rebuild will show no wake-behavior change — that is expected, not a regression.**

## Constraints respected

- Only the three permitted source files plus `.agents/tasks/call-wake-fixes/` were modified (`git status --porcelain`: exactly those three as modified; the untracked task directories and `gc_calls_snippet.txt` predate this step).
- `authService.js`, `mediaService.js`, `AppNavigator.js`, all other screens: untouched. No npm packages added. Telegram bot token unchanged.
- Nothing committed, staged or stashed; no branch operations. HEAD remains at `04257b6`.

## Follow-ups (out of scope here)

- Run `npx expo prebuild -p android --clean` (or an EAS build) to materialize the native changes (finding 6).
- Killed-app ringing still uses the channel's system default ringtone; a user-selected ringtone applies only while the app process lives. Bundling chosen tones into `res/raw` and setting them on the `calls` channel would close that gap.
