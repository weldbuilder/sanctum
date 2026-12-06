SHIP

# Verify: cleanup of bash/setup-markers (6c6bb7a..233dd3f)

13 commits, 28 files, +109 -133. Everything that ran the app or tests ran inside `unshare -Urn` with only `lo` up, a local model stub on 127.0.0.1:4599 (every reply 503) and a local Mind stub on 127.0.0.1:4601. No real model or speech call was made: the model stub logged 108 `POST /v1/messages` and 30 probe requests, all from the app's own background jobs, all answered 503 locally.

## Blockers

None found.

## Smaller findings (each with a concrete case)

1. **A deeply nested report now crashes the client-error handler (500) where 6c6bb7a answered 413.** `POST /api/client-errors` with `{"route":"/files","message":[[[[...100,000 deep...]]]]}` (200 KB): 6c6bb7a gives 413 and logs nothing; the tip gives 500 and the error handler writes 11 lines (`Unhandled error: RangeError: Maximum call stack size exceeded` and ten frames, 402 bytes). The same for a deep `route`, and for chunked uploads. `String(v)` in `clean()` recurses on the nested array. Bounded (rate limit 10 a minute, 402 bytes a time), so not a blocker. A one-word fix is `typeof v === 'string' ? v : ''` in `clean`, if wanted.
2. **The same for `cleanHidden` (finding 8).** `PUT /api/preferences {"ui":{"hidden":[<100,000-deep array>]}}`: 6c6bb7a 400 `"object" is not something that can be hidden`; tip 500 `Failed to save preferences` (nothing written, sanctum.yaml unchanged). Also `[["files"]]` now answers `ui.hidden: "files" is not something that can be hidden`, which names a hideable id and is wrong. Only reachable by a hand-made request; the Settings screen sends known ids only. Nothing reads the old text: the one test on it (`preferences-save.test.ts:151`) uses a string id, which is unchanged.
3. **The doc comment fault that finding 4 fixed in doctor was made again in `scripts/setup-lib.mjs:1042-1043`.** `identityPlaceholders` was inserted between `AUTH_KEY_IGNORED_LINE`'s doc comment and the constant, so that comment now sits stacked on top of the new function's own.
4. **The HTML comment regex is now written twice.** `HTML_COMMENT` was made private in `identity/source.ts:116` (still used there by `uncommented`), and `setup-lib.mjs:1046` writes the same `/<!--[\s\S]*?-->/g` inline. Before, `blanks.ts` imported the one copy.
5. **The 4 KB body limit on `/api/client-errors` is gone (as the review asked), so bodies up to the app's 10 MB `express.json` limit are read.** The brief says never to remove a resource limit; the review judged this one protected nothing. Measured: what is logged stays capped (below), so this is an owner decision, not a fault.
6. **Route over 80 characters with an odd character after the 80th now logs `route=unknown`** instead of the first 80 characters (the client no longer cuts to 80 before the server's character test). Cosmetic.
7. **Client-side hash stripping has no client test left.** The deleted `caps the report` test was the only client test with `'/mind#top'`. The surviving boundary test covers `'/files?x=1'`, and the server test covers `#` (`cleanRoute('/files?name=Sam#x')`), so the log is still covered.

## What held

### 1. The Mind room bug, in a real browser (Chromium, real built servers, both commits side by side)

| Case (390x844, scale 2) | 6c6bb7a | 233dd3f |
|---|---|---|
| `/mind` direct load, Mind off, surface answer delayed 300 ms | error card, React #310, client-error report posted | room renders, no page errors |
| reload on `/mind`, Mind off, 300 ms | error card, #310 | renders |
| `/mind` direct load, Mind connected (stub answering, setup item `ready`), 300 ms | error card, #310 | renders |
| reload, Mind connected, 300 ms | error card, #310 | renders |
| `/mind` direct, 0 ms or 10 ms added delay | renders, no error (does not reproduce) | renders |
| `/mind` direct, 50, 150, 400, 1500 ms | error card, #310 each time | renders (1500 ms checked) |
| Home to Mind by the menu link, Mind back to Home, browser Back (0 and 300 ms, off and connected) | renders, no error | renders, no error |
| `/mind/observatory`, `/files`, `/browser`, `/home`, `/settings` direct | renders, no page errors | renders, no page errors |

React error #310 is "Rendered more hooks than during the previous render". Plainly: at loopback speed with no added delay the crash did **not** reproduce on 6c6bb7a; it needs the `/api/mind/surface` answer to arrive at least about 50 ms after the room first paints, which a phone over a network will often see. The delay was added with Playwright request interception, not in the app. Why in-app navigation from Home did not crash on 6c6bb7a even with 300 ms was not determined. The only console errors on either side were the Google Fonts stylesheet (no network) and a 404 that both commits share.
Before and after: `.review/ponytail/setup-markers-mind.png` (left 6c6bb7a, right tip).
The builder's new test fails against 6c6bb7a's `MindView.tsx` (`expected +0 to be 1`) and passes on the tip: ran it.

### 2. The cuts, finding by finding

| Finding | Check | Result |
|---|---|---|
| 2 picture sentence in shared | setup-status identical old/new; `/files` notice text identical in browser | same |
| 3 types moved, `SettingsTab` renamed | `git grep` of the whole tip for `SettingsTab\b`, old type declarations, `lib/setupStatus` imports of the types | none left; only `@sanctum/shared` declares them |
| 4 blank reader shared | old backend `identityPlaceholders` against tip `setup-lib` on 6 files (blanks, HTML comment, unclosed comment, inline code, fenced and unclosed fence, `<< >>`, nested, unclosed, split over a line, hidden file, image); doctor `identityBlanksIn` old against new | identical everywhere; backend endpoint's first three blanks match doctor's order |
| 4 doctor tenant line | doctor old/new on a household layout with tenants `echo` (14 blanks) and `sam` (none) | tip prints the same WARN as the process line, naming the first three blanks and "Edit the files in Settings, You & them."; `sam` silent on both; sensible |
| 5 client errors | 24 hostile cases plus a flood, old against new (table below) | capped, no query or hash ever logged; differences listed above |
| 6 test hook gone | route test now mocks `liveSources`; live endpoint compared in 4 states | identical |
| 8 `cleanHidden` | 21 inputs old/new | same for empty, known, reordered, duplicates, unknown ids, non-lists; differs only in `bad` text for non-string entries (`5`, `null`, `[object Object]`, `true`, `files`, empty) and throws on 100,000-deep nesting |
| 9 `loaded` gone | nothing reads it (grep); tests switched to `confirmed` | held |
| 10 one hidden read in the menu | menu markers identical in every browser case | held |
| 11 `hide` dropped | pure: 24,358,912 cases (each of pictures, mind, browser, memory in ready / needs_setup / degraded / off or absent, every subset of the 12 hide ids, 6 routes, dismissed or not; plus `picturesMarker`, `tabItems`, `tabMarkers`) | 0 differences |
| 11 in the browser | 3 server states x 6 hidden lists x 3 rooms + dismiss-and-return, Ember and Hedgewitch, 1440x900: 126 screenshot pairs | DOM identical in all 108 rows; every pixel difference is the Files card printing the harness folder name (`run-old` / `run-new`) or 2 to 60 pixels of value 1 (antialiasing noise that flips both ways) |
| 12 Home note | the only writer (`App.tsx` Guarded) always sets `hiddenId`, also on phone-step2 | held |
| 13 identity branches | pure and endpoint | same |

Browser states used: S1 Mind `ready`, Pictures `needs_setup`, Browser `needs_setup`; S2 Mind `needs_setup` (off), Pictures `ready`, Browser `ready`; S3 Mind `degraded` (key refused), Pictures `off` (app writes off), Browser `needs_setup`. Ring, dot, notice, dismissal, and the hidden-room redirect note showed and hid the same on both commits.

Client-error hostile bodies (204 = logged one line):

| Body | 6c6bb7a | tip | tip log line |
|---|---|---|---|
| small report | 204 | 204 | 62 B |
| route with `?q=secret#token` / `#sk-...` / `%3F` / control char before `?` | 204 | 204 | path only or `unknown`; no secret text in any log |
| route 1 MB, message 1 MB, message 5,000 (the deleted test), 200k-item array | 413 | 204 | at most 238 B |
| stack 10,000 lines | 413 | 204 | 925 B (20 lines) |
| one 2 MB stack line | 413 | 204 | 248 B |
| wrong types (route array, message object, stack number) | 204 | 204 | same line |
| deep message / deep route 100,000 | 413 | **500** | 11 lines, 402 B |
| deep stack 100,000 (stack ignored when not a string) | 413 | 204 | 39 B |
| 5 MB padding | 413 | 204 | 39 B |
| 11 MB body | 400 | 400 | body parser line, 72 B |
| chunked small / chunked 1 MB message / chunked deep 3,000 / chunked deep 100,000 | 204 / 413 / 413 / 413 | 204 / 204 / 204 / **500** | capped |
| form-encoded, top-level array, `null` | 204, 204, 400 | same | same |
| 200 concurrent | 10 x 204, 190 x 429 | 10 x 204, 190 x 429 | 10 lines, 1,300 B each side |

Largest possible logged line on the tip: about 4.4 KB (route 80, message 200, 20 stack lines of 200). It cannot be made to write unbounded data.

### 3. `/api/setup-status`

Identical old against new in 4 states (S1 to S3 compared as parsed JSON, the fresh state by eye): fresh (Mind off), Mind connected, S2, S3 (pictures ready/off/needs_setup; mind ready/needs_setup/degraded; browser ready/needs_setup; identity blanks present).

### 4. Deleted tests

| Deleted test | Rule | Still covered by |
|---|---|---|
| `client-errors.test.ts` "refuses a body over 4 KB and logs nothing" | the 4 KB cap | none: the rule was removed on purpose (finding 5). What is logged: `client-errors.test.ts` "keeps the path only, the message cut to 200, and at most 20 stack lines" |
| `RouteErrorBoundary.test.tsx` "caps the report: message 200, stack 20 lines" | client caps, and `/mind#top` to `/mind` | caps removed on purpose; query strip: "posts the route and message once per error" (`/files?x=1`); hash strip: server test only (smaller finding 7) |
| `imageGen.test.ts` "the not-configured line is the backend hint for pictures, word for word" | the two sentences match | no test needed: both now import the one constant from `@sanctum/shared` |

Changed, not deleted: `hidden.test.ts` asserts `confirmed` where it asserted `loaded`; `setup-status.test.ts` mocks `liveSources` instead of setting the hook.

### 6. Tip in the namespace

| Step | Result |
|---|---|
| `npm run check` | exit 0 |
| `npm run build` | exit 0 (both commits) |
| `npx vitest run --maxWorkers=2 --minWorkers=1` (load 10 to 12 on 4 cores, so 2 workers) | tip 308 files, 4,942 passed, 2 skipped; 6c6bb7a 308 files, 4,944 passed, 2 skipped (3 deleted, 1 added) |
| `scripts/browser-mcp-filter.test.mjs` "duplicate id", alone, 10 times each | tip 10/10 pass, origin/main 10/10 pass, at load 10.5 to 11.4 |
| same, with 10 extra CPU spinners of mine for 2 minutes | tip 4/4 fail, origin/main 3/4 fail, at load 11.5 to 20.7 |

The test and the filter it runs are byte-identical on origin/main and the tip. It is load-only: the slow fake answers 400 ms after it receives the call, and the third request is sent 700 ms after the first, so slow process start-up leaves id 7 still in flight and the third call gets -32600 instead of -32601 (the failure seen: `seven[1].result` undefined). It fails the same way on origin/main.
`prompts/wakes/` (created by the running servers) was moved to scratch before vitest.

### 7. Hygiene

All 13 commits: author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, subject only, no trailers. No email addresses and no personal names added in the diff. Nothing under `packages/frontend/src/theme`, `public/skins` or `theme-hedgewitch.css` changed.

### 8. Lean

- `setup-lib.mjs`: the stacked doc comment (finding 3 above) should not exist.
- `source.ts`: the private `HTML_COMMENT` plus the inline copy in `setup-lib.mjs` (finding 4 above): one of the two is extra.
- `MindView.test.tsx` +17 lines of store mocks for the required bug test: justified.
- `setup-lib.d.mts` +1, `ui.ts` types block, `blanks.ts` 10-line wrapper: needed.
- `noticeFor` kept (finding 11 only half done): one extra exported one-liner, as before.

## Descendant branches (for the next builder)

Trial merge of 233dd3f into each, in a throwaway worktree, never pushed.

| Branch | Conflicts | Mechanical resolution | `npm run check` after |
|---|---|---|---|
| origin/bash/phone-layout (2eff063, 52 commits on 6c6bb7a) | 1: `packages/shared/src/ui.ts` | both sides appended at the end of the file: keep the branch's `ui.layout` / `security.connect_allow` block, close `knownConnectAllow` with its `}`, then the tip's `SetupState` / `SettingsTabId` / `SetupItem` block. Note: the conflict hunk splits `knownConnectAllow`'s closing brace; "keep both" by text alone produces broken code | exit 0, no type errors |
| origin/bash/phone-step2 (41209f2, contains phone-layout, 140 commits on 6c6bb7a) | 1: same file, same shape | same | exit 0, no type errors |

Auto-merged cleanly: `App.tsx`, `doctor.mjs`, and on phone-step2 also `setup-status.ts` (its `currentSetupStatus` returns `voice_typing` too; it keeps the tip's one-argument `liveSources`) and `setup-status.test.ts`.
Moved or removed names, each checked against the merged trees: `PICTURES_NEEDS_SETUP`, `SetupState`, `SettingsTabId`, `SetupItem`, `identityPlaceholders`, `HTML_COMMENT`, `CLIENT_ERROR_BODY_MAX`, `setupStatusHooks`, `liveSources`' signature, `useHidden.loaded`, `ROOM_MARKERS`' shape: neither branch's own commits use any of them, so the type errors they cause: none. `hiddenNote` on phone-step2 still always carries `hiddenId`.

## Not verified

- The descendants' test suites after the merge (type check only; their node_modules were removed for disk space).
- Phone width for the finding 11 matrix (desktop 1440x900 only; the Mind screenshots are 390x844); skins other than Ember and Hedgewitch.
- The Generate button's own marker in the browser (covered only by the pure `picturesMarker` comparison).
- Why Home to Mind in-app navigation did not crash on 6c6bb7a.
- Docker image or a deployed install; only `node packages/backend/boot.mjs` from the built worktrees.
