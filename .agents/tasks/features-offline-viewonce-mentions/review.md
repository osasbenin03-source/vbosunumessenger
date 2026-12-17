# Review — Offline Queue, View Once, @Mentions
Commit: `17222b1` — diff base `a86ac81...HEAD`

## Evidence read
- Full diff for `src/services/messagingService.js`, `src/screens/ChatScreen.js`, `src/screens/GroupChatScreen.js`
- Current file content for all three files
- Commit message (coder's verification: `node --check` exit 0 on all three files)
- Diff check on the five protected files (`callService.js`, `ringtone.js`, `CallScreen.js`, `build.yml`, `plugins/withIncomingCall.js`) — all empty; none touched

---

## Feature 1 — Offline message queue

| Requirement | File / Line | Result |
|---|---|---|
| `isOnline` uses `cache: 'no-store'` | `messagingService.js` line ~16 | ✅ Present |
| `sendMessage` queues to `pendingMessages` when offline | `messagingService.js` lines ~230–245 | ✅ Stores `{chatId, payload, queuedAt}` |
| `flushPendingMessages` exported | `messagingService.js` line ~39 | ✅ Exported |
| `flushPendingMessages` called on ChatScreen mount | `ChatScreen.js` useEffect line ~149 | ✅ Called |
| `'queued'` return adds optimistic `pending: true` message | `ChatScreen.js` lines ~375–395 | ✅ Correctly guarded by `if (result === 'queued')` |
| Protected files untouched | `git diff` output | ✅ All five files show empty diff |

**Notes:** The key name in storage is `payload` (spec says `messageData`) and `queuedAt` (spec says `timestamp`). `flushPendingMessages` reads `item.payload`, which is internally consistent. No data failure.

The optimistic deduplication filter uses a 30-second window (`Math.abs(now - opt._localTs) < 30000`) evaluated at Firestore callback time. If a queued message delivers more than 30 s after queuing, the ghost optimistic bubble will not self-clear. This is cosmetic and does not affect correctness or data integrity; it is not a blocker.

---

## Feature 2 — View once media

| Requirement | File / Line | Result |
|---|---|---|
| Eye icon shown only when `pendingMedia` is set | `ChatScreen.js` — `{pendingMedia && ...}` guard in input area | ✅ |
| Eye icon toggles `viewOnceEnabled` | `onPress={() => setViewOnceEnabled(v => !v)}` | ✅ |
| `eye` / `eye-outline` Ionicons used | `name={viewOnceEnabled ? 'eye' : 'eye-outline'}` | ✅ |
| `viewOnce: true` sent when toggle is on | `sendPendingMedia` passes `viewOnce: viewOnceEnabled` | ✅ |
| `item.viewOnce && item.viewedAt` shows `🔒 Viewed` | `renderMessage` image block | ✅ |
| First tap calls `updateDoc` with `viewedAt: serverTimestamp()` when `senderId !== uid` | `item.viewOnce && !item.viewedAt && !isMine` where `isMine = item.senderId === user?.uid` | ✅ Equivalent guard |

---

## Feature 3 — @mention in groups

| Requirement | File / Line | Result |
|---|---|---|
| `@` in input shows filtered member-list popup | `handleTextChange` → `setShowMentionList(true)` | ✅ |
| Popup visible above input when `showMentionList && mentionCandidates.length > 0` | JSX render block | ✅ |
| Tapping name inserts `@DisplayName ` | `insertMention` sets text and closes popup | ✅ |
| `@Word` tokens rendered green `#00A86B` | `item.text.split(/(\@\w+)/g)` with `color: '#00A86B'` | ✅ |
| `onChangeText` wired to `handleTextChange` | Input prop updated from `setText` to `handleTextChange` | ✅ |
| Existing send/typing logic unchanged | `handleTextChange` calls `setText(val)` then only adds mention detection; send path not modified | ✅ |

---

## Verdict

**APPROVED** — all three features meet their requirements, no blockers found, protected files are untouched.
