VERDICT: SHIP (no blocker found. B4 is fixed: across 1440 repeated real-clock runs, no held reader who did not scroll and was not clamped to the end moved more than the control. B1, B2, B3, the fill invariants, the thread switch and every send path also held. Non-blocking: N14, which can now also fire in the middle of a reply; N18; the clamp-family slides; and a /status slide)

# Verify bash/notice-spacing round 5 (945fd1d) against 8c23319 (round 4) and f233dcf (control)

Tip checked: 945fd1d, fetched by name (`origin/bash/notice-spacing` = 945fd1d7). Numbers are measured unless marked
"inferred". Evidence: /home/user/sanctum/.review/ns5/. All browser runs used a real clock (NS5_REALTIME=1) and watched each case
for 2 s (the frame trace), which covers the 400 ms deferred release. "Moved" means the screen movement of the visible message
nearest the middle of the list, unless the text says otherwise.

## Blockers

None.

## 1. B4, with repeats (p1/b4v-*.jsonl, p1/b4-table.txt, p1/b4v-report.txt)

Setup:
- Skins: Ember, Library, Hedgewitch, Celestial (night).
- Sizes: 390, 320, 1440, at DSF 2.
- Reader 9, 20, 30 or 60 px up. The hold is made from 20 px up, which parks the reader 9 px up; the reader then scrolls up to d.
- Cases: reaction above, edit above longer, 3 px and 40 px of late content above, window 10 px narrower, window 10 px wider.
- 5 repeats each: 1440 tip runs and 1440 control runs.
- Runs that a server message reached mid-run (n changed) and runs where the hold had not formed were dropped and rerun (17 in all).
- Every row ended clean (p1/*.with-server-notes.jsonl keeps the originals).

Biggest movement over 5 repeats and 4 skins, tip / control (px):

| size | case | 9 up | 20 up | 30 up | 60 up | tip released |
|---|---|---|---|---|---|---|
| 390 | reaction above | 0.55 / 0.55 | 0.55 / 0.55 | 0.55 / 0.55 | 0.55 / 0.55 | 0/80 |
| 390 | edit above longer | 0.77 / 0.59 | 0.77 / 0.59 | 0.77 / 0.52 | 0.77 / 0.77 | 0/80 |
| 390 | 3 px above | 0.56 / 0.56 | 0.56 / 0.56 | 0.56 / 0.56 | 0.56 / 0.56 | 0/80 |
| 390 | 40 px above | 0.56 / 0.56 | 0.56 / 0.56 | 0.56 / 0.56 | 0.56 / 0.56 | 0/80 |
| 390 | 10 px narrower | 0.56 / 0.56 | 0.44 / 0.44 | 0.44 / 0.44 | 0.56 / 0.56 | 0/80 |
| 390 | 10 px wider | 148 / 15 | 137 / 4 | 0 / 0 | 0 / 0 | 13/80, all clamped to the end first |
| 320 | reaction above | 0.55 / 0.55 | 0.55 / 0.55 | 0.55 / 0.55 | 0.55 / 0.55 | 0/80 |
| 320 | edit above longer | 0.75 / 0.59 | 0.81 / 0.41 | 0.95 / 0.41 | 0.95 / 0.61 | 0/80 |
| 320 | 3 px / 40 px above | 0.56 / 0.56 | 0.56 / 0.56 | 0.56 / 0.56 | 0.56 / 0.56 | 0/160 |
| 320 | 10 px narrower | 24.38 / 48.38 | 25.38 / 48.38 | 49.38 / 48.38 | 24.77 / 49.38 | 0/80 |
| 320 | 10 px wider | 192 / 39 | 181 / 28 | 25.2 / 18.2 | 0.23 / 0.23 | 20/80, all clamped to the end first |
| 1440 | reaction / edit / 3 / 40 above | at most 0.94 | at most 0.94 | at most 0.94 | at most 0.94 | 0/320 |
| 1440 | 10 px narrower | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0/80 |
| 1440 | 10 px wider | 74 / 12 | 63 / 1 | 0 / 0 | 0 / 0 | 2/80, both clamped to the end first |

Round 4 on my harness (8c23319, Ember 390, 2 repeats): reaction above 123.45 (9 up) and 102.45 (30 up); the tip 0.45-0.55.
- On the tip, 0 of 1440 runs released the hold without the browser first clamping the reader to the end.
- Width 10 px wider is the accepted clamp family. Re-wrapping shrinks the content below the reader by more than d. The control
  is also pulled to the end (15-39 px), then the tip releases and slides by the held amount. A server system note at the end
  of the thread makes it more likely: with the note injected, every rep clamped on control and padded control too
  (p1/sysnote-width-*.jsonl).
- Width 10 px narrower at 320: the tip moves 24 px where the plain control moves 48. That is the browser's own anchoring for that
  scroll position. A control given the same static padding (no code, CSS only) moves the same 24.2 px (p1/padded-c.jsonl,
  p1/probe-width.jsonl). The padding change follows only in the next frame.
- One outlier I could not reproduce: Celestial 320, 10 px wider, 30 px up, 2 of 5 reps. 25.2 against 18.2 on the control,
  hold kept, reader ended 7 px from the end. Both reps ran while the server's system note was in the thread. I count it as
  clamp family, but did not prove it.

## 2. Anchoring arithmetic (p1/arith-*.jsonl, p1/arith-report.txt, p1/padded-c.jsonl, p1/softdel-*.jsonl)

Ember and Library at 390/320/1440, 9 and 30 px up, 3 repeats: 504 tip and 504 control runs.

| case | tip max | control max | verdict |
|---|---|---|---|
| 40 px above + 30 px in the blank, same frame | 0.56 | 0.56 | held |
| several growths in one frame (3 above, 20 in the blank) | 0.69 | 0.69 | held |
| reaction above + stream token, same task / same stream | 20-54 (N14 drop, see below) | 24-61 (follow) | no B4 effect |
| anchor node grows at its end | 47.4 | 47.4 | equal (content below moves, as on the control) |
| anchor node grows at its start | 0.56 for visible content | 0.56 | held (the 48 px readings were the offscreen top edge; bottoms moved 0.44) |
| message above edited shorter (scrollTop change negative) | 0.64 | 0.92 | held |
| message above soft-deleted | 0.77 | 0.77 (padded control) | held |
| growth above at scrollTop 0 | 47.4 | 47.4 | equal |
| `overflow-anchor: none` forced, reaction / 40 px above | 40.45 / 47.44 | 40.45 / 47.44 | equal to control: the claim holds |
| growth in the blank = remaining hold, -1, +1 | 0 | 0 | held |
| message above hard-deleted (one message) | 103-144 | 9-30 | see N21; same on round 4 (123.59 / 102.59) |

## 3. The scroll-event filter (p3/filter-*.jsonl)

These reader inputs were tested from a hold parked 9 px up:
- wheel 1 px steps down;
- 5 up, then 10 down;
- 3 down, 3 up, 3 down;
- set to the same position twice;
- down 3 and up 3 in one task;
- keys End, PageDown, ArrowDown, Space, and Home then End;
- touch drags made with CDP touch events (3 px; a 60 px flick; fine ±1-2 px sequences; 1 px steps into the band, then back up);
- the jump-to-bottom button;
- wheel during a stream.

Motion was run as reduce and as no-preference, at DSF 1, 1.25, 1.5, 2 and 3, on Ember and Library at 390 and 320: 116 runs.
- 0 stuck: no run ended with held padding and the reader within 8 px of the end.
- Every first entry into the band (8 px or nearer) released, at that step, sliding by the held amount (the accepted B2 design).
- No release happened while the reader moved away without entering the band.
- No read was miscounted in a way that let a later anchoring event drop the reader. That would have shown in section 1; it did not.
- Note: CDP `synthesizeScrollGesture` did not scroll this Chromium. Touch was driven with `dispatchTouchEvent` (15 px slop).

## 4. Regression sweep

- **B3** (p4/b3-t.jsonl, b3-t-report.txt). Ember, Library, Cloister, Celestial at 390/320/1440, 9 and 30 px up. Taller by 1, 2,
  4, 8, 9, 25 and 40; last message shorter in 4 sizes. 264 runs, **0 runs moved where the browser did not clamp**. Clamp
  cases release and slide (accepted).
- **B2 and other routes to the bottom** (p4/stuck-t.jsonl, arrive-t.jsonl).
  - Taller by 20, 60 and 200 from 9 and 20 px up, 4 skins at 390 plus Ember 1440/320: 36 runs, 0 stuck.
  - Edit shrink, hard/soft delete, composer shrink, keyboard open/close, hold with keyboard then close, rotate, landscape hold
    then portrait: 32 runs, 0 stuck.
  - Composer shrink and keyboard open/close kept the hold at 9 px (blank 155-173) and wheel released it, as in round 4.
  - "Landscape then portrait" flags as held only because the landscape base differs (variable unset, blank 32): a harness
    artefact.
- **B1 matrix** (p4/matrix-t.jsonl, matrix-t-report.txt). 7 skins x 390/320 x 12 offsets x orders A and B: 336 runs,
  **0 violations, 0 at-bottom failures**.
- **Fill** (p1/fill-*.jsonl, fill-report.txt). Ember 390/320/1440 and Library 390, 11 cases x 5 offsets, tip and control:
  220 + 220 runs.
  - **0 invariant breaks**: padding never rose, never went below base or above the cap, 0 ResizeObserver errors.
  - Tip "worse than control" rows are N14 (short reply / single message: one-frame drop 43-54 px at 390, 61-72 at 320, 9-32 at
    1440), N15 (delete mid-stream, unchanged) and stop mid-stream. Stop mid-stream is identical to round 4 at 390 (134/123/83/43;
    the control's own one-frame step is also 105-130).
  - Long replies: the tip's total movement is far below the control's (390: 39-121 against 173-264).
- **9e8cc07 deferral exits** (p4/s9e-t.jsonl). End without scroll, cut with no end, stopped, socket dropped, thread switch
  mid-stream, Chat-Home-Chat, reader 4 / 1 px from the end, short final. Ember and Library, 390 and 1440: 36 runs, **0 held
  after 3 s**.
- **Thread switch with the messages fetch delayed 800 ms in a browser** (p4/switch4-*.jsonl). Ember and Library, 1440 and
  390, to Garden plan / an empty thread / a failing fetch, readers 9/20/60 px up: 36 tip and 36 control runs.
  - Old thread moved 0 px.
  - The new thread landed with no hold, and coming back landed at base, same as the control.
- **N16** (p4/stale-t.jsonl). Hold, Garden plan and back (with and without scrolling during the load), new hold, then a reply.
  - The new hold is **filled** (234.47 -> 178.47 on the first token, content -10 px), not dropped.
  - The later 51-55 px step at 390 is the N14 release (see below).
  - Fixed.

## 5. Send paths (p5/send-t.jsonl)

Cases: Enter, the send button, steer, `/status`, `/help`, send with an attachment, send right after a stream ended (release
deferred), steer while streaming (deferred), and `/status` while deferred. Each was run 9 and 60 px up, Ember and Library, at 390
and 1440: **72 of 72 ended at the bottom with no hold** (padding at base, variable unset, 0 px from the end).
- Code: every Composer send (`sendMessage`, steer via `sendMessage`, slash command, voice transcript via `submit()`) goes
  through `releaseThen`. The update-paused branch returns before sending; nothing is sent.
- Not through `releaseThen`, and not sends from the composer: regenerate (`POST /regenerate`), sticker "Send to chat" (Files
  page, composer not mounted), and the reconnect re-send of queued messages (already released when first sent).
- Merges: the voice-server-limits merge replaces the transcript auto-submit with `landTranscript` (no send). All four merged
  trees keep both `releaseThen` call sites.

## 6. No-notice identity, writes, leaks, cost

- Identity (p2/ident.json): 7 skins x 1440/390/320 x 4 states plus errors = **105 states, 0 differences**.
- Follow with no notice (p2/follow.jsonl): Ember, Library, Celestial, 390/1440, 0-120 px up.
  - End states equal.
  - 2 mid-stream "followed" flags differ on Celestial 1440, in opposite directions (timing, as N20).
- No-notice writes (p3/nowrite-*.jsonl): tip 0 variable writes and the same 2 scrollTop writes as the control, over new message,
  300-token stream, stream end, typing and resize. The observer fires 1-10 times per event.
- Leaks, 200 Chat/Home cycles and 40 thread switches, Ember 1440 (p3/leaks-*.jsonl):
  - 1 capture listener and 1 live ResizeObserver of 201; React list listeners same as control; 0 errors.
  - The variable left at the end (36.88px) is a notice still on screen (slow timers in the test; checked: leaks-t2.jsonl).
- Stream cost, 300 tokens, Ember 390, 3 runs each (p3/cost-*.jsonl):
  - p50 16.6-16.7 on both.
  - p95: tip 29.8-38.6, control 29.7-33.1.
  - One 51 ms long task in one tip "held" run; none in the control.
  - Slightly heavier at p95 but noisy; I would not act on it.

## 7. Tests and mutants (logs/tests-summary.txt, mutants.json, mutants-extra.json)

All of these ran inside the namespace, with prompts/wakes moved outside prompts/ and restored.
- Two notice files 20 times: 20/20 (98 tests).
- Frontend `--no-isolate`: 45 files, 602 passed.
- Full vitest: 297 files, 4970 passed, 2 skipped.
- `npm run check`: exit 0. `npm run build`: exit 0 (logs/build-t.log).

Mutants: each was run against the two files, the frontend suite and tsc.

Killed (15):
- R01 drop the scrollTop subtraction
- R03 every scroll event is the reader's
- R04 every scroll event is the browser's
- R06 slash command without release
- R06b slash release behind a dead condition
- R07 quiet window 5 s
- R08 scroll slack 20
- R09 scroll handler does not record the position
- R10 send before release
- R11 releaseThen never releases
- R12 message release behind a dead condition
- R13 fill does not record scrollTop
- R14 switch branch removed (tsc also failed)
- R15 slack 2
- R05all every stale-flag clear removed

Survivors:

| Survivor | Realistic? |
|---|---|
| R02 `max(0, ...)` dropped | Not harmful. It only matters when content above shrinks and the blank grows in the same frame. Without the max, the fill is in fact exact; with it, it under-fills by the shrink. No behaviour I can produce differs. |
| R05a/b/c/d one stale-flag clear removed (endHold / new hold / notice path / fill) | Redundant routes. The flag only matters while a hold exists, and every new hold clears it (line 86). Removing all four is killed by the N16 test. Not realistic harm. |

- R06b and R12 die only by source-text regex. A behaviour-preserving refactor of those lines would fail the wiring test too.

## 8. Merge and hygiene

- `git merge-tree --write-tree`: clean (exit 0, no conflicted files) against voice-server-limits e2088b0, socket-hardening
  89f56ae, hardening 30d0dc7 and phone-step2 41209f2.
- All 9 commits since f233dcf: author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, subject
  only, no trailers.
- The diff touches Composer.tsx, MessageList.tsx, noticeReserve.ts and the two tests only.
- Nothing under theme/ or public/skins. No raw colours. No emails or personal names.

## Non-blocking findings

- **N14 (still present, and wider than described).**
  - A reply into a hold releases the remaining hold in one frame, 400 ms after the content last grew in height. The thread
    drops by what is left.
  - Measured at 390: 43-54 px (Ember / Library), 61-72 at 320, 9-32 at 1440.
  - New detail (probe bin/ns5-fillprobe.mjs, Ember 390, reader 20 px up; frame log printed to the console, not saved): the
    quiet window counts height growth, not tokens. A reply whose next
    words stay on the same line for 400 ms is released mid-stream. Measured: tokens every 80 ms, a drop of 51 px at 914 ms,
    with the stream still open (it ended at 2264 ms).
  - Picture: /home/user/sanctum/.review/ns5/n14-390.png. Content moves -10 (the follow), then +43 in one frame.
- **N18 (unchanged).** A notice arriving while the release is deferred lifts the thread by the notice less the leftover hold.
  - 92 Ember / 89 Library at 390 for the long notice; 10-13 for one line; 73 / 37 at 1440, where the hold was already used.
  - The control does not move, but its notice covers the last message by up to 111 px.
  - Picture: /home/user/sanctum/.review/ns5/n18-390.png (anchor -92, gap 39 px above the notice).
- **N21 (new to my tests, same on round 4).** A single message above the screen hard-deleted:
  - What happens: the list's own follow (on `messages.length`) carries the reader to the end, which releases the hold. Drop
    103-144 px against the control's 9-30.
  - Reach (inferred from the code): the server's only hard delete is regenerate, which removes the regenerated reply and
    everything after it, so a single deletion above the screen with the tail kept should not occur.
  - A soft delete (tombstone) moved 0.77 px, as the control.
- **N22.** `/status` (a toast, no new message) with a hold now releases.
  - Movement: the thread slides 72-124 px at 390 (from 9 px up) where the control does nothing.
  - This is the requested "every send path releases", but the reader gets a slide with no new content.
- **Clamp family.** Window 10 px wider, or other shrinking below the reader, pulls the reader to the end. The tip then slides by
  the held amount: 137-192 px against the control's 4-39. Accepted design since round 3.

## My judgement on N14 and N18

- **N14.** Who meets it: a reader who was 9-120 px up when an upload/update notice vanished, and then gets a reply before
  scrolling. Even then they see one 40-70 px drop, often mid-reply now.
  - A real person meets this rarely: it needs the notice to vanish while they are a few lines up, then a reply.
  - It is a single, readable shift, smaller than what the control does during a reply (100-260 px of follow).
  - I would not hold the ship for it. I would tighten it later (count tokens, not height, for the quiet window).
- **N18.** It needs a notice to appear during the 400 ms after a reply that was carried into a hold. That is rarer still.
  - The lift is the ordinary "notice appears while at the bottom" behaviour, and it is smaller than that behaviour normally is
    (92 against 143 px).
  - Not worth holding the ship.

## Picture for the owner

/home/user/sanctum/.review/ns5/b4-and-fill-390.png (Ember 390, DSF 2; server system notes deleted before shooting). Yellow
brackets: the gap between the last message and the bar. Blue and red lines: one message's top before and after.
- Row 1, B4: a reaction on a message above the screen, with the reader parked 9 px up.
  - 8c23319: gap 156 -> 32 px, conversation +123 px.
  - Tip: gap 156 -> 155 px, +0 px.
- Row 2, the fill on the tip:
  - (5) held, gap 156 px;
  - (6) reply started, gap 90 px, follow -9 px;
  - (7) reply finished and released, gap 32 px, net -41 px (the follow).

## What I did not verify

- Other engines (WebKit, Gecko): only Chromium is installed. "No anchoring" was simulated with `overflow-anchor: none`.
- A real phone, real keyboard or real window drag (simulated with `setViewportSize`). Momentum fling from a real touchscreen
  (CDP touch drags only).
- Voice dictation in a browser (code path checked: `handleTranscript` -> `submit()`).
- Mutants in a browser build (unit tests and tsc only).
- The Celestial 320 width+10 outlier (2 runs, 7 px over control), which I could not reproduce.
- Text images in history loading for real (simulated with injected divs).

## Method, network, cleanup

- Everything ran inside an `unshare -Urn` namespace with only `lo` up (holder PID 10292), behind a guard script: servers
  (`env -i`, model and speech URLs pointed at a local 503 stub), Chromium, builds, vitest and mutants.
- `npm ci` ran outside, before any server started.
- Netcheck at start and end (logs/netcheck-start.txt, logs/netcheck-end.txt): no routes, only `lo`; 1.1.1.1 and
  api.anthropic.com "Network is unreachable".
- Stub: 462 requests (382 POST /v1/messages from the servers' background jobs and the send tests, 80 HEAD /).
- The server's own wake triggers added a system note and two "Agent error" messages to the thread mid-session. Affected runs
  were dropped and rerun. Pictures were taken after a reseed.
- Worktrees: ns5-t (945fd1d) and ns5-c (f233dcf; rebuilt at 8c23319 for the round-4 picture and checks, then back to f233dcf).
  At most two built at once.
- Cleanup:
  - Stopped only my PIDs: stub 10784, servers 10799, 10801, 21223 and 24964, a Claude CLI child 7501 of my control server,
    and holder 10292.
  - Removed ns5-t and ns5-c with `git worktree remove --force`. No prune.
  - Deleted my server homes by explicit path.
  - Builder worktrees and the main checkout untouched. Nothing committed or pushed.
