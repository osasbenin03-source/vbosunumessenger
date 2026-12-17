# Reels MVP Review

## Evidence summary

**Commit:** `ad71f09` — feat: Reels MVP  
**Files changed:** `src/screens/ReelsScreen.js` (new), `src/screens/UploadReelScreen.js` (new), `src/screens/ChatListScreen.js` (modified), `src/navigation/AppNavigator.js` (modified), `src/screens/StatusScreen.js` (modified)  
**node --check:** recorded pass on all 5 files in commit message.

---

## Requirements check

| Requirement | Status |
|---|---|
| ReelsScreen: full-screen paginated vertical feed | ✅ FlatList with pagingEnabled, SCREEN_HEIGHT cards |
| ReelsScreen: TikTok-style UI (like/share/follow) | ✅ Right action bar with ❤️/💬/↗️/follow |
| ReelsScreen: region-aware first-load | ✅ Reads `users/{uid}.region`, falls back to global |
| ReelsScreen: view tracking after 2 s | ✅ `setTimeout(trackView, 2000)` in ReelCard |
| ReelsScreen: `userPreferences/{uid}.likedCreators` at >50% | ✅ `handleVideoUpdate` checks `pct > 50`, calls `arrayUnion` |
| UploadReelScreen: expo-image-picker, Videos, max 60 s | ✅ `MediaTypeOptions.Videos`, `videoMaxDuration: 60` |
| UploadReelScreen: preview | ✅ `<Video>` with `shouldPlay` shown when `videoUri` set |
| UploadReelScreen: live #hashtag highlight in #00A86B | ✅ `renderCaptionPreview` splits on `/(#\w+)/g`, applies `hashtagColor: '#00A86B'` |
| UploadReelScreen: upload via `uploadMedia(uri, 'video', 'reels')` | ✅ Exact call in `postReel` |
| UploadReelScreen: save to Firestore `reels` collection | ✅ `addDoc(collection(db, 'reels'), ...)` |
| UploadReelScreen: navigate to 'Reels' | ✅ `navigation.navigate('Reels')` on success |
| ChatListScreen: idle timer 30 s | ✅ `setTimeout(showReelPreview, 30000)` |
| ChatListScreen: trending reel preview card, 100 px height | ✅ `reelPreviewCard` style has `height: 100`, positioned at `bottom: 86` above tab bar |
| ChatListScreen: "▶ Watch" nav to Reels | ✅ `navigation.navigate('Reels')` on press |
| ChatListScreen: dismiss with 5-min cooldown via AsyncStorage | ✅ `reelPreviewDismissedAt` stored, 5-min guard in `showReelPreview` |
| ChatListScreen: auto-dismiss after 15 s | ✅ `setTimeout(() => setShowReelCard(false), 15000)` |
| AppNavigator: Reels tab (film icon) | ✅ `film-outline`/`film` icon, between Status and Channels |
| AppNavigator: UploadReelScreen in MainStack | ✅ `<Stack.Screen name="UploadReel" component={UploadReelScreen} />` |
| AppNavigator: existing tabs unchanged | ✅ All pre-existing tabs present and in original positions |
| StatusScreen: "📹 Add Reel" button navigates to UploadReel | ✅ `film-outline` icon button calls `navigation.navigate('UploadReel')` |

---

## Protected files

`git diff HEAD~1 HEAD` on all six protected files returns empty — none were modified. ✅

---

## Banned patterns

No `await import()` or `new Function()` found in any modified file. ✅

---

## Import resolution

All import paths in the five changed files resolve to real files on disk. ✅  
`expo-av`, `expo-image-picker`, and `@react-native-async-storage/async-storage` are present in `package.json`. ✅

---

## Blocker

### B1 — Pagination cursor ordering mismatch in ReelsScreen causes incorrect page results

**File:** `src/screens/ReelsScreen.js`, lines 248–261  
**Trigger path:** Any user whose `users/{uid}.region` field is `null` or absent (the default for all new users).

The initial `loadReels()` call (no `after` argument) takes the region-less branch and builds:
```js
q = query(
  collection(db, 'reels'),
  orderBy('views', 'desc'),
  limit(PAGE_SIZE)
);
```
`snap.docs[snap.docs.length - 1]` is a Firestore `QueryDocumentSnapshot` whose cursor position is defined by the `views` field value.

The pagination call (`loadReels(lastDoc)`) builds:
```js
q = query(
  collection(db, 'reels'),
  orderBy('createdAt', 'desc'),
  startAfter(lastDoc),   // ← cursor from a 'views'-ordered query
  limit(PAGE_SIZE)
);
```

A `startAfter` cursor is specific to the ordering of the query that produced it. Using a cursor from a `views`-ordered query with a `createdAt`-ordered query means Firestore uses the cursor document's `createdAt` value to position within the `createdAt` ordering — not the `views` position. For users without a region (all new users), the second page will start from an arbitrary `createdAt` point that has nothing to do with where the first page ended. This may skip reels or return duplicates.

**User-visible consequence:** Infinite scroll silently delivers wrong reels when the user swipes past the first 20 items and has no region set.

**Correction:** Store the initial query's ordering alongside `lastDoc` so the pagination query uses the same `orderBy`. The simplest fix is to track a `sortMode` state (`'views'` or `'createdAt'`) set during the first load, and build the pagination query to match:
```js
// initial load, no region
q = query(collection(db, 'reels'), orderBy('views', 'desc'), limit(PAGE_SIZE));
setSortMode('views');

// pagination
if (sortMode === 'views') {
  q = query(collection(db, 'reels'), orderBy('views', 'desc'), startAfter(after), limit(PAGE_SIZE));
} else {
  q = query(collection(db, 'reels'), orderBy('createdAt', 'desc'), startAfter(after), limit(PAGE_SIZE));
}
```

---

## Non-blocking observations (informational only)

- `fetchTrendingReel` in `ChatListScreen.js` (line 44–48) uses `where('createdAt', '>=', since)` + `orderBy('createdAt', 'desc')` + `orderBy('views', 'desc')`. This is valid Firestore syntax but requires a composite index on `(createdAt, views)`. Without that index, the query will fail at runtime with an index-required error. The function catches the error and falls back to a simpler `views`-ordered query, so the UI degrades gracefully. Not a blocker.
- `viewTracked.current` is set to `true` in the 2-second timer but `handleVideoUpdate` also checks it — this correctly prevents double-incrementing `views`.
- The `userPreferences/{uid}` document is assumed to exist for the `updateDoc` call at >50% watch; `updateDoc` on a missing document fails silently via `.catch(() => {})`, which is acceptable for MVP.
