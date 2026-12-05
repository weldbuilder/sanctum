VERDICT: DO NOT SHIP (B3 is fixed, but a new blocker, B4: the fill counts growth ABOVE the screen as new content, so a reaction, an edit or late content on an earlier message, or a window 10 px narrower, drops a reader who is 9-30 px up by 32-124 px. The control and round 3 move them under 1 px)

# Verify bash/notice-spacing round 4 (8c23319) against 7cf5422 (round 3) and f233dcf (control)

Tip checked: 8c23319, fetched by name (`origin/bash/notice-spacing` = 8c233197). Numbers are measured unless marked
"inferred". Evidence: /home/user/sanctum/.review/ns4/.

## Blocker

**B4. Content that grows above the screen eats the hold, and the reader is dropped by the held amount.**

Repro (Ember, 390x844, DSF 2, long thread):
1. Scroll to the bottom and show the long upload error.
2. Scroll up 20 px and let the notice go on its timer. The padding is held (234.47 px, base 102). The reader sits
   9 px from the end.
3. With no scroll, do one of these:
   - a reaction arrives on a message above the screen (`message_reaction_added`);
   - a message above the screen is edited longer (`message_edited`);
   - 3 px or 40 px of late content appears inside a message above the screen (simulated by adding a div, like an image
     or a font loading);
   - the window gets 10 px narrower (text above re-wraps; Ember 390 only, Library did not re-wrap at -10).

Measured: how far a message near the middle of the screen moved. Same steps on each build; the control reader is at
the same offset with no notice ever.

| Case (390) | Tip, 9 px up | Tip, 30 px up | Control f233dcf | Round 3 7cf5422 |
|---|---|---|---|---|
| Reaction above | **123.45** | **102.45** | 0.45 / 0.55 | 0.45 |
| 3 px of content above | **123.44** | 0.56 | 0.44 | 0.44 |
| 40 px of content above | **123.44** | **102.44** | 0.44 | 0.44 |
| Message above edited longer | **123.77** | **102.77** | 0.23-0.48 | 0.77 / 0.23 (Ember) |
| Window 10 px narrower (Ember) | **98.56** | **77.56** | 0.44 | 0.56 / 0.44 |
| 1 px taller, then a reaction above | **124.45** | **103.45** | 0.45 | - |

| Case (1440) | Tip, 9 px up | Tip, 30 px up | Control | Round 3 |
|---|---|---|---|---|
| Reaction above | **52.94** | **31.94** | 0.06-0.94 | 0.06 |
| 3 px of content above | **53.56** | 0.56 | 0.44 | 0.56 |
| 40 px of content above | **53.56** | **32.56** | 0.44 | 0.56 |
| Message above edited longer | **52.72** | **31.72** | 0.28 | 0.28 |

- Ember, Library, Hedgewitch and Celestial (night) give the same numbers to within 1 px (176 tip runs, 176 control runs,
  88 round-3 runs; p1/anchor-report.txt, p1/anchor-report-t-vs-o.txt).
- In every tip row the padding ends at base and the reader at 0 px from the end.
- One round-3 outlier: Library 390, message edited longer, 9 px up, moved 123.77 on 7cf5422 too. All other round-3
  rows moved under 1 px.
- Picture: row 3 of /home/user/sanctum/.review/ns4/fill-and-b3-390.png. The tip moves the marked message +123 px; the
  control moves it +0.

Mechanism (inferred from the code, consistent with the measured distances):
- `fillHoldWithContent` measures where the end-of-thread marker sits. That moves for growth anywhere in the thread,
  above the screen included.
- The browser's scroll anchoring keeps the screen still by moving scrollTop down by the growth g. The fill then takes
  g off the padding below the reader, so the reader's distance to the end becomes 9 - g.
- g = 1-8: the anchoring scroll event arrives with the reader inside the 8 px scroll slack. `releaseHoldIfDue(area,
  'scroll')` then releases and re-pins, so B3 comes back through the scroll path.
- g > 9: the browser clamps the reader, and the deferred release runs 400 ms later.

Why it matters:
- None of these needs the reader to do anything: a reaction from the companion or another device, an edit, an image or
  font loading in history, a desktop window dragged narrower.
- The reader is 9-30 px up, and the conversation drops by up to the whole reserve.

Harness note: my first anchor run used Playwright's fixed clock. That freezes `Date.now()`, so the 400 ms quiet check
never passes. That run showed only the clamp part (25-37 px; p1/anchor-*-frozenclock.jsonl). Every run that streams or
grows content was repeated with a real clock (NS4_REALTIME=1). All numbers above are from the real-clock runs.

## Non-blocking findings

- **N14. When a short reply or message ends, the thread drops in one frame.**
  - A reply shorter than the hold fills part of the blank. About 400 ms after it ends, the rest is released and
    re-pinned.
  - Reader 9 / 20 px up, one-frame drop downward: 52 / 41 px (Ember 390), 53 / 42 (Library 390), 72 / 61 (Ember 320),
    34-42 on the other skins at 390.
  - The control follows the same reader upward in steps of 23-40 px.
  - In total the tip moves less (dev 31-62 against 99-112), but it moves the other way, and after the reply is done.
  - Long replies: the tip's biggest step equals the control's (49-50), and the total is far less (40-123 against
    173-266).
  - p1/fill-report.txt, fill2-report.txt, fill3-report.txt. I judge this non-blocking. It does contradict "nothing
    moves".
- **N15. Content shrinking under a held reader mid-stream moves more than on the control.**
  - Case: the last seeded message hard-deleted while a reply streams. Biggest distance from the start: 245 / 234 / 194 px
    for readers 9 / 20 / 60 px up; control 114 / 125 / 165.
  - A reader who was 142 px up when the notice went (parked 9 px from the end by the hold): 112 px on the tip, 0 on the
    control.
  - This is the B2 design: a release slide on top of a clamp, and the hold parks readers where a shrink can clamp them.
- **N16. The thread-switch flag outlives the hold.**
  - Steps: hold, switch to Garden plan and back, make a new hold, then a message arrives (or a reply starts).
  - The new hold is dropped whole on the first growth instead of being filled. At 390: +31 px at once (without the
    switch: fill, then +31 at 460 ms). A streamed reply: a 67 px one-frame drop (Ember) / 71 (Library) on the first
    token.
  - No visible difference at 1440.
  - Probable cause (inferred): when the new thread renders, its clamp scroll event releases the hold through the scroll
    path before the content observer clears `switching`. The flag is never reset after that.
  - Evidence: p4/stale-t.jsonl, p4/stale-probe.jsonl.
- **N17. Boundary at exactly 9 px.**
  - A reader 9 px up whose chat area grows exactly 9 px lands at the end without the browser moving them, and is
    released.
  - Drop: 133 px (390), 153 (320), 62 (1440). It is in the same family as the accepted clamp cases (+10 px clamps by
    1 px).
  - No case at 8 px or less released, at any scale factor.
- **N18. A notice that comes while the release is deferred re-pins the reader.**
  - The reader has been carried to the bottom by a streaming reply.
  - One-frame jump up: 92 px Ember / 89 Library at 390, 73 at 1440, for the long notice; 10-13 px (390) and 37 (1440)
    for the one-line notice.
  - The reader sees the reply and thread rise so the notice clears the last message, as any reader at the bottom does
    when a notice comes.
  - The control does not move, but its notice covers the last message by up to 104 px. This matches the builder's
    caveat (99 vs 85 there).
- **N19. Test survivors** (see below): N05b (scroll slack 20), N14 (quiet window 5 s), N17 (send release behind a dead
  condition).
- **N20. Celestial follow timing.** 5 mid-stream samples differ between tip and control, in both directions. The end
  states are equal. Same as pass 3; I read it as timing noise.
- **Server notes.** At 17:32 the server added a "rolling context check" system note to the seeded thread (t and c). It
  was the last message in runs after that. This changes `blank` values, not movement. I deleted it before the pictures.

## What held

- **B3 fixed.** Reader 9 and 30 px up; chat area taller by 1, 2, 4, 8, 9, 25 and 40 px; last message edited one line
  shorter (24.6 px) and much shorter (24-148 px).
  - Ember, Library, Cloister and Celestial (night), at 390, 320 and 1440, DSF 2: 216 runs.
  - **0 runs moved where the browser did not clamp the reader** (p1/b3-t-report.txt).
  - Every clamp case releases and slides by the held amount (the accepted B2 design).
  - Examples at 390, 9 px up: +1/2/4/8 move 0 (round 3: 125-132); +25: 149; one line shorter: 148.
  - 30 px up, one line shorter (no clamp): 0.
- **Fractional scale factors.** DSF 1, 1.25, 1.5, 2 and 3; hold offsets 9, 9.2, 9.4, 9.5, 9.6, 9.8 and 20.3; growth 1,
  8 and 9; Ember 390 and 320: 210 runs.
  - +1 and +8 never released.
  - +9 always released (N17).
  - Scroll positions snapped to whole px (parked at 9.0 in every run).
  - I found no sub-pixel case reading 0.5 px or less without a clamp (p1/dsf-t.jsonl).
- **Scroll events the reader did not cause**, other than B4:
  - focus on a button near the bottom: 0 px.
  - width +10 px: a reflow clamp; 147 px on the tip against 15 on the control (clamp family).
  - the list's own follow on a new message: tip 8-62 px against control 97-154, so the tip moves less.
- **B1 matrix.** 7 skins x 390 and 320 x offsets 0, 9, 20, 31, 32, 33, 60, 100, 142, 144, 300 and 600 x orders A and B;
  appear, grow, shrink, replace and the real timer.
  - 336 runs. **0 violations**: no reader outside 8 px moved more than 1 px. 0 at-bottom failures.
  - Two runs hit a closed page and were rerun (p3/matrix-t-report.txt).
- **B2 not regressed.**
  - Taller by 20, 60 and 200 from 9 and 20 px up (Ember, Library, Cloister and Celestial at 390; Ember at 1440 and
    320): 36 runs, 0 stuck, padding at base afterwards.
  - Edit shorter, hard delete, soft delete, keyboard-like -300/+300, hold made with the keyboard open, rotate and back,
    hold made in landscape then portrait (Ember and Library 390): 32 runs. None was left with blank at the bottom. Where
    the hold was kept (composer shrink, keyboard open and close), the reader was 9 px up, and three wheel ticks released
    it (p5/).
- **Commit 9e8cc07 (unrequested).** End with no scroll, stream cut with no end, generation stopped, socket dropped, thread
  switch mid-stream, Chat to Home to Chat mid-stream, reader scrolled to 4 px and to 1 px from the end during the
  stream, short final (Ember and Library, 390 and 1440).
  - 36 runs.
  - **0 left a hold after 3 s idle**: padding at base and blank normal in every run.
  - A real clock is needed for this (see the harness note).
- **The fill invariants.** 143 tip runs: tiny steps, a huge single step, restart mid-stream, stopped, delete, two replies,
  scrolling up and down during the stream.
  - Padding never rose.
  - It never went below base or above base plus the reserve.
  - 0 ResizeObserver loop errors.
  - The thread is never left held.
- **Thread switch** (messages fetch delayed 800 ms; Ember and Library; 1440 and 390; reader 9, 20 and 60 px up):
  - **old thread moved 0 px** while still on screen (pass 3: 64/53/13);
  - the new thread lands with no hold (variable unset);
  - switches to the short thread, to an empty thread ("Quiet corner") and to a failed fetch (500) all behave the same;
  - coming back lands at base;
  - 36 tip and 36 control runs, the same landing on both (p4/switch4-*.jsonl).
- **Short thread** (cannot scroll without the hold): 0 px when the notice goes, 0 px at release, top and bottom (16 runs).
- **No-notice identity vs f233dcf.**
  - 7 skins x 1440, 390 and 320 x 4 states, plus errors: **105 states, 0 differences**.
  - Following with a new message, a stream and the stream end, readers 0-121 px up (Ember, Library and Celestial, 390
    and 1440): end states equal; 5 Celestial mid-stream samples differ (N20).
  - Without a notice, the observers made **0 variable writes and 0 scrollTop writes** over 24 runs (they fire 1-10
    times per event).
- **Leaks.** 200 Chat/Home cycles and 40 thread switches (Ember 1440): 1 capture listener, 1 live ResizeObserver out of
  201, 0 errors, padding at base. The control had the same React listener count. (A first attempt hit the server's
  429 limit; the rerun gave each API request its own forwarded address.)
- **Cost.** 300 tokens streamed: p50 16 ms on both; p95 27-31 ms on the tip and 26-29 on the control; no long tasks.
  Typing: noisy and overlapping (p50 120-522 against 187-254).
- **Tests.**
  - Two notice files 20 times: 20/20 passed (86 tests).
  - Frontend `--no-isolate`: 45 files, 590 passed.
  - Full vitest: 297 files, 4958 passed, 2 skipped. My first run failed 3 prompts-system tests because I had parked
    prompts/wakes inside prompts/. The rerun with it moved outside passed.
  - `npm run check`: exit 0. `npm run build`: exit 0.
- **Merges** (`git merge-tree --write-tree`): clean against voice-server-limits (e2088b0), socket-hardening (89f56ae),
  hardening (30d0dc7) and phone-step2 (41209f2). No conflicted files.
- **Hygiene.**
  - All 8 commits since f233dcf have author and committer exactly
    `Bash <339706802+weldbuilder@users.noreply.github.com>`, subject only, no trailers.
  - The diff touches Composer.tsx, MessageList.tsx, noticeReserve.ts and the two tests only.
  - Nothing under theme/ or public/skins. No raw colours added. No personal names or emails.

## Mutants (20, each run against the two files, the frontend suite and tsc; mutants.json, mutants-extra.json)

Killed (17):
- N01 fill call removed
- N02 growth floor removed
- N03 negative growth allowed
- N04 non-scroll slack 0.5 -> 8
- N05 scroll slack 8 -> 2
- N06 at-top condition removed
- N07 streaming deferral removed
- N08 send release deleted
- N08b send release made a no-op
- N09 switch flag never set
- N09b switch branch removed
- N09c thread change releases at once
- N10 notice-need floor removed (nextPublished)
- N11 notice path pins within 8 px again
- N12 deferred release never retried
- N13 scroll events judged like layout
- N15 Composer thread effect deps `[]`

| Survivor | Realistic? |
|---|---|
| N05b scroll slack 8 -> 20 | Realistic and harmful (inferred, not built): a reader parked 9 px up who scrolls a few px either way inside 20 would be released and dropped. No test scrolls a held reader between 9 and 20 px. |
| N14 quiet window 400 ms -> 5000 ms | Realistic tweak. Nothing tests the window length; the release would come 5 s after a reply. |
| N17 send release behind a condition that never holds (`&& attachments.length > 99`) | Contrived, but it shows the wiring checks are text-only: the regex still matches, and sending no longer releases. |

- **Wiring checks.**
  - Both Composer checks are source-text regexes.
  - A behaviour-preserving refactor fails them: N16, the release moved into a helper, was "killed".
  - Breaks that keep the text pass: N17. So would another send path that calls `onSend` without the release (inferred;
    for example a send added by the voice branch), and the slash-command send path, which already skips the release.

## Picture

/home/user/sanctum/.review/ns4/fill-and-b3-390.png (Ember 390, DSF 2). Yellow brackets mark the blank between the last
message and the bar. Blue and red lines mark one message's top before and after.
- Row 1, the fill on the tip:
  - (a) notice gone, padding held, blank 156 px, reader 9 px from the end (they were 20 px up);
  - (b) reply half streamed into the blank, blank 90 px, the list's follow moved the message 9 px;
  - (c) reply finished, hold released, blank 32 px, net +8 px.
- Row 2, B3 (area 1 px taller, reader 9 px up): round 3 7cf5422 drops +124 px; the tip moves +0.
- Row 3, B4: a reaction above the screen. The tip drops +123 px; the control moves +0.
- The server's system note was deleted before shooting.

## What I did not verify

- A real phone keyboard, URL bar, rotation or window drag (simulated with `setViewportSize`).
- A real image loading in history: simulated by adding a div to an earlier message.
- Reactions and edits were sent on the socket by the harness, not through the server.
- A fix for B4. N05b and N14 in a browser.
- Extra readable at 1440. Signatures. Fonts are fallback fonts.

## Method, network, cleanup

- Everything ran inside an `unshare -Urn` namespace with only `lo` up, behind a guard script:
  - servers (`env -i`, model and speech URLs pointed at a local 503 stub);
  - Chromium, builds, vitest and the mutants.
- `npm ci` ran outside the namespace, before any server started (it needs the registry).
- Netcheck at the start and the end (logs/netcheck-start.txt, logs/netcheck-end.txt): no routes, only `lo`;
  1.1.1.1 and api.anthropic.com "Network is unreachable".
- Stub: 420 requests (398 POST /v1/messages from the servers' background jobs, 22 HEAD /). No real model or speech call
  was possible.
- Harness change: each browser context sent its own `X-Forwarded-For` (the server trusts one proxy hop), to stay under
  the per-address API limit.
- Cleanup:
  - Stopped only my PIDs: servers 12841 (tip), 12842 (control), 25504 (round 3), stub 12840, holder 12378.
  - Removed worktrees ns4-t, ns4-c and ns4-o with `git worktree remove --force`. No prune.
  - Deleted the server homes by explicit path.
  - Did not touch the builder's worktrees or the main checkout. Nothing was committed or pushed.
