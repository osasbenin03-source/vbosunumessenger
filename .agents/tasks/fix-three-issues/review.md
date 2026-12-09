# Contact names, delivery/read ticks, and reliable name search

This change fixes the three user-visible defects reported after the previous build: the chat list showed raw Firebase UIDs instead of names, messages showed no sent/delivered/read indicator, and name search returned nothing. Chat list names are now resolved per-participant from `publicProfiles/{uid}` and cached in memory; `markAsRead` batch-updates individual messages with `readBy`/`deliveredTo` array unions so ticks can render in the bubble; and name search was rewritten as a client-side filter over a limited `publicProfiles` fetch, plus a phone-book name map from expo-contacts.

**Watch for:** the number-search fallback scan is now capped at 100 profiles, so once the user base passes 100, digit-suffix matching will silently miss people. Ticks are also only written for the newest 100 messages per chat, and a failed name lookup is cached as "Unknown" for the rest of the session.

**Verdict**: APPROVED

## High-level view

The chat list name fix is layered over the existing chat document rather than restructuring it: a `getParticipantNames` lookup hits `publicProfiles/{uid}` per missing participant, results live in a per-screen cache, and the resolved name is both rendered and forwarded to ChatScreen as `chatName` (with `contactUid`). The cache only lives for the component session, so a failed or missing profile shows "Unknown" until the app restarts.

Delivery and read state moved from being a chat-level unread counter to per-message arrays. `markAsRead` now walks the newest 100 messages and array-unions the reader's uid into `readBy` and `deliveredTo`; a new `markAsDelivered` runs on the receiver's side when their chat-list listener sees a newer last message, so the sender sees double grey before the chat is even opened. Ticks render only in the sender's bubble, next to the timestamp, using a `readBy.some(uid !== mine)` / `deliveredTo.some(uid !== mine)` cascade, which works whether the array holds sender-only or both uids.

Name search abandons the `orderBy`/`startAt`/`endAt` Firestore query (which required a composite index that doesn't exist) for a `getDocs` of `publicProfiles` limited to 100, filtered client-side against both the display name and the phone-book name. The phone book is read once into a normalized phoneNumber→name map and cached; the same map attaches `contactName` to number-search results. Unregistered phone-book contacts are no longer surfaced in name search, which removes the old N+1 Firestore lookups. The same limit(100) was also applied to the number-search full scan, which is a small regression in discovery scope.

<details>
<summary>Issues (4)</summary>

1. **Number-search scan capped at 100 profiles** (likely) — `searchByNumber`'s last-9-digits fallback now reads only the first 100 `publicProfiles` docs; beyond 100 registered users, matching silently fails. Consider a `phoneNumber`-indexed field or pagination when the user base grows.
2. **Read/delivered writes capped at newest 100 messages** (confirmed) — `markAsRead` and `markAsDelivered` query `orderBy('createdAt','desc'), limit(100)`; older unread messages keep single grey ticks forever. Acceptable for 1:1 chats; revisit for group or long-lived chats.
3. **Failed name lookups cache as "Unknown"** (confirmed) — in `ChatListScreen`, a `getParticipantNames` error stores `'Unknown'` into the cache with no retry, so a transient Firestore failure hides the name for the whole session.
4. **Delivered tick color is near-white, not grey** (confirmed) — `getTicks` uses `rgba(255,255,255,0.85)` for delivered, so the "double grey" and "double blue" states differ mainly in hue, not luminance; on the green bubble the delivered state reads as white. Use a grey tone per the spec.

</details>

<details>
<summary>Details</summary>

### Participant name resolution and cache lifetime

`ChatListScreen` collects the other participant's uid from `chat.participants` and a per-screen effect resolves any uid missing from `nameCacheRef` via one `getDoc` each against `publicProfiles/{uid}`. The rendered name prefers the cache, then the pre-existing `chat.participantNames` field, then the raw uid; the resolved name (not the uid) is passed as `chatName` on navigation, along with a new `contactUid` param. Group chats are excluded from the lookup and keep using `groupName`.

The cache is intentionally short-lived, with one consequence: when a lookup fails (network error, deleted profile), the catch stores `'Unknown'` and that value is final, so a transient failure at app start hides the participant's name until the screen remounts or the app restarts. A "retry unknown on next chats update" pass would close this, but it isn't blocking.

### Read/delivered state and tick rendering

The core correction is in `messagingService.js`: `markAsRead` no longer touches only the chat's unread counter. It resets `unreadCounts.{uid}` and then runs a batch that array-unions the reader's uid into `readBy` and `deliveredTo` on every message the reader didn't send and hasn't already been recorded on. `sendMessage` initializes `readBy: [senderId]` (pre-existing), so the sender's tick logic keys off "any uid that isn't mine", which matches the issue's intent whether the array ends up sender-only or both uids.

`markAsDelivered` is the new piece: the receiver's chat list listener, on seeing a last message from the other participant newer than anything it has already marked, batch-unions its uid into `deliveredTo` on the other participant's messages. This gives the sender double grey before the receiver opens the chat, which is the sensible client-driven definition of delivery in an app without server-side hooks. The `deliveredRef` timestamp guard keeps this to one call per new last message.

In `ChatScreen`, `getTicks` produces single grey (sent), double grey (delivered via `deliveredTo`), double blue (read via `readBy`), rendered only for the sender's messages in a `msgMetaRow` beside the timestamp. Two nits: the delivered color `rgba(255,255,255,0.85)` is effectively white on the green bubble, so the visual jump from "double grey" to "double blue" is hue-only; and because the receiver-side writes are throttled to the newest 100 messages per chat, a sender's older messages in very long chats will never leave the single-tick state.

### Name search without a composite index

The old `searchByName` failed at the Firestore layer: `orderBy('displayName')` plus a range query needed an index that doesn't exist in the project. The rewrite fetches `publicProfiles` with `limit(100)` and filters client-side on `displayName.toLowerCase().includes(term)` and on the saved phone-book name. The phone book is read once, normalized through the existing `normalizePhone`, and cached as a promise; Android's native `getContactsAsync` returns all contacts when no `pageSize` is passed, so the map isn't silently truncated.

`searchByNumber` attaches `contactName` to any result whose `phoneNumber` matches a saved contact. One deliberate scope cut: phone-book contacts who haven't registered are no longer surfaced in name search, which removes the old per-contact Firestore N+1 lookup.

The one regression sits in the number path's fallback: the last-9-digits scan, which previously read the entire `publicProfiles` collection, is now `limit(100)`. At the current user base this is invisible, but it's the same hard ceiling the name path has, and it will manifest as "I typed their exact number and they didn't come up" once there are more than 100 profiles. Worth a follow-up (a `phoneSuffix` field with a where-equals query, or pagination).

### Verification gap

The commit records a Babel parse of the edited files only, with no behavioral tests for any of the three fixes; the EAS export is deferred to a later step. Parse-clean confirms syntax, not that `markAsDelivered`'s query path or the tick cascade behaves as intended on-device, so the tick logic and the search rewrite are the least-verified parts of the change.

</details>

<details>
<summary>Files changed</summary>

- `src/screens/ChatListScreen.js` — resolves and caches other participants' display names; marks incoming messages delivered; passes resolved name and contactUid on navigation.
- `src/screens/ChatScreen.js` — renders sent/delivered/read ticks in the sender's bubble next to the time.
- `src/services/contactsService.js` — client-side name search over limited `publicProfiles` fetch; cached phone-book map; `contactName` on number results.
- `src/services/messagingService.js` — `getParticipantNames` lookup, `markAsDelivered`, and batched per-message read/delivery updates in `markAsRead`.

Full diff: `git -C D:\howfar2 show 6a7746c`
</details>
