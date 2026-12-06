SHIP (no blocker found. The cleanup broke nothing I could reach in a real browser, in the API or in the tests. Some test guards are weaker now; see Should fix.)

# Verify: cleanup of bash/phone-layout (0d3f14c..a0e7d3a)

How it was run: Chromium (Playwright 1.63, /opt/pw-browsers) against production builds of 0d3f14c ("old") and a0e7d3a ("new"). Each build ran as `node packages/backend/dist/server.js` with a scratch DB and a local Anthropic Messages stub (it answers "Hello from the stub."). Everything ran inside one held `unshare -Urn` namespace. `lo` was brought up with a Python ioctl; loopback connect was checked OK and 1.1.1.1 was checked unreachable. ANTHROPIC_BASE_URL pointed at the stub. No real model or speech call was made. node_modules were hard-link copies (`cp -al`) of the same lockfile, because the disk had 1.9 GB free at the start. Evidence is in `.review/ponytail/phone-layout-evidence/`.

There are no `phone-layout-*` verdicts on `origin/bash/rebuild-notes` (only phone-step2-*). This is the first verdict for this branch.

## Blockers

None.

## Should fix (the cleanup weakened these guards)

1. **Deleted tests leave realistic mutants alive.** Each mutant below was killed on 0d3f14c and passes the whole relevant suite on a0e7d3a:
   - The reaction row stops wrapping, grows upward, or loses `w-max`. The date chip is always `invisible`. (These were the message-tray class asserts.)
   - The reaction text cell gets a fixed width or wraps, or the glyph cell loses `w-4`. (These were the reaction-cell class test.)
   - The service worker `CACHE_NAME` goes back to `sanctum-shell-v31`, or equals `SKINS_CACHE`. Nothing guards the cache name any more.
     - Impact, read from sw.js and not run: navigation is network-first and the cache is only the offline fallback, so a wrong name does not strand an online user on an old app.
     - An unchanged name keeps an old `/` as the offline fallback.
     - A name equal to the skins cache lets skin eviction drop the shell.
     - Low risk, but nothing in the suite would notice.
   - `layout.ts` `isFirst = true` (a later read decides `atLoad`). The rewritten "slow" test now shares the in-flight read, so it no longer catches this. Today the only path to it is a fresh read after a save, racing a slow first read.
2. **The keyboard path of the tray has no test** (the builder says so too). Each of these passes all 297 phone tests: bubble Escape no longer closes, tray Escape no longer closes, `closeTray` no longer refocuses, and Enter/Space no longer open. Enter/Space was also uncovered on old. In the browser, all of them work on both builds (table below).
3. **The new App wiring has no unit test.** Each of these mutants passes the frontend suite:
   - layout read started before hidden (that would make 2 requests on open);
   - a save that does not force a fresh read;
   - a save that does not forget the Command Center answer;
   - `commandCenterOn` remembering a failed read.

   My browser run covers the behaviour (section 6) but nothing in the suite pins it.

## Smaller findings

- **The builder's claim about focus is wrong.** It says layout now refreshes on focus only within a 30 s rule. Measured on both builds: layout re-reads on every return to the tab.
  - Old: 2 requests per return (the focus event and the visibilitychange event each fetch).
  - New: 1 request per return.
  - Nothing is staler. Details are in section 6.
- **A tenant-shaped body that says `phone` now redirects.** The cleanup removed the `layout_choice === false` check (review finding 9).
  - Measured with a route that rewrote GET /api/preferences to `{layout:'phone', layout_choice:false}`: old stays on /home, new goes to /p/.
  - The real server always answers `rooms` when tenancy is on (api.ts), so only a misbehaving server reaches this. The review accepted it; it is defence in depth that is gone.
- **`security.connect_allow` is now ignored without a word.**
  - A config file that still holds `security: { connect_allow: [...] }` starts cleanly, with no log line.
  - The CSP stays the default: byte-identical on all 7 paths.
  - Preferences saves keep the block intact in the yaml (rewritten in block style, entries quoted).
  - A `security` key in PUT /api/preferences is now ignored with 200, `written: []`. Old validated it (400) or wrote it.
  - An operator who had a valid entry silently loses it, with no warning that the key is dead.
  - Tenancy: `security` is now an ordinary inherited key. `inheritedBase` and `overlay` are used only in memory (tenancy/config.ts, api.ts, doctor, setup-apply). Nothing reads `security`, so it is harmless today. It is not harmless if the feature returns without putting `security` back in the INHERIT_TABLE process-only row.
- **`closeTray` is applied partly.** The reaction sheet's Escape handler and the two "No" buttons still reset flags and refocus by hand. Commit 88e93cd is +7/−3, against a predicted −6.
  - There is also a behaviour change: Escape on the bubble now also clears the reaction sheet and the delete/reroll confirms. Old cleared only `showActions`, so a confirm could come back up the next time the tray opened. I think the new behaviour is better.
- **Some carried files keep an old "Modified for Sanctum" line** that does not mention the new cut. For example, socket.ts says "no toys or voice" and use-settings-state.ts says "no push, no desktop". The header test passes. Apache 4(b) only needs a notice that the file was changed.
- **A pre-existing race, not caused by the cleanup, measured the same on both builds:**
  - Steps: a slow non-forced read (2 s) is in flight, the person hides Files, the save forces a fresh read.
  - Result: the slow pre-save answer lands last and overwrites the hidden list, so Files shows again until the next refresh.
  - Old and new are the same: `filesLink` was 2 after the save on both.
- **`readPreferences` shares one in-flight read whatever `base` or `fetcher` the caller passes.** Only `commandCenterOn`'s tests pass a custom fetcher. Latent.

## What held

| Check | Result |
|---|---|
| 1 Phone app at 390x844, both builds, each shot twice, with a fixed clock (2026-12-06 09:41 UTC) and a reseed before every scene | 132 images in 82 scenes. **131 are pixel-identical old against new.** The other one, `send--sent`, differs only in the server-stamped time of the new message (bbox 155..340 × 533..646). It differs by the same amount between two runs of the same build (noise 237 and 259 px). 0 console errors and 0 page errors in all 4 runs |
| 1 Scenes | Lock screen: 9 faces × 5 sizes, plus 9 faces at top and low. Settings, Lock screen pane (the LockPreview of every face) at each size, scrolled through. Settings root, Theme, Look & feel (send-icon choice), Home, You, Layout tab. Home, Apps (same order: Games, Messages, Settings), Games. Message list top, middle and bottom (whispers, `-# -#`, `***-# x***`, heading, list, bold and italic, code, link, picture thumbnail, video player, long shortcode reactions). Tray by mouse (open, close, the user's own bubble). Tray by keys. React sheet and reacting. Emoji picker open and close. Typing and sending (the stub reply shows) |
| 1 Keys (focus probe, identical on both builds) | Enter opens with focus on the bubble. Escape closes with focus on the bubble. Space opens. Tab reaches "React". Escape in the tray closes it and focus returns to the bubble. Enter on React opens the sheet with focus on the first preset. Escape closes the sheet and focus returns to the bubble |
| 2 Removed names | No reference left to any of the 30+ removed exports in the tip (git grep over all packages, scripts and docs, string and JSX included). The phone production build (vite 7) has no warnings apart from the chunk-size one that was already there. No phone service worker exists. The CSS lost 33 classes, and each was used only by deleted code or test files (checked by grep) |
| 2 Now dead (lean) | `lockWeatherAt` and `lockWeatherLook` in types.ts are read by nothing. `LockPreview` takes `position` and `at` and ignores them (it did so before too). Phone `ClientMessage` in aerie-shared/protocol.ts is not referenced. `isClientMessage` in packages/shared/src/protocol.ts has no caller. `withClockAt` is only used by its test (already so on old) |
| 3 Carried rules | Every edited carried file keeps the Aerie first line and has a "Modified for Sanctum" second line. The only file deleted whole is native.ts, a sanctumOnly entry, removed from carried.json in the same commit (a8d7089). carried.json matches the tree (214 = 214, checked by script). NOTICE is unchanged. headers.test.ts passes |
| 4 CSP | Byte-identical headers (CSP, COOP, CORP, HSTS, X-*, Permissions-Policy) on `/`, `/p/`, `/api/health`, a rooms asset, a phone asset, an unknown `/api` path and `/sw.js`, for a default install and for new with a `security` block |
| 4 GET /api/preferences | Identical apart from `security` and `sources['security.connect_allow']`, which are gone |
| 4 PUT /api/preferences | The full draft echo writes nothing, and `ui.layout` and `ui.hidden` writes match on both builds |
| 5 Pictures | 200,034 inputs. A fixed table covered data:, DATA:IMAGE, blob:, file:, http(s), svg, `__proto__`, 2,000-deep objects and arrays, 2 MB and 5 MB strings, and wrong types; the rest were random nested blobs. **0 differences** between old server `leaveOutPictures` and new shared `leaveOutInlinePictures`, and 0 between old phone `leaveOutInlinePictures` and new (the phone code was byte-identical already) |
| 5 Live check | PUT then GET /api/app-settings with mixed pictures and secrets: identical stored copy on old and new |
| 5 Resolution | `@sanctum/shared` resolves in the phone production build and in `vite` dev: the alias maps it to `/p/@fs/.../packages/shared/src/index.ts`, served 200. tsc in the phone package passes. There is no package.json dependency; the workspace symlink plus the alias and path make it work |
| 6 Preferences reads, old → new | App open: **3 → 1**. Each return to the tab: 2 → 1, within 30 s too. After 31 s: 4 → 1. A save: 3 → 1, and that read is fresh (body has `hidden:['files']`). The menu drops Files at once and after a reload on both. Slow 2 s open: 3 → 1, same result. A 500 or a network error: 3 → 1 during the failure, no new errors, and the next focus after the stale time recovers on both. Two tabs: tab A on focus within 30 s still shows Files on both builds (the hidden list's 30 s stale time); after 31 s both drop it |
| 6 Layout changed on another device | Settings ▸ Look is open. Nothing changes until the tab is focused. On focus the radio turns to Phone and "Open the phone layout" appears, on both builds (old with 2 requests, new with 1). Changing it back and focusing again within 30 s also updates at once on both. There is no redirect until the next load at `/` |
| 6 Redirect | Layout phone: `/` goes once to `/p/` on both builds (navs `/`, `/`, `/home`, `/p/`). `/settings` stays put. `/p/` never redirects. Layout rooms: `/` ends at /home. No loop |
| 7 Routes | Unauthenticated, PUT/GET/DELETE `/api/statuses/echo`, PUT `/api/statuses` and an unknown `/api` path all answer **401 on both builds**. The brief's "now 404 unauthenticated" is not what the real server does: the main router's gate answers first. Authenticated, all answer `404 {"error":"not_found"}` on both. Nothing calls PUT /api/statuses (grep of the phone, frontend and scripts). No new existence leak |
| 8 Mutants | 36 mutants on the tip: 12 killed and 24 survived. Kept guards: shared pictures (`customEmojis`, `modeWallpapers`), the server not stripping pictures, readPreferences fresh/share/forever, a failed hidden read, `spotOf` clamping (so `lockClockAtOf` does cover what the `lockWeatherAtOf` test covered), the whisper italic marker, the catch-all 404, Tab not reaching a closed tray. The survivors that the cleanup caused are listed under Should fix |
| 8 Survivors that also survived on old (not caused by the cleanup) | Enter/Space; `spotOf` non-finite; whisper `{1,3}` (killed on old only by the header hash, not behaviour); a list holding a picture being kept; a case-sensitive picture regex; the phone not calling `leaveOutInlinePictures` (the server still strips); `apikey` dropped from the secret rule |
| 9 Merge 0d3f14c | It equals `git merge-tree 2eff063 3f981b2` except ui.ts. ui.ts is the union of both sides (layout and connect-allow plus `PICTURES_NEEDS_SETUP` and the setup-status types). The other files both sides touched (preferences-save.test.ts, App.tsx, doctor.mjs) auto-merged with nothing lost or duplicated |
| 10 Tip in the namespace | `npm run check` passes. `npm run build` passes (all packages including phone). Full `npx vitest run --maxWorkers=2` (load 3–4): **379 files, 5,334 passed, 2 skipped, 0 failed**. That matches the builder's 5,334 |
| 12 Hygiene | 29 commits in 2eff063..a0e7d3a, all with author and committer `Bash <339706802+weldbuilder@users.noreply.github.com>`, one-line subjects, no body and no trailers. No email addresses and no personal names in the added lines (only Echo and Sam). Nothing under frontend/src/theme, public/skins or theme-hedgewitch.css changed |

## Descendant merge (trial only; never pushed; worktree removed)

I took `origin/bash/phone-step2` (41209f2), merged a0e7d3a, then merged `origin/bash/voice-server-limits` (e8e2775).

**Phone-layout side (merge of a0e7d3a): 3 conflicts. After a mechanical resolution, 0 type errors and 0 failing tests.**

| File | Conflict | Mechanical resolution, and the decision for the next builder |
|---|---|---|
| packages/shared/src/index.ts | step2 `./dictation-box.js` against `./pictures.js` | Keep both at this step. After the voice merge: `./ui.js`, `./voice-end.js`, `./pictures.js` (dictation-box.js is gone on the voice side) |
| packages/phone/src/components/message-tray.test.tsx | step2 kept, and extended, the reaction-row and date-chip class asserts and added "a long reaction name" (min-w-0, max-w-full, text-ellipsis) | I kept step2's side. The cleanup's rule (finding 5) says delete the class-string asserts. Decide whether step2's new ellipsis assert goes too, or becomes a behaviour test |
| packages/phone/src/lib/reaction-cell.test.ts | step2 extended the class test (inline-block, max-w-full, min-w-0, overflow-hidden, text-ellipsis, no shrink-0) | I kept step2's side. Same decision as above |

- With that resolution, frontend and phone tsc are clean. Phone, shared, frontend, phone-compat, preferences-save/tenant, settings-truth, server-phone, inherit and settings tests: **148 files, 1,288 passed**.
- No step2 file references any name this cleanup removed. I grepped for every removed export, `security`/`connect_allow`, `KEEP_NAMES`, `confirmed` in the layout store, `ROOMS_PATH`, `isNativePlatform` and `lib/native`, and found none.
- The merged package-lock equals a0e7d3a's.

**Voice side (merge of e8e2775):** 6 conflicts: UPGRADE.md, CONFIGURATION.md, voice-recording.test.ts (2 hunks), ws.ts (3 hunks), shared index.ts, shared protocol.ts. After the resolution in verify-voice-server-limits.md, the 6 tsc errors (namesOpenRecording ×2, voiceTuning ×3, boxAfterDictation and landTranscript) and the **23 failing voice tests** are exactly the ones those notes list. No phone-layout name is involved.

## Lean (one line each)

- `readPreferences.ts` is 18 lines, not 87. Commit 8d3b3f3 is +87/−36 overall, and 43 of those lines are its test. A module that shares the in-flight read is a reasonable smallest design (the review's "hidden hands the body on" would tie layout to hidden's 30 s stale time). The `base` and `fetcher` parameters exist only so `commandCenterOn`'s tests keep working.
- readPreferences.test.ts's first test partly repeats layout.test.ts and commandCenterOn.test.ts. It is acceptable because it is the only test of "one request on open".
- `lockWeatherAt` and `lockWeatherLook` (types.ts), `LockPreview`'s `position` and `at` props, phone `ClientMessage`, shared `isClientMessage` and `withClockAt` are now dead or test-only and can go.
- `closeTray` added 3 lines net. Routing the sheet's Escape through it as well would have made it pay.
- Nothing else was added that should not exist.

## Not verified

- A real tenant or household server in the browser. I used a rewritten preferences body instead; the server side is read from api.ts.
- Safari or Firefox. Only Chromium at 390x844.
- Picture thumbnails and the video with real media. The PNG was 64×48 and the "video" was a stub file, so the player shows 0:00.
- Wallpaper upload flows in the phone Settings. I took screenshots only.
- The deleted LockClock drag and weather code paths. They were never rendered, and `grep "<LockClock"` finds nothing.
- The full vitest on 0d3f14c. Only the mutant scopes were run there.
- `scripts/setup-inherit.mjs` with a real multi-tenant `security` block. Inferred harmless from reading the code.

Scratch, scripts and logs: /tmp/claude-0/s/894422419477/scratchpad/vc-phone/
