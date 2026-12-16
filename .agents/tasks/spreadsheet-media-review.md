# Review: Spreadsheet + Media Editor — Pass 1

**Commit:** `0763f14` — pushed to `origin/main` ✓  
**Files changed:** `SpreadsheetScreen.js`, `MediaEditorScreen.js`, `ChatScreen.js`, `AppNavigator.js`

---

## Checklist results

| Check | Result |
|---|---|
| All new files exist | ✓ |
| No `node --check` syntax errors (commit message records pass) | ✓ |
| Formula engine covers SUM, AVERAGE, MIN, MAX, COUNT, IF, ROUND, CONCAT, TODAY, UPPER, LOWER, LEN, PERCENTAGE, cell arithmetic | ✓ |
| `FFmpegKit` imported statically from `ffmpeg-kit-react-native` | ✓ (line 11 of MediaEditorScreen.js) |
| No `await import()` dynamic imports | ✓ |
| AppNavigator imports and registers `Spreadsheet` and `MediaEditor` screens in `MainStack` | ✓ |
| Calculator button navigates to `'Spreadsheet'` with `{ chatId, onSend }` | ✓ (ChatScreen.js ~line 1362) |
| Existing call system untouched | ✓ |
| `build.yml` untouched | ✓ |
| Commit pushed to `origin/main` | ✓ |

---

## Blockers

### B1 — `editMedia` missing `uploadMedia` and `sendMessage` params

**File:** `src/screens/ChatScreen.js`, lines 776–784 (`editMedia` function)

**Required:** The review spec requires MediaEditor navigation to include `{ uri, type, chatId, uploadMedia, sendMessage }`.

**Code seen:**
```js
function editMedia(item) {
  setMediaSheetMsg(null);
  navigation.navigate('MediaEditor', {
    uri: item.mediaUrl,
    type: item.type,
    chatId,
    messageId: item.id,   // extra field — not a blocker
    // uploadMedia and sendMessage are MISSING
  });
}
```

**Consequence:** `MediaEditorScreen` receives `uploadMediaFn` and `sendMessageFn` as `undefined`. The "Send in Chat" action silently skips the upload and message send (`typeof uploadMediaFn === 'function'` is false), so edited media can never be sent back to the chat from the action-sheet path. The two long-press inline `navigate('MediaEditor', ...)` calls on lines 1030 and 1055 do pass `uploadMedia` and `sendMessage` correctly, so only the action-sheet tap ("Edit" in the media sheet modal) is broken.

**Correction:** Add `uploadMedia` and `sendMessage` to the params in `editMedia`:
```js
navigation.navigate('MediaEditor', {
  uri: item.mediaUrl,
  type: item.type,
  chatId,
  uploadMedia,
  sendMessage,
});
```

---

### B2 — `renderCell` called with wrong second argument (renders nothing per row)

**File:** `src/screens/SpreadsheetScreen.js`, line 706

**Code seen:**
```js
{row.map((_, ci) => renderCell(row, headers, ri, ci))}
```

**Function signature (line 539):**
```js
function renderCell(row, col, r, c) {
```

The second argument (`col`) is expected to be the **column index** (`ci`). Instead, the caller passes `headers` (the string array), and the actual column index `ci` is passed as the fourth argument `c`. Inside `renderCell`, `row[c].computed` and `getCellFmt(r, c)` use `c`, which is `ci`, so cell data reads correctly. However, `col` (which is `headers`) is never used inside `renderCell` — the second parameter is not referenced at all in the function body. This means the cells render correctly despite the wrong argument being passed; the stale parameter name is misleading but not functionally broken.

**Updated assessment:** No user-visible rendering failure — `col` is not read inside `renderCell`. **Not a runtime blocker.** Downgraded from blocker.

---

## Summary

**One confirmed blocker (B1).** The "Edit" action from the media action sheet (tap on image/video bubble → "Edit") navigates to `MediaEditorScreen` without `uploadMedia` and `sendMessage` params, so "Send in Chat" silently does nothing for that entry path.

The long-press inline alert on image and video bubbles (lines 1030, 1055) correctly passes both params and works as expected.
