# Build failure investigation — HowFar Messenger (`d:\wireless whatsapp`)

Scope note: this step was run read-only (the brief's banner and Output section forbid
implementing fixes). The numbered step "Fix all errors in-place" conflicts with that;
per instructions nothing was edited or committed. Every fix below is a recommendation
with an exact file/line target.

## Summary answer

The GitHub Actions build fails at the **"Install dependencies"** step, before any
Expo, Kotlin or Gradle code runs: `package.json` declares devDependencies
`eslint@^8.57.0` and `eslint-config-expo@~7.1.2`, but `package-lock.json` does not
contain them at all — neither in `packages[""].devDependencies` nor as resolved
`node_modules/eslint*` entries. `.github/workflows/build-android.yml:31` runs
`npm ci --legacy-peer-deps`, and `npm ci` hard-fails when the lockfile does not
satisfy `package.json`.

All eight recently changed JS files pass `node --check` with exit code 0, and the
Kotlin sources embedded in `plugins/withIncomingCall.js` contain no syntax, import,
brace or string-template errors. Two second-order problems will bite after the CI
install step is fixed: the duplicate workflow `.github/workflows/build.yml` installs
`@expo/cli@latest` against Expo SDK 50, and `src/services/fcmService.js` relies on
`crypto.subtle`, which Expo SDK 50 / RN 0.73 Hermes does not provide, so every FCM
push send fails silently. Several secrets are committed in plain text and must be
rotated.

## Evidence

### 1. Blocking: lockfile out of sync with package.json

- `package.json` devDependencies (file read in full): `@babel/core ^7.20.0`,
  `eslint ^8.57.0`, `eslint-config-expo ~7.1.2`.
- `package-lock.json` (`lockfileVersion 3`): `packages[""].devDependencies` contains
  only one entry (`@babel/core`); `packages["node_modules/eslint"]` and
  `packages["node_modules/eslint-config-expo"]` do not exist. Programmatic diff of
  lock root vs `package.json` reported exactly:
  `missing dev eslint`, `missing dev eslint-config-expo`; no dependency-range
  mismatches and no other missing or extra entries.
- `.github/workflows/build-android.yml:31` — `run: npm ci --legacy-peer-deps`.
  With the lock missing those dev deps, `npm ci` exits with
  `npm error `npm ci` can only install packages when your package.json and package-lock.json ... are in sync`
  / `Missing: eslint@^8.57.0 ... Missing: eslint-config-expo@~7.1.2`.
- All production dependencies the app imports are present and range-matched in the
  lock root, including `expo-intent-launcher` (lock line 24) and
  `react-native-webrtc` (lock line 38); `node_modules/expo-constants` exists in the
  lock tree transitively.

### 2. JS syntax checks — all clean

`node --check` exit code 0 for each of: `plugins/withIncomingCall.js`,
`src/screens/CallScreen.js`, `src/services/fcmService.js`, `src/services/ringtone.js`,
`src/screens/TonePickerScreen.js`, `src/services/notificationService.js`,
`src/navigation/AppNavigator.js`, `src/screens/SettingsScreen.js`.

### 3. Kotlin embedded in `plugins/withIncomingCall.js` — no compile errors found

Read the whole plugin. Verification performed:

- Template-literal boundaries are correct: the only unescaped `${...}`
  interpolations are `${packageName}` in the four `*Source(packageName)` functions;
  every Kotlin string template is escaped (`\$scheme`, `\$callerName` in the
  `howfar://\$scheme?...` URI builders of `IncomingCallMessagingService` and
  `HowFarConnection`), so no accidental JS interpolation or unterminated string.
- Braces balance in all four generated sources.
- Imports cover every referenced symbol, including `androidx.core.app.NotificationCompat`
  (line 30) and `com.google.firebase.messaging.FirebaseMessagingService` /
  `RemoteMessage` (lines 31-32). The Firebase classes resolve: Expo SDK 50's
  `expo-notifications` Android module already depends on
  `com.google.firebase:firebase-messaging:22.0.0`
  (`node_modules/expo-notifications/android/build.gradle:118`), so
  `IncomingCallMessagingService : FirebaseMessagingService()` compiles.
- Cross-file references resolve in-package: `ScreenUnlockActivity`,
  `MainActivity`, `HowFarConnectionService`, `HowFarConnection` are all written to the
  same package directory (`app/src/main/java/<package>/`) by the `withDangerousMod`
  block at the end of the plugin.
- Telecom usage (`PhoneAccountHandle`, `CAPABILITY_SELF_MANAGED`,
  `TelecomManager.EXTRA_INCOMING_VIDEO_STATE`, `addNewIncomingCall`, the
  `Connection`/`ConnectionService` overrides incl. both `onAnswer` overloads) matches
  the public android.telecom API surface available at Expo SDK 50's compileSdk.
- Manifest edits (`USE_FULL_SCREEN_INTENT`, `MANAGE_OWN_CALLS`, `WAKE_LOCK`,
  `READ_PHONE_STATE`, `READ_CALL_LOG`; `ScreenUnlockActivity` entry;
  `IncomingCallMessagingService` with the `com.google.firebase.MESSAGING_EVENT`
  filter after removing Expo's `ExpoFirebaseMessagingService`; the
  `BIND_TELECOM_CONNECTION_SERVICE` service) are structurally valid.

One runtime (not build) defect worth fixing while touching this file:

- `plugins/withIncomingCall.js:132` — `setBypassDnd(true)` is called inside the
  `Build.VERSION.SDK_INT >= Build.VERSION_CODES.O` block
  (`NotificationChannel.setBypassDnd` exists only from API 28). On Android 8.0/8.1
  the channel creation path throws `NoSuchMethodError` at runtime. Guard it with
  `Build.VERSION.SDK_INT >= Build.VERSION_CODES.P` (the JS-side `setBypassDnd` option
  in `notificationService.js` `setNotificationChannelAsync('calls', ...)` is the
  Expo-side equivalent and is safe).

### 4. Dependency/manifest cross-checks

- `src/screens/TonePickerScreen.js` imports only already-declared packages
  (`react`, `react-native`, `@expo/vector-icons`, `@react-native-async-storage/async-storage`,
  `expo-av`, `expo-document-picker`, `firebase/firestore`) plus local modules
  (`../services/mediaService`, `../services/ringtone`, `../config/firebase`) — all
  resolvable. `AppNavigator.js` registers the `TonePicker` stack screen and
  `SettingsScreen.js:463/507` navigates with `{ mode: 'ringtone' | 'notification' }`,
  matching `TonePickerScreen`'s `route.params.mode` contract. No missing packages from
  the tone feature.
- `App.js:7` — `import Constants from 'expo-constants'`. `expo-constants` is **not**
  listed in `package.json`; it resolves today only because the `expo` package depends
  on it transitively (present in the lock tree at `~15.4.0`). Not a CI failure, but it
  is an undeclared direct dependency: add it with `npx expo install expo-constants`.
- `src/screens/MediaEditorScreen.js:6,8` — imports `expo-image-manipulator` and
  `expo-media-library`; neither is in `package.json` or the lockfile. The file is
  dead code (no other module imports it — verified by a repo-wide import/reference
  scan of `src/`, `plugins/`, `App.js`), and Metro only bundles reachable modules,
  so this does not break `expo export:embed`. If anything ever imports this screen,
  bundling fails with "Unable to resolve module". Either delete the file or
  `npx expo install expo-image-manipulator expo-media-library`.
- Other dead modules found unreferenced by the bundle graph: `src/utils/ringtone.js`
  (a legacy duplicate of `src/services/ringtone.js`) and
  `src/services/firebasePhoneAuth.js` (leftover phone-auth path). Harmless to CI;
  candidates for deletion.

### 5. `app.json` — prebuild-safe

- Every referenced asset exists under `assets/`: `logo.png` (icon/splash/monochrome),
  `adaptive-icon.png`, `notification-icon.png`, plus `icon.png`, `favicon.png`,
  `splash.png`. So `expo prebuild` and the `expo-notifications` icon-resize mod have
  their inputs.
- `expo-notifications` plugin props actually consumed by the installed plugin
  (`node_modules/expo-notifications/plugin/build/withNotificationsAndroid.js:29-70,100-117`)
  are `icon`, `color`, `sounds`, `defaultChannel`; `androidMode` and
  `androidCollapsedTitle` in `app.json:51-52` are ignored (harmless, no error).
- `android.googleServicesFile: './google-services.json'` (`app.json:27`) is honored by
  prebuild: `@expo/config-plugins/build/android/GoogleServices.js:48-52,112-137` adds
  the `com.google.gms:google-services` classpath and applies the plugin when the config
  key is set, and copies the file into `android/app/`. `google-services.json`
  `client[].android_client_info.package_name` is `com.obosa.vbosunum`, matching
  `expo.android.package`, so the google-services gradle task will not fail on package
  mismatch.
- `extra.eas.projectId: "howfar-messenger"` (`app.json:65`) is not a valid EAS project
  id (they are UUIDs). `expo prebuild` ignores it, so it does not break this CI build,
  but any `eas update`/`eas build` invocation will reject it. Replace with the real id
  or delete the key.

### 6. Workflows

`.github/workflows/build-android.yml` (the one named in the brief):

- Line 31 `npm ci --legacy-peer-deps` — fails per finding 1.
- Line 39 `npx expo prebuild --platform android --clean --non-interactive` — valid for
  SDK 50 (local `node_modules/@expo/cli/build/src/export/embed/` and
  `build/src/export/` confirm the local CLI ships the required commands).
- The `expo export:embed` step's flags (`--platform`, `--dev false`, `--entry-file
  node_modules/expo/AppEntry.js`, `--bundle-output`, `--assets-dest`) are valid for
  SDK 50; `node_modules/expo/AppEntry.js` is the correct entry for SDK 50.
- `GRADLE_OPTS: "-Dorg.gradle.jvmargs=-Xmx4g ..."` (line ~61) is ineffective:
  `GRADLE_OPTS` is JVM flags for the Gradle *client*, and daemon args must come from
  `org.gradle.jvmargs` in `gradle.properties`. Harmless, not a failure; to actually
  raise heap, add `android.gradleProperties` via a small config plugin or write
  `org.gradle.jvmargs=-Xmx4g` into the generated gradle.properties before building.
- No lint/typecheck gate. Repo rule (AGENTS.md) requires `npx expo lint` and
  `npx tsc --noEmit` before declaring work done; add both after `npm ci` so broken
  code fails fast in CI.

`.github/workflows/build.yml` (duplicate workflow, also triggers on every push to
main):

- Uses Node 18 vs 20 in the other file, `npm install --legacy-peer-deps` instead of
  `npm ci` (non-deterministic, but it sidesteps the lockfile error), and, critically,
  `npm install -g @expo/cli@latest` followed by `npx expo prebuild`. A globally
  installed *latest* CLI running against an Expo SDK 50 project is version drift and a
  standing cause of prebuild failures unrelated to the code. Consolidate to one
  workflow, use the local SDK-pinned CLI only, and delete the duplicate.

### 7. `src/services/fcmService.js` — every push send fails at runtime

- Lines 78-79: `const subtle = globalThis?.crypto?.subtle;` /
  `if (!subtle) throw new Error('crypto.subtle not available')`. Expo SDK 50 /
  RN 0.73 Hermes does not ship WebCrypto `subtle` (RN added WHATWG URL in 0.73, not
  WebCrypto), and `expo-crypto` is not installed (absent from `package.json` and from
  the lockfile). `signJWT` therefore always throws; `getAccessToken` fails;
  `sendFCMV1Notification` catches and returns `false` for every call. Result: calls
  and message pushes are silently never delivered — the app falls back to Firestore
  listeners and local notifications only, which is precisely the "receiver's phone
  doesn't ring / rings late" symptom class.
- Recommended fix direction: stop signing FCM JWTs on-device. The repo already has a
  `functions/` Firebase project scaffold; send the notification payloads to a
  Cloud Function using `firebase-admin`'s Messaging API (server-side keys, no Hermes
  crypto needed), or if device-side sending must stay, use a pinned pure-JS RSA
  implementation — but the server route is the durable fix.
- `ttl: '0s'`, `direct_boot_ok`, and the data-only-vs-notification split in the call
  branch are valid FCM v1 fields; the native `IncomingCallMessagingService` reads
  `remoteMessage.data`, so data-only call pushes are consistent with the Kotlin path.

### 8. Committed secrets — rotate

- `src/services/fcmService.js:19-58` — full Firebase service-account RSA private key
  (`SA_PRIVATE_KEY`) and the service-account email for project
  `ja-messenger-a4d4b`.
- `src/services/mediaService.js:24-25` — Telegram bot token and channel id in source.
- `app.json` `expo.extra` — Firebase web API key/app id, Supabase publishable key,
  Metered TURN domain/secret.

None of these affect whether CI succeeds, but they are live credentials in a repo with
push access from CI. Revoke/rotate the bot token and the service-account key, move
values into environment/EAS secrets or the Cloud Function's config, and scrub history
as feasible.

### 9. Ring/tone feature review (files changed in `04257b6`/`0099e71`) — no build breakers

- `src/services/ringtone.js`: sentinels (`SYSTEM_DEFAULT`, `USER_TONE_PREFIX`),
  `resolveToneUrl` (Firestore `userTones/{uid}/tones/{id}` resolution),
  `playToneOnce` (separate `_toneSound` handle), `playRingtone`/`playRingback`/
  `stopRingtone` are internally consistent, and `playRingtone(SYSTEM_DEFAULT)`
  correctly maps to the device-default tier rather than erroring.
- `src/screens/CallScreen.js`: callee branch rings first, honors cached `ringtone`
  including `'silent'` and `usertone:` deferral, arms the 45s missed timer, and the
  Firestore status guard matches the listener's terminal statuses. No undefined
  references.
- `src/services/notificationService.js`: channels `calls`/`default` are created before
  token retrieval; handler sound suppression for custom tones matches
  `playNotificationTone`. No missing imports.
- Minor UX-only note: in `TonePickerScreen.js` the row label is a nested
  `TouchableOpacity` inside the row's outer `TouchableOpacity` (both call `onPress`),
  so label taps can double-fire handlers; harmless to the build.

## Conclusions

1. Primary build failure: `package-lock.json` missing `eslint` and
   `eslint-config-expo` for the declared devDependencies, breaking
   `npm ci --legacy-peer-deps` in `.github/workflows/build-android.yml`.
2. Secondary build risk: duplicate `.github/workflows/build.yml` with
   `@expo/cli@latest` against SDK 50 and Node 18.
3. The recently changed JS files and the Kotlin sources in
   `plugins/withIncomingCall.js` are syntactically and structurally sound; only one
   runtime-level Kotlin issue (`setBypassDnd` API guard) was found.
4. Dependency hygiene gaps that do not fail today but will the moment the code paths
   become reachable: `expo-constants` undeclared in `package.json`;
   `expo-image-manipulator`/`expo-media-library` used only by dead
   `MediaEditorScreen.js`.
5. Independent of CI: FCM v1 push sending cannot work on-device (`crypto.subtle`
   absent in Hermes), which keeps call/message push delivery broken in the shipped app.

## Recommended fixes (ordered)

1. Regenerate the lockfile without changing dependency versions: from
   `d:\wireless whatsapp` run `npm install --legacy-peer-deps --package-lock-only`,
   then verify with `npm ci --legacy-peer-deps --dry-run` (expected: clean install
   plan, no "Missing: eslint..." errors). Commit `package-lock.json`.
2. Delete `.github/workflows/build.yml` (or reduce it to the same steps as
   `build-android.yml`): Node 20, `npm ci --legacy-peer-deps`, local
   `npx expo ...` commands only — never `npm i -g @expo/cli@latest`.
3. Add `expo lint`/`tsc --noEmit` CI steps after install, per repo rules.
4. `plugins/withIncomingCall.js`: change the channel-sound/DND block so
   `setBypassDnd(true)` runs only when `Build.VERSION.SDK_INT >= Build.VERSION_CODES.P`.
5. `npx expo install expo-constants` and add it to `package.json` (then regenerate
   the lock again); either delete `src/screens/MediaEditorScreen.js`,
   `src/utils/ringtone.js`, `src/services/firebasePhoneAuth.js` or install the two
   media packages for the editor screen.
6. Move FCM sending server-side (Cloud Function in `functions/` using
   `firebase-admin` messaging) so push delivery stops depending on Hermes WebCrypto;
   keep the data-only call-message shape that the native service expects.
7. Rotate the Firebase service-account key and Telegram bot token; remove the
   literals from `src/services/fcmService.js:19-58` and `src/services/mediaService.js:24-25`;
   move app-level config out of `app.json` `extra` into secrets.
8. Replace `extra.eas.projectId` with the real UUID or remove it.
