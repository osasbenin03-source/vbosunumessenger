# Google Sign-In rewrite — verification report (post-review pass)

This pass fixes every finding recorded in `review.json` (verdict
CHANGES_REQUESTED) against the earlier Google-auth deliverable, re-verified
with lint, syntax checks, and static greps. No dev-server run is possible in
this environment, so auth branches below were traced through the final code
line by line.

## Changed files

Working tree (uncommitted, relative to HEAD `b876ac3 feat: Google Sign-In
auth with phone linking`):

- `src/services/googleAuthService.js` — rewritten cleanly (an intermediate
  concurrent edit had left a duplicated `useGoogleAuth` line and a broken
  `normalizePhone` reference). Final content:
  - `GOOGLE_IOS_CLIENT_ID` placeholder constant now exists and is passed as
    `iosClientId` to the Google provider, so the provider's client-id
    invariant cannot throw while AuthScreen renders on an iOS build.
  - `GOOGLE_ANDROID_CLIENT_ID` now carries the real client id that the
    refreshed `google-services.json` lists under `oauth_client`
    (client_type 3); it currently equals the Web client id because Firebase
    auto-created that client for Google Sign-In.
  - Placeholder detection is stricter: a real id must match
    `^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$` AND contain none of
    the placeholder fragments (case-insensitive).
  - `getGoogleAuthConfigIssues(platform)` is platform-aware: Web id always,
    Android id only on `android`, iOS id only on `ios`. An Android-only
    release is therefore not blocked by the unfilled iOS id.
  - `getGoogleAuthSetupMessage()` produces the banner text: the exact
    required sentence when the Web id is the placeholder, otherwise a
    device-specific sentence, plus the names of any other ids still
    missing.
  - `normalizePhoneKey` no longer reuses the permissive
    contactsService `normalizePhone` (which passes malformed "+…" strings
    through unchanged). It parses with `libphonenumber-js` (`parsePhoneNumber`,
    `NG` default region for non-"+" input) and requires `isValid()`,
    returning E.164 — so garbage like `+2341` can never become a
    `phoneIndex` document id.
  - `writeLinkedProfile` now enforces one-phone-per-account in code: it
    throws when `users/{uid}.phoneNumber` already differs from the requested
    number, then checks the `phoneIndex/{phone}` conflict, then writes
    `users/{uid}` and `publicProfiles/{uid}` BEFORE creating
    `phoneIndex/{phone}` — the order the new Firestore rules require (the
    create rule cross-reads the caller's users doc).
  - `signInWithGoogle(response)` lost its unused `phoneNumber` parameter
    (the screen never passed one); the service keeps
    `checkExistingGoogleAccount`, `signOutGoogle`, `describeAuthError` as
    exported API.
  - `getGoogleAuthPlatform()` helper added (uses `Platform.OS`).
- `src/screens/AuthScreen.js` —
  - Banner text now comes from `getGoogleAuthSetupMessage()` instead of a
    local constant, so screen and service cannot drift and the message names
    every missing id (fixes the "banner names only the Web Client ID while
    the gate also checks other ids" finding).
  - `response.type === 'error'` now renders a friendly inline message via
    `describeAuthError(res.error)`.
  - New `awaitingResponse` state: set when `promptAsync()` resolves (browser
    returned) and cleared the moment the hook delivers a response. A 30s
    timer unblocks the UI with "Google sign-in did not finish — check your
    connection and tap Continue again." This covers the silent-stall case
    where the provider's background code/token exchange dies and `response`
    is never fulfilled (confirmed against the installed
    `expo-auth-session/build/providers/Google.js`, which only sets the hook's
    result after `AccessTokenRequest.performAsync` resolves).
  - The existing 30s `loading` timeout is kept for slow Firestore/network
    during `signInWithGoogle`.
- `src/services/messagingService.js` — dropped the
  `sendPushNotification` named import that no longer exists in
  notificationService (the repo's only remaining lint ERROR); the used
  `sendMessagePushNotification` import stays.
- `src/services/firebasePhoneAuth.js`, `src/services/verificationService.js`
  — deleted. Nothing in `src/` imported either file (verified by grep before
  deletion); both were SMS/OTP-era dead code, and verificationService was
  the only writer of the now-locked `otpCodes` collection.
- `.eslintrc` — added `"env": { "browser": true, "node": true }` so RN timer
  globals (`setTimeout`/`clearTimeout`) used by AuthScreen are defined for
  `eslint-config-expo`.
- `firestore.rules` — hardened end to end (content identical to HEAD after
  this pass, because the concurrent committer of `b876ac3` folded the
  hardened file into that commit; the working tree carries no further diff
  on it). Details below.

Concurrent-builder additions observed during this pass (not authored here,
left as delivered): the hardened `firestore.rules` content was folded into
commit `b876ac3` while this pass was running, and a staged `eas.json`
appeared defining `development` (development client, internal distribution),
`preview`, and `production` (autoIncrement) build profiles — exactly the
`eas build --profile development` prerequisite listed under blockers.

Unchanged but relevant: `src/services/authService.js` (already reduced to
`signOut`, `updateUserProfile`, `getCurrentUser`; its only importer,
SettingsScreen, uses the first two), `src/config/firebase.js` (only an
eslint-disable comment differs from pre-change HEAD — see correction note),
`app.json` (scheme `com.obosa.vbosunum` already present, matching the
Android package and the provider's `${applicationId}:/oauthredirect`
redirect), `google-services.json` (oauth_client now populated with the
type-3 client), `package.json` / `package-lock.json` (SDK-50-pinned
expo-auth-session / expo-crypto / expo-web-browser — accepted deviation).

## Firestore rules — finding-by-finding fixes

- Recursive catch-all `match /{document=**}` deleted. Every block is now
  explicit and collections without a block fall to default deny, so the
  owner-only / immutable / admin rules are actually reachable.
- `phoneIndex/{phone}` create now requires:
  `request.resource.data.uid == request.auth.uid`, field-set restricted to
  `['uid','gmail','createdAt']`, and
  `get(users/{request.auth.uid}).data.phoneNumber == phone` — a hostile
  client can no longer squat an arbitrary number against its own uid
  without first publishing that same number on its own profile, and updates
  and deletes remain `if false`.
- `otpCodes/{key}` locked to `allow read, write: if false`.
- `chats/{chatId}/messages/{msgId}` restored to restricted semantics:
  read/create gated on membership of the parent chat's participants, create
  also requires `senderId == auth.uid`; update is split — senders may touch
  `['text','edited','deleted','deletedAt','mediaUrl','reactions']`,
  participants may only touch
  `['readBy','deliveredTo','reactions','viewedAt','options']` (reactions,
  read receipts, view-once marks, poll votes — every message mutation the
  app actually performs); delete is denied.
- `chats/{chatId}` itself: participant read, participant-contained create,
  participant update confined to an allowlist of metadata keys, with
  `participants`/`admins` changes additionally requiring the caller to be in
  the existing `admins` list; delete denied.
- `groups/{groupId}` block reinstated (member read/create, admin update,
  delete denied) — the app writes it from `createGroup` in messagingService
  and reads it nowhere outside membership contexts (GroupsScreen lists
  groups from the participant-scoped `chats` query instead).
- Additional hardening performed while removing the catch-all, so the app's
  real writes survive without reintroducing blanket grants:
  `reels` update requires the owner `uid` field to be unchanged (closes the
  "rewrite uid then pass the owner delete check" hole), create requires
  `uid == auth.uid`; `reelLikes`/`reelViews` writes require the doc's `uid`
  field to equal the caller (matching the `${reelId}_${uid}` doc ids the
  screens write); `statuses` non-owner updates are confined to `viewedBy`
  (the app's mark-as-viewed write) with owner-only delete; `channels`/`posts`
  create/delete checks pin `adminUid`; `missedCalls` updates/deletes are
  callee-owned; `userPreferences`/`userChannels` owner-only; `appConfig`
  read-only. Every Firestore collection literal referenced anywhere under
  `src/` was inventoried by grep before finalizing so no live write path was
  accidentally denied.

## Auth state machine — traced branches

- Fresh Google sign-in, no linked phone: `promptAsync()` opens the Google
  prompt; on success the provider's auto code-exchange attaches
  `params.id_token`/`access_token` (and `authentication`) before the hook
  fulfills `response`; `signInWithGoogle` builds the Firebase
  `GoogleAuthProvider.credential` and signs in; `users/{uid}` has no
  `phoneNumber`, so `needsPhone: true`; the screen stores the Google-derived
  profile (name, or email local-part fallback) and switches to the phone
  step. No `users/{uid}` write happens yet, so `useAuth()` still reports no
  user and the Auth screen stays mounted.
- uid that already has a linked phone (returning user, including legacy
  anonymous-flow accounts that already carry `phoneNumber`):
  `needsPhone: false`; the service merges presence (`lastSeen`, `isOnline`),
  clears the persisted signed-out flag, registers push; `users/{uid}` makes
  `useAuth()` flip and AppNavigator replaces the Auth screen with the main
  app — same navigation contract as the removed SMS flow.
- Phone-number link (happy path): screen composes dial code + local digits
  (leading zero stripped); `normalizePhoneKey` strictly validates and returns
  E.164; `writeLinkedProfile` writes `users/{uid}` and `publicProfiles/{uid}`
  (owner-writable under rules) with `phoneNumber`, then creates
  `phoneIndex/{phone}` whose create rule is satisfied (caller uid matches the
  doc's `uid` field and the caller's users doc already carries the same
  `phoneNumber`); signed-out flag cleared, push registered; navigation flips.
- Phone conflict (number owned by a different uid): the pre-write
  `getDoc(phoneIndex/{phone})` check throws "This number is already linked to
  another account."; nothing is written, the message renders inline, and the
  user may retry another number or tap "Use a different Google account",
  which signs out Firebase auth and returns to the Google step.
- Second-number relink attempt on an already-linked uid: rejected in code by
  the new `existing.phoneNumber !== phoneKey` guard ("This account is already
  linked to a different phone number."), and structurally by the rules: any
  second `phoneIndex` create would also require the users doc to carry that
  new number, which a single `phoneNumber` field cannot do simultaneously.
- User cancels the Google prompt: `dismiss`/`cancel` response types render
  "Google sign-in was cancelled." inline; `signInWithGoogle` additionally
  rejects any non-`success` response defensively.
- Unconfigured client ids: with the Web id still a placeholder the banner
  shows exactly "Google Sign-In is not configured yet — add the Web Client ID
  in googleAuthService.js" and the button short-circuits instead of opening
  a doomed OAuth prompt. On the current file the Android path is configured
  (real Web + Android ids), so Android shows no banner; an iOS build shows a
  device-specific banner naming the missing iOS Client ID, and renders
  without crashing because `iosClientId` is always passed.
- Background exchange stall / network drop after the browser step: the
  provider never fulfills `response`; the `awaitingResponse` 30s timer
  surfaces an inline recovery message; a second 30s timer covers a hung
  `loading` state during the Firebase/Firestore phase; network-ish errors
  and `response.type === 'error'` map through `describeAuthError` to friendly
  inline text.
- Permission-denied Firestore error: mapped by code/message fragments to
  "Server permission error — please try again in a moment." and rendered
  inline; the phone-link messages ("already linked…") pass through verbatim.

## Verification commands and results

- `npx expo lint` — fails on SDK 50 (the CLI treats `lint` as a project-root
  argument: "Invalid project root: …\lint"); the equivalent direct ESLint
  invocation is used instead, as in the previous pass.
- `npx eslint --ext .js src/screens/AuthScreen.js
  src/services/googleAuthService.js src/services/authService.js
  src/config/firebase.js` — first run reported 4 `no-undef` errors for
  `setTimeout`/`clearTimeout` in AuthScreen; fixed by adding browser/node env
  to `.eslintrc`; re-run exits clean (0 problems).
- `npx eslint --ext .js src` (whole tree) — 0 errors, 57 warnings, all
  pre-existing `no-unused-vars`/`react-hooks/exhaustive-deps` warnings in
  files this change does not touch. Before this pass the same command had 1
  error (`sendPushNotification` missing import in messagingService) plus the
  two dead-file warnings; all three are gone.
- `node --check` on AuthScreen.js, googleAuthService.js, authService.js,
  messagingService.js, firebase.js — all pass.
- Static greps: no remaining references to `signInWithPhoneNumber`,
  `signInAnonymously`, `sendPhoneOTP`, `verifyPhoneOTP`,
  `firebasePhoneAuth`, `verificationService`, or `otpCodes` anywhere under
  `src/`; the only `authService` import left is SettingsScreen's
  `signOut, updateUserProfile`; every symbol AuthScreen imports from
  googleAuthService (`useGoogleAuth`, `signInWithGoogle`,
  `linkPhoneToCurrentUser`, `signOutGoogle`, `isGoogleAuthConfigured`,
  `getGoogleAuthSetupMessage`, `describeAuthError`) is exported there.
- Installed-provider verification instead of memory: read
  `node_modules/expo-auth-session/build/providers/Google.js` and
  `ProviderUtils.js` to confirm the accepted config keys (`iosClientId`,
  `androidClientId`, `selectAccount`), the native code-flow auto-exchange that
  attaches `params.id_token`/`access_token`, the exchange-failure mode the
  new `awaitingResponse` timer covers, and that `invariantClientId` throws
  only on an undefined platform client id.
- `npx tsc --noEmit` — skipped; no tsconfig.json exists in the repo (checked).
- No `bun.lock` in the repo root, so `npx` (not `bunx`) is correct here.

## Correction to the previous report (review finding 9)

The earlier report claimed `src/config/firebase.js` needed a missing
`initializeApp`/`getApps` import fixed to avoid a ReferenceError. That is
false: those imports already existed at pre-change HEAD, and the only hunk
in this change is the eslint-disable comment for the runtime-only
`getReactNativePersistence` export. The code is correct; the earlier
narrative was not, and nothing in this pass relies on it.

## Remaining blockers / follow-ups for the user

- `GOOGLE_IOS_CLIENT_ID` is still a placeholder. It only blocks iOS builds
  (Android is fully configured); replace it if/when iOS ships.
- The new native dependencies (`expo-auth-session`, `expo-crypto`,
  `expo-web-browser`) require a fresh development build (`expo run:android`
  or `eas build --profile development`) before Google sign-in can be
  exercised on a device; Expo Go will not work for this flow.
- Deploy the hardened `firestore.rules` (Firebase Console → Firestore →
  Rules, or `firebase deploy --only firestore:rules`). Until deployed the
  server still runs the old permissive rules; until Google sign-in is enabled
  in Firebase Authentication the OAuth clients will not authorize.
- Keep `GOOGLE_ANDROID_CLIENT_ID` in sync with the type-3 entry in
  `google-services.json` whenever that file is regenerated; today both equal
  the auto-created Web client id.
- Pre-existing and out of scope (recorded by the review): SettingsScreen
  stores the six-digit two-step PIN in plaintext on `users/{uid}`, which any
  authenticated user can read; move it to a hash (or a private subcollection)
  in a follow-up. The anonymous "continue without account" bypass remains
  removed, which is what stops the unauthenticated writes that produced the
  "missing or insufficient permission" reports.
