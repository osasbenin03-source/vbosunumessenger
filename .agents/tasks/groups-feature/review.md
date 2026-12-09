# Groups Feature — Code Review

## Evidence

- Commit: `feat: groups chat and calling, group creation with member search`
- Build: `npx expo export --platform android` exited 0, 1685 modules bundled.
- GitHub push recorded as succeeded.

---

## Requirement Checklist

### 1. GroupsScreen.js
- **Real-time onSnapshot**: `listenChatList` with `isGroup` filter — ✅
- **Group avatar with initials**: `GroupAvatar` component computes up to 2 initials from `groupName` — ✅
- **Member count per row**: `(item.participants || []).length` displayed below name — ✅
- **Last message preview**: shown when non-empty — ✅
- **FAB to create group**: bottom-right FAB opens modal — ✅
- **Modal with name input + member search**: `TextInput` for group name, search via `searchContacts` — ✅
- **Minimum 2 members**: validation requires `selectedMembers.length < 1`, i.e. at least 1 other member + creator = 2 total — ✅
- **Calls `createGroup(name, selectedUids, user.uid)`**: caller passes only selected UIDs; service prepends creator internally, producing identical participants array. Spec says `[user.uid, ...selectedUids]` at the call site, but the service's deduplication logic `[creatorUid, ...memberUids.filter(u => u !== creatorUid)]` yields the same result. No data error. — ✅

### 2. GroupChatScreen.js
- **Group name in header**: `chatName` from route params displayed — ✅
- **Sender name above received bubbles**: `senderDisplayName = memberNames[item.senderId] || item.senderName || item.senderId` — ✅
- **Group info (i) button showing member list**: info icon opens modal with participant UIDs resolved to display names — ✅
- **sendMessage via chatId**: uses existing `sendMessage(chatId, {...})` — ✅
- **Voice call button showing "Group calls coming soon" alert**: `call-outline` icon triggers `Alert.alert('Group Calls', 'Group calls coming soon')` — ✅

### 3. AppNavigator.js
- **Groups tab as 4th tab (between Status and Settings)**: tab order is Chats → Status → Groups → Settings — ✅
- **People icon**: `people` / `people-outline` Ionicons — ✅
- **Stack with GroupsScreen root and GroupChatScreen pushed**: `GroupsStack` navigator with `GroupsList` and `GroupChat` screens — ✅

### 4. messagingService.js createGroup
- **chats doc fields**: `participants, isGroup:true, groupName, createdBy, createdAt, updatedAt, lastMessage:null, unreadCounts:{}` — ✅
- **groups/{chatId} doc fields**: `name, members, admins:[creatorUid], createdAt` — ✅ (spec-compliant after this diff's fix)
- **Returns chatId**: `return chatRef.id` — ✅

### 5. firestore.rules
- **members can read**: `request.auth.uid in resource.data.members` — ✅
- **admins can update**: `request.auth.uid in resource.data.admins` — ✅
- **authenticated user can create if in members**: `request.auth.uid in request.resource.data.members` — ✅
- **delete denied**: `allow delete: if false` — ✅

### 6. Build & deploy
- `expo export --platform android` exits 0 — ✅
- Push to GitHub succeeded — ✅

---

## Observations (non-blocking)

- `sendMessage` does not write a `senderName` field to message documents. The fallback `item.senderName` in `renderMessage` will always be undefined for new messages, but `memberNames[item.senderId]` (populated from `publicProfiles`) serves as the primary source and works correctly.
- Member search now fires on 1 character (changed from 2). Task has no minimum-character requirement; this is acceptable.
- `MainStack` registers a top-level `GroupChat` screen in addition to the one inside `GroupsStack`. Navigation from within the Groups tab stack resolves to the stack-local screen, so there is no routing conflict.

---

## Verdict

**APPROVED** — All six specified requirements are fully implemented with no correctness, security, or data failures introduced by this change.
