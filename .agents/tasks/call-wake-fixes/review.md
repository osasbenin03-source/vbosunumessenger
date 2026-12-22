# Second-pass review: call wake fixes after reviewer findings

This pass verifies the revisions made against the previous review of the call wake/delayed-ring fixes, which returned CHANGES_REQUESTED with six findings. All five code-level findings from the previous CHANGES_REQUESTED pass are resolved and verifiable in the working tree: the insistent fallback notification is cancelled at the `ScreenUnlockActivity.forward()` handoff under the same `callId.hashCode()` id it was posted with, the `calls` channel's `setSound` carries `USAGE_VOICE_COMMUNICATION_SIGNALLING`, the Telecom answer path gained `FLAG_ACTIVITY_REORDER_TO_FRONT`, the dead `android.notification` block is gone from the data-only call push, and the eager callee ring honors a cached `silent` selection. Every flag the task prescribed was checked against the generated Kotlin source strings: `IMPORTANCE_HIGH` with `setBypassDnd(true)` and public lockscreen visibility on the channel, `setOngoing(true)`, `FLAG_INSISTENT` and an explicit vibration pattern (no `DEFAULT_VIBRATE`) on the notification, signalling-usage sound on both channel and builder, and `REORDER_TO_FRONT` alongside `NEW_TASK`/`CLEAR_TOP` in `forward()`. Scope holds: only the three permitted tracked files are modified, nothing is staged, and HEAD is still `04257b6`. The remaining findings are bounded residuals and delivery gates, none blocking.

**Watch for:** the fixes live in plugin templates, so the wake behavior is unchanged on device until `npx expo prebuild -p android --clean` or an EAS build regenerates `android/` (confirmed, the stale generated Kotlin is still on disk); and on the notification-fallback path with no user interaction, the insistent ring now stops only at the 45-second `timeoutAfter` even if the call ended remotely sooner (confirmed, bounded).

**Verdict**: APPROVED

## High-level view

The native cancel closes the prior blocking gap from the correct place: every path where the app takes over alerting routes through `ScreenUnlockActivity`, where the notification is cancelled by `callId.hashCode()`. What that cancel cannot cover is the device that never opens the app: if telecom registration fails and the user ignores the heads-up, nothing watches the Firestore call doc natively, so the insistent ring runs to its 45-second cap even after the caller hangs up. That path is bounded and silent thereafter, which is the acceptable end of the trade the task's `FLAG_INSISTENT` requirement forces.

The callee branch keeps `playRingtone` as its literal first action, with the 45-second missed timer armed synchronously behind it and the AsyncStorage swap plus stale-status `getDoc` running in parallel. The stale guard stops the ring and backs out for any status other than `'ringing'` and fails loud on a missing doc. One residual race remains: the module-load seed of `cachedRingtone` can lag the effect on a cold start launched straight from the push, so a silent user may still hear a fraction of a second of the bundled ring before the fresh read plays `'silent'` and stops it. `playRingtone('silent')` resolves to no URL after stopping any in-flight sound, so the stop path itself is sound.

Call pushes stay data-only with `android.priority: 'HIGH'` and now carry `ttl: '0s'` (the wire form of the task's `ttl: 0`), so an unreachable device never receives the call push minutes later. The message-push branch is untouched, and the channel it uses is unchanged, so tray notifications behave as before.

<details>
<summary>Issues (4)</summary>

1. **Insistent ring ignores remote call end** — on the notification-fallback path with no user interaction, nothing native observes the call doc, so the FLAG_INSISTENT notification rings to its 45-second `timeoutAfter` even when the caller hangs up sooner. Acceptable as shipped; a follow-up could shorten the cap or cancel from a native call-doc listener.
2. **Cold-start silent-blip race** — the module-level `cachedRingtone` seed may not resolve before the callee effect runs when the app cold-starts from the push, briefly ringing the bundled tone for silent users until the parallel read stops it. Acceptable; seeding from a synchronous snapshot if one becomes available would close it.
3. **Rebuild required before any device test** — all Problem 1 fixes live in `plugins/withIncomingCall.js` templates while `android/app/src/main/java/com/obosa/vbosunum/` still holds the previously generated Kotlin; run `npx expo prebuild -p android --clean` (or an EAS build) before expecting wake changes on device.
4. **Killed-app ring ignores user-selected tone** — the `calls` channel sound is the system default ringtone, so a user-chosen tone rings only while the app process lives. Bundling chosen tones into `res/raw` and setting them on the channel would close the gap; out of scope for this diff.

</details>

<details>
<summary>Details</summary>

### Notification cancel coverage and its one uncovered path

`ScreenUnlockActivity.forward()` now resolves `callId` from its intent data and cancels `callId.hashCode()` before forwarding, and the notification was posted under that same id, so the cancel is exact. Coverage follows from topology: the fallback notification's content intent and full-screen intent both target `ScreenUnlockActivity`, and the Telecom answer path (`HowFarConnection.navigateToCallScreen()`) also routes through it, so every path where the app takes over alerting passes the cancel; the pushes are data-only and handled by the native service, so the JS side has no foreground route into CallScreen that could bypass it. The uncovered case needs no interaction at all: telecom registration fails, the heads-up shows, the user ignores it, and the caller gives up. FLAG_INSISTENT then loops the channel sound and vibration until `setTimeoutAfter(45000L)` removes the notification, because no native code listens for the call doc flipping to `ended`. Cancelling from the app when the call ends remotely would require either a native Firestore listener or a JS-to-native bridge, both outside this task's file set, so the 45-second cap is the shipped mitigation. A smaller cap (for example 20-30 seconds, still longer than any human answers) would shrink the window without new plumbing.

### Callee ring ordering and the silent-selection cache

The prescribed ordering holds: `playRingtone(eagerTone)` is the callee branch's first action, the missed timer is armed on the next line, and everything slow runs in the parallel closure gated on `cancelled` and `answeredRef`, so a late resolution cannot resurrect the ring after unmount or answer. The stale-status guard reads `calls/{callId}` and treats anything other than `'ringing'` as terminal: ring stops, timer clears, screen backs out. A missing doc leaves the ring running, which errs toward audible and is backstopped by the `onSnapshot` terminal-status branch that also writes the missed-call record and runs cleanup. The task's phrasing asked for a `callData?.status === 'ringing'` check before ringing; no synchronous call status exists in the route params, and the task also demanded `playRingtone` be the very first action, so the implemented post-ring guard is the only reading that satisfies both constraints at once.

The cache itself behaves as intended for the cases that matter: cached `'silent'` skips the eager ring entirely; cached built-in keys and https URLs ring directly with no default-then-restart hiccup; cached `usertone:` references still take the instant bundled ring because their Firestore resolution cannot be synchronous. The residual is the cold-start race: `AsyncStorage.getItem` seeds `cachedRingtone` at module load, but when the full-screen intent cold-launches the app straight into CallScreen the effect can run before that promise settles, and `eagerTone` falls back to `'classic_ring'`. The parallel read then plays `'silent'`, and `playRingtone` stops the in-flight sound before returning on a null URL, so the exposure is a fraction of a second of bundled ring, not a full loop.

### Call push expiry and untouched message path

The call branch of the `android` config is now exactly `priority: 'HIGH'`, `ttl: '0s'`, `direct_boot_ok: true`; the dropped `notification` block removes the only field on that branch FCM could have rejected against a data-only message. TTL zero and the JS stale-status guard split the late-delivery problem cleanly: FCM discards pushes for unreachable devices, and the guard retires the screen when a push lands after the doc has moved on. The `default`-channel branch still posts a `notification` payload with channel id, sound and count, so chat tray behavior is unchanged. The embedded service-account private key in this file predates the diff and is unchanged, so it is out of scope here, but it remains a credential committed in source that should move to a secret store in its own change.

### Scope, commit state and delivery gate

`git status --porcelain` lists exactly `plugins/withIncomingCall.js`, `src/screens/CallScreen.js` and `src/services/fcmService.js` as modified, with nothing staged; HEAD and `origin/main` both resolve to `04257b6`, and the untracked entries outside the permitted task directory (`call-fixes`, `gap-analysis`, `tones`, `gc_calls_snippet.txt`) carry timestamps between 07:59 and 09:55, before this revision's artifacts at 10:55-10:58. `authService.js`, `mediaService.js`, `AppNavigator.js`, every screen except `CallScreen.js`, `callService.js`, `ringtone.js` and `notificationService.js` are untouched by the diff, so anonymous login, Telegram uploads, chat messaging and message notifications are unchanged by construction; no packages were added and the Telegram bot token is untouched. The generated `android/app/src/main/java/com/obosa/vbosunum/` tree still contains the prior Kotlin, so every Problem 1 flag (channel posture, insistent ongoing notification, cancel-on-handoff, REORDER_TO_FRONT) ships only after prebuild or an EAS build regenerates it; a device test before that step measures the old code.

</details>

<details>
<summary>Files changed</summary>

- `plugins/withIncomingCall.js` — generated Kotlin: DND bypass and public lockscreen visibility on the `calls` channel with signalling-usage sound on channel and builder, ongoing insistent notification with explicit vibration and 45s cap, notification cancel at the unlock handoff, REORDER_TO_FRONT on both wake-forward paths.
- `src/screens/CallScreen.js` — callee branch rings first with cached-selection awareness and synchronously armed missed timer; saved-tone swap and stale-call `getDoc` guard run in parallel with the ring.
- `src/services/fcmService.js` — data-only call pushes gain `ttl: '0s'`; message pushes unchanged.
- `.agents/tasks/call-wake-fixes/` — coder report, task-scoped lint harness, prior review artifacts and this review.

Full diff: `git -C "d:\wireless whatsapp" diff`.

</details>
