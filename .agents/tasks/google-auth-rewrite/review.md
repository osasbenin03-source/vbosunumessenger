# Google Sign-In rewrite — second-pass review (rules and client-ID verification)

This pass re-reviews the uncommitted working-tree changes after the coder's fix round, concentrating on the concerns left open by the previous review and on anything the fix round itself introduced. The auth screen and service are now in good shape: every previously flagged code defect (iOS client-id invariant, silent exchange stall, second-phone relink, permissive `normalizePhone`, banner drift) is closed in the working tree, and the prior report's false claim about `src/config/firebase.js` has been retracted. What remains is in the layers the fix round touched indirectly: the Firestore rules that shipped inside the concurrent commit `b876ac3` break two live group-management write paths, `publicProfiles` documents are now world-readable while carrying phone numbers, and the Android OAuth client id is almost certainly the wrong credential despite the report's "Android fully configured" claim.

**Watch for:** group admin assignment and member removal silently stop working once the hardened rules deploy, because chat documents have no `admins` field for the new admin-gated update rule to read; and the Android sign-in path presents the Web OAuth client id to Google's authorize and token endpoints with a custom-scheme redirect, which Google rejects for web-type clients.

**Verdict**: NEEDS_CHANGES

## High-level view

The auth state machine is verified end to end against the final code: fresh sign-in defers the `users/{uid}` write until a phone is linked so `useAuth()` keeps the Auth screen mounted; returning accounts with a stored `phoneNumber` skip the phone step; phone conflicts and second-number relinks are rejected in code before any write and structurally by the create-only `phoneIndex` rule; cancel, error, stall, unconfigured-id, and permission-denied branches all render friendly inline messages. The service/screen import surface is exactly matched, dead SMS/OTP files and references are gone, and `app.json` already carries the redirect scheme.

The linking writes now run in the order the hardened rules require (`users/{uid}` with `phoneNumber` before the `phoneIndex` create), and the phone-index create rule validates caller identity, field set, and the caller's own profile phone, so number squatting and index rewrites are closed. Two rule-side gaps survive this pass: chat documents never carry the `admins` field the chat-update rule demands for membership changes, and `publicProfiles` went from authenticated-read to public-read in the same change that starts storing `phoneNumber` in those documents.

Client-ID configuration is correct for Web and structurally safe for iOS (placeholder passed as `iosClientId`, detected by the stricter pattern-based probe, named in the platform-aware banner). The Android constant, however, was filled with the Web client id copied from the type-3 `oauth_client` entry in `google-services.json`; the installed provider uses `androidClientId` as the OAuth client for both the authorize request and the PKCE token exchange against a `com.obosa.vbosunum:/oauthredirect` redirect, which a web-type client is not registered to accept.

<details>
<summary>Issues (4)</summary>

1. **Group membership writes denied by new chat rules** — chat-update rule requires membership changes to be made by a caller in `resource.data.admins`, but `createGroup` never writes `admins` onto the `chats/{id}` document (only the separate `groups/{id}` doc has it). Fix by writing `admins: [creatorUid]` into the chat doc and permitting self-removal from `participants`.
2. **publicProfiles readable without authentication** — the new rules allow `read: if true` on `publicProfiles`, and `writeLinkedProfile` now stores `phoneNumber` there, exposing every user's number to unauthenticated reads. Restore `request.auth != null`.
3. **Android OAuth client id is the Web client id** — `GOOGLE_ANDROID_CLIENT_ID` copies the type-3 entry from `google-services.json`, which is the auto-created Web client; the provider passes it as the client id for the native code-flow authorize/exchange with a custom-scheme redirect. Replace with a distinct placeholder plus banner naming the Android Client ID until a real installed-app client (package + dev-build SHA-1) exists.
4. **Channels create/update unpinned** — `channels/{channelId}` allows any authenticated user to create a channel or update any channel's metadata, unlike posts, which pin `adminUid`. Gate both on `adminUid == request.auth.uid`.

</details>

<details>
<summary>Details</summary>

### Chat rules versus the group-management writes the app performs

The prior pass demanded restricted chat updates, and the shipped rules implement them with an allowlist plus an admin gate for `participants`/`admins` mutations. Tracing the actual writes shows the gate is unreachable for the app's own flows. `createGroup` in messagingService writes the `chats/{id}` document with `isGroup`, `groupName`, `participants`, `createdBy`, timestamps, and `unreadCounts` — no `admins` field; only the companion `groups/{id}` document gets `admins: [creatorUid]`. The rule reads `request.auth.uid in resource.data.admins` on the chat document, so the condition errors out and every membership mutation is denied: GroupChatScreen's `handleMakeAdmin` (`admins` array-union) and its member "Remove" action (`participants` array-remove) both hit `updateDoc(...).catch(() => {})` and fail silently — the local state updates, the server document never changes, and admin badges and member lists revert on reload. Confirmed against `src/screens/GroupChatScreen.js` (the "Admin" and "Remove" handlers) and the `createGroup` write shape. The minimal fix that keeps the hardened posture is to include `admins` in the chat document at creation and to allow a participant to remove only their own uid from `participants`; alternatively, treat `createdBy` as sufficient authority for admin promotion and have the rules read `admins` from the chat doc once it exists.

Remaining write paths were traced against the allowlists and pass: message sends touch only `lastMessage`/`updatedAt` on the chat; unread-count increments and resets write `unreadCounts`; sender edits and deletes touch only `text`/`edited`/`deleted`/`deletedAt`/`mediaUrl`; participant-side updates touch only `readBy`/`deliveredTo`/`reactions`/`viewedAt`/`options`; status views write only `viewedBy`; reels update counters with an immutable owner `uid`; reel like/view documents carry the caller's `uid` matching their `${reelId}_${uid}` ids; and group creation satisfies both the chat-create and groups-create membership checks. The `calls`, `groupCalls`, and their candidate subcollections remain readable and writable by any authenticated user, matching the pre-change posture rather than regressing it, but they carry live call SDP payloads and remain a candidate for the same participant/caller-callee pinning applied elsewhere.

### Phone-number exposure through public profiles

The baseline rules allowed `publicProfiles` reads only for authenticated users; the hardened file changed that block to `allow read: if true` in the same change that makes `writeLinkedProfile` merge `phoneNumber` into every `publicProfiles/{uid}` document. Combined, an unauthenticated client can enumerate the collection and harvest the display name, photo, and E.164 phone number of every registered user, which defeats the point of gating discovery behind sign-in and conflicts with the app's contact-search model that already resolves numbers through authenticated reads of `users`. Reverting the read condition to `request.auth != null` costs nothing, since every current reader (participant-name lookups, contact search) is signed in. Confirmed in `firestore.rules` and the `publicProfiles` write in `writeLinkedProfile`.

### Android client-id provenance

The provider code installed under `expo-auth-session/build/providers/Google.js` resolves the client id with `Platform.select({ android: 'androidClientId' })`, forces `ResponseType.Code` on installed apps, builds the redirect as `${Application.applicationId}:/oauthredirect`, uses that client id in the authorization URL, and reuses it (with the PKCE verifier, no client secret) in the `AccessTokenRequest` exchange. That flow requires an installed-app OAuth client registered for the app's package name and signing SHA-1. The value currently in `GOOGLE_ANDROID_CLIENT_ID` is byte-identical to `GOOGLE_WEB_CLIENT_ID` and matches the single `client_type: 3` entry in `google-services.json` — the auto-created Web client Firebase writes there when Google sign-in is enabled; the file contains no Android-type (`client_type: 1`) client at all. A web-type client will not accept the custom-scheme redirect in the authorize step, and the PKCE exchange without a client secret is not valid for it either, so the expected failure on a development build is a redirect-mismatch or invalid-client error at consent, not a successful Firebase credential. The report's statement that "Android is fully configured" should not be relied on. Keep the Android constant a clearly-detected placeholder (the new banner already names a missing Android Client ID), and fill it only from a real Android OAuth client whose package and SHA match the development build; the Web id remains the correct value for `webClientId`, which is what fixes the id-token audience for Firebase.

### Auth branches re-traced on the final code

Two details beyond the high-level trace are worth pinning down. First, token extraction accepts both shapes the provider can deliver (`params.id_token` from the native code exchange, `authentication.idToken` otherwise), so the Firebase credential builds on web and native alike; and both failure modes that previously stranded the screen — a hung background exchange and a hung Firestore phase — are now covered by the two 30-second timers with distinct recovery messages. Second, the phone-link write sequence (`users/{uid}`, then `publicProfiles/{uid}`, then the `phoneIndex` create with exactly the field set the rule allowlists) satisfies the hardened rules in order, including the cross-read of the caller's own profile phone. The removed anonymous bypass stays removed, matching the requirement that the unauthenticated writes which produced the earlier "missing or insufficient permission" reports cannot recur; the two-step PIN remains available from SettingsScreen only, and its plaintext storage on the authenticated-readable `users` doc is the pre-existing follow-up already recorded in the prior review.

### Cleanup, config, and verification honesty

The cleanup claims were re-checked rather than trusted: no references remain anywhere under `src/` to the deleted `firebasePhoneAuth`/`verificationService` files, the OTP collection, anonymous or phone-auth SDK calls, or the removed `sendPushNotification` export; the sole remaining `authService` importer uses the two functions that still exist; and every symbol AuthScreen imports from `googleAuthService` is exported there (the unused `checkExistingGoogleAccount` export is inert residue). `app.json` already contains `scheme: com.obosa.vbosunum`, so the required redirect scheme needed no edit. The report's retraction of its earlier false firebase.js claim is accurate, and its ESLint account (clean on touched files after the timer-global fix, with the one pre-existing messagingService error also fixed here) is consistent with the diff.

</details>

<details>
<summary>File map</summary>

- `src/services/googleAuthService.js` — stricter client-id probe, platform-aware setup banner, strict E.164 phone-key validation, ordered linking writes, second-phone guard, iOS client id passed to the provider.
- `src/screens/AuthScreen.js` — service-driven banner text, error-response branch, exchange-stall timer alongside the loading timeout.
- `src/services/messagingService.js` — import fix for the removed push-notification export.
- `src/services/firebasePhoneAuth.js`, `src/services/verificationService.js` — deleted SMS-era dead code.
- `.eslintrc` — browser/node env so RN timer globals lint cleanly.
- `eas.json` — development/preview/production build profiles for the required development build.
- `firestore.rules` (shipped in concurrent commit `b876ac3`) — hardened blocks reviewed here: the chat-admin gate and public-profile read condition are the two issues that need correcting before deploy.

Full diff: `git -C "d:\wireless whatsapp" diff` plus the hardened rules content carried at HEAD.

</details>
