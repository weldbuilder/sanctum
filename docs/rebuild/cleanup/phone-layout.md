# Review: origin/bash/phone-layout

Base: this branch sits on `origin/bash/setup-markers` (6c6bb7a), which is not in `origin/main` yet. Only the 52 commits after that are reviewed
(`git log origin/bash/phone-layout ^origin/bash/setup-markers`). Load assumed: one household, one person, a few devices.

"Carried" means a file listed in `packages/phone/carried.json` (imported from the Apache-2.0 upstream). "Sanctum-written" means everything else,
including the `sanctumOnly` files in that list. For carried files only Sanctum's own edits and provably dead code are reported.

What this change does: it adds a second way into Sanctum, a phone-style app served at `/p/` (`packages/phone`, mostly carried code). The server
gets the routes that app calls (`phone-compat.ts`), a `?around=` message window, a `/p/` mount and a JSON 404 for unknown `/api` paths. The rooms
app gets a `ui.layout` choice in Settings, a one-time redirect to `/p/` at load, and a new `security.connect_allow` setting for the page's CSP.

## Must fix

None found. (The branch has passed correctness checks; I found no case that gives a wrong result.)

## Should fix

1. **Most of LockClock.tsx is dead since Sanctum took the weather out** (carried file, `packages/phone/src/components/LockClock.tsx:L12-228` and `L275-450`; `packages/phone/src/lib/lock-clock.ts:L15-36, L84-89`)
   - **What this is:** The lock screen draws the clock through `ClockFaceBody`, and Settings draws a small copy through `LockPreview`. Those two are the only things any file imports from LockClock.tsx.
   - **Problem:** `<LockClock>` itself is never rendered anywhere, and the weather was removed by Sanctum ("Modified for Sanctum: no weather"). That leaves `LockWeather`, `isDaytime`, `weatherIcon`, `Placed`, `HOLD_MS/HOLD_SLOP`, `WeatherBody`, `WeatherPill` and `LockClock` with no caller, plus `weatherWord`, `lockWeatherLookOf`, `LOCK_WEATHER_LOOKS` and `lockWeatherAtOf` in lib/lock-clock.ts (the last only in a test). `grep -rn "<LockClock" packages/phone/src` finds nothing.
   - **Fix:** Keep `ClockFaceBody`, its size tables and `LockPreview`; delete the rest and the unused lucide imports; drop the four weather helpers and their test lines in lock-clock.test.ts. The header and "Modified for Sanctum" line stay.
   - **If we skip it:** About 400 lines of drag, hold and weather code that nobody runs must be read and kept compiling on every change to the lock screen.

2. **A second copy of the "pictures stay on the device" rules in the server** (Sanctum-written, `packages/backend/src/routes/phone-compat.ts:L46-80` and `packages/phone/src/lib/local-pictures.ts:L5-57`)
   - **What this is:** Wallpapers, the person's avatar and custom emoji are kept out of the synced settings blob. Both the phone and the server decide which paths those are and walk the blob to drop them.
   - **Problem:** `PICTURE_FIELDS`, `INLINE_PICTURE`, `isDeviceLocalPath`, `holdsPicture` and the drop walk are written twice, and the server comment even says "the same places as packages/phone/src/lib/local-pictures.ts". Add a new device-only field on one side only, and the phone keeps it local while the server stores it (or the other way round).
   - **Fix:** Move `isDeviceLocalPath`, `holdsPicture` and `leaveOutInlinePictures` into `packages/shared` (it already holds `ui.ts`), add `"@sanctum/shared": "*"` to `packages/phone/package.json` and a path/alias next to the existing `@aerie/shared` one, and import it on both sides. The server keeps calling it (it is the trust boundary).
   - **If we skip it:** The two lists drift and settings sync loses or leaks a picture field.

3. **`security.connect_allow` is a whole feature nobody uses** (Sanctum-written, `packages/shared/src/ui.ts:L48-94`, `packages/backend/src/services/preferences-merge-extra.ts:L88-101`, `packages/backend/src/server.ts:L154-158`, `packages/backend/src/routes/api.ts:L1918-1921, L2052-2053`, `packages/backend/src/config.ts:L211-214, L615-617`, `packages/backend/src/services/settings/registry.ts:L136-137, L210`)
   - **What this is:** A list of `https://host` origins added to the page's `connect-src`, with a validator that knows about IPv4 tricks, a PUT merger, tenant refusal, a registry key, a golden file entry and tests.
   - **Problem:** UPGRADE.md on this branch says it plainly: "Nothing uses it yet." No Settings control writes it (`bodyForSaveAll` even strips it), and the phone layout talks only to its own server. This is speculative code with about 5 test blocks holding it in place.
   - **Fix:** Delete it: the three functions and `CONNECT_ALLOW_MAX` in shared/ui.ts, `mergeSecurity` and its call, the CSP block in server.ts, the `security` field in config, registry, `GET /preferences`, `prefsShared.tsx:L52`, `sanctum.example.yaml`, the golden file, the docs line, and the connect_allow tests (ui-layout.test.ts L13-54, and the blocks in preferences-save, preferences-tenant and server-phone tests). Add it back in the change that needs it.
   - **If we skip it:** About 170 lines (code plus tests) to read and keep green for a setting with no reader.

4. **Three separate readers of GET /api/preferences at every app open and focus** (Sanctum-written, `packages/frontend/src/App.tsx:L657`, `packages/frontend/src/store/layout.ts:L28-45`, `packages/frontend/src/lib/commandCenterOn.ts:L13-29`, existing `packages/frontend/src/store/hidden.ts:L36-50`)
   - **What this is:** On load, on window focus and after a save, the app refreshes what is hidden, the layout choice and whether the Command Center is on.
   - **Problem:** Each of the three fetches `/api/preferences` on its own, with three different caching rules (hidden: stale time plus a localStorage hint; layout: none, so every focus is a request; Command Center: 30 s in memory plus its own localStorage hint). One focus of the tab sends up to three requests for the same body.
   - **Fix:** Let `useHidden.refresh` (which already fetches it) hand the body to `useLayout` and to `commandCenterOn`'s cache, and drop the two extra fetch blocks. The pure readers (`layoutFromPreferences`, `commandCenterOnIn`) stay.
   - **If we skip it:** Every new setting the shell needs grows a fourth reader with a fourth cache, and a stale-time bug in one of them is fixed alone.

5. **Tests that match class names and source text, not behaviour** (Sanctum-written, `packages/phone/src/components/message-tray.test.tsx:L14-45`, `packages/phone/src/lib/reaction-cell.test.ts:L10-14`, `packages/frontend/src/lib/sw.test.ts:L42-44`)
   - **What this is:** Tests for the message tray, the reaction row, the reaction cell and the service worker.
   - **Problem:** They regex the rendered markup for Tailwind classes (`invisible`, `group-hover:visible`, `flex-wrap`, `w-max`, `top-full`, not `-bottom-3`) or read a constant out of `sw.js` (`CACHE_NAME = 'sanctum-shell-v32'`). Renaming a class with the same look turns them red; a real break (Escape not closing the tray) keeps them green. The test titled "Enter or Space opens the tray" never presses a key.
   - **Fix:** Delete the class-string asserts and the cache-name test. Keep the reaction-cell `reactionCellKind` and `extraRoomFor` tests (those are behaviour). If the tray keys matter, mount the bubble with the repo's hook runtime (as step 2 does) and press Enter and Escape.
   - **If we skip it:** Every visual tweak to the bubble costs a test edit, and the tests give false comfort about the keyboard path.

6. **A stub that always says "not native", kept only so carried lines can call it** (Sanctum-written `packages/phone/src/lib/native.ts:L1-5`; calls in carried `packages/phone/src/App.tsx:L24, L851` and `packages/phone/src/lib/use-browser-back.ts:L15, L29`)
   - **What this is:** `isNativePlatform()` returns `false`, always.
   - **Problem:** Both callers do `if (isNativePlatform()) return;`, which never fires. The file exists only to keep two dead early-returns compiling.
   - **Fix:** Delete native.ts, the two imports and the two `if` lines (both files are already marked modified). Remove the entry from `sanctumOnly`.
   - **If we skip it:** A reader has to open a file to learn that a branch never runs.

7. **Carried exports with no caller anywhere in Sanctum** (carried files)
   - **What this is:** Functions and constants exported by carried files.
   - **Problem:** These have no caller in the whole tree (comments stripped, `git grep` over all packages): `isClientMessage` (`aerie-shared/protocol.ts:L128-143`), `clearProviderScopedState` (`aerie/socket.ts:L703-722`), `applyLocalExtras` (`components/SetupSync.tsx:L25-34`), `isNearWhite` (`components/settings/use-settings-state.ts:L15-27`), `appsByCategory` (`lib/apps.ts:L40-45`), `getRadianAngle` (`lib/cropImage.ts:L11-13`), `saveHref` (`lib/download.ts:L29-31`), `STANDARD_EMOJIS` (`lib/emoji.ts:L231`), `getOwnSendIcon` (`lib/sendIcons.ts:L52-68`), `refThumbSrc` (`lib/thumb.ts:L36-51`), `parseInlineMarkdown` (`lib/utils.ts:L32-52`), `VIDEO_SENTINEL` (`lib/video-attachments.ts:L8`), `SendMessageRequest` (`types.ts:L71-73`). Kept alive only by their own tests: `cardStatus` (`lib/presence-word.ts:L26`), `paceLabel` (`lib/slideshow.ts:L16`), `splitWhispers` (`lib/whisper-lines.ts:L23`), `castLights` (`components/games/deep-world.ts:L41`).
   - **Fix:** Delete each one whole (and the test lines that exist only for it). Each file then gets its "Modified for Sanctum, 2026: unused code removed." line as the header rule asks.
   - **If we skip it:** About 200 lines that look live but are not; the next person keeps them working for nothing.

## Nice to have

8. **Two dead stub pieces in phone-compat** (Sanctum-written, `packages/backend/src/routes/phone-compat.ts:L30, L35, L172-174`)
   - **What this is:** `KEEP_NAMES`, a keep-list for the secret-name rule, and `PUT /api/statuses/:who`.
   - **Problem:** `KEEP_NAMES` is an empty set ("none today"), with two test lines guarding it. The PUT route answers `404 {error:'not_found'}`, which is exactly what the new catch-all in server.ts:L315 already answers, and the phone never calls it (its statuses file is "read only").
   - **Fix:** Delete both and their test lines. About 10 lines.
   - **If we skip it:** Small, but a reader wonders what the keep-list protects.

9. **Leftover state in the layout store and helpers** (Sanctum-written, `packages/frontend/src/store/layout.ts:L11, L24, L36, L43`, `packages/frontend/src/lib/layout.ts:L5, L10`)
   - **What this is:** The rooms app's record of the layout choice.
   - **Problem:** `confirmed` is written in three places and read by nobody (App.tsx uses `atLoad !== null`). `ROOMS_PATH` has no user. `layoutFromPreferences` checks `layout_choice === false`, but the server already sends `layout: 'rooms'` on a tenant host (api.ts:L1915).
   - **Fix:** Delete the field, the constant and the extra check. About 6 lines.
   - **If we skip it:** A reader looks for who uses `confirmed` and finds no one.

10. **The same "close and go back to the bubble" written three times** (Sanctum edit in carried `packages/phone/src/components/MessageBubble.tsx:L522-527, L945-951, L1096-1110`)
    - **What this is:** Escape on the bubble, on the tray and on the reaction sheet.
    - **Problem:** Each handler resets a different subset of the five `show*` flags and refocuses `swoopBubbleRef` by hand.
    - **Fix:** One `closeTray()` that resets all five and refocuses; call it from the three handlers and from the `No` buttons. About -6 lines, and the subsets cannot drift.
    - **If we skip it:** A new popup state is reset in one place and left open in another.

11. **Comments that restate the code at length** (Sanctum-written; examples `packages/backend/src/routes/phone-compat.ts:L19-26, L50-52, L94-97`, `packages/frontend/src/lib/layout.ts:L19-21, L35-36`, `packages/frontend/src/lib/commandCenterOn.ts:L1-3, L12`)
    - **What this is:** Block comments of four to eight lines over short functions.
    - **Problem:** They repeat the list the code spells out (the secret-name rule lists every suffix the arrays below already list), and one is wrong: `commandCenterOn.ts:L27` says `forgetCommandCenterAnswer` is "For tests", but App.tsx:L660 calls it on every save.
    - **Fix:** Cut each to the one "why" line, and fix the wrong one. About -25 lines.
    - **If we skip it:** Comments and code drift, as the wrong one already has.

Verdict: Ship. Fix 1, 2 and 3 first if possible; they are the bulk of the dead and duplicated code.

Lean: -1100 lines possible (about 400 LockClock, 200 dead carried exports, 170 connect_allow, 35 shared picture rules, 20 duplicate fetches, 35 text-matching tests, 9 native stub, 10 phone-compat stubs, 6 layout leftovers, 6 tray close, 25 comments).

Not checked: Sanctum's edits made inside the four "carry" import commits for the 34 carried files whose imported copy already differed from the upstream hash (no upstream copy here to diff against); I did not run tsc or the tests; docs, NOTICE and package-lock were not reviewed.
