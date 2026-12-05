VERDICT: DO NOT SHIP (one blocker, B1: a reader slightly scrolled up is moved 83-104 px when the notice goes; everything else holds)

# Verify bash/notice-spacing (158f814) against bash/notice-plates (f233dcf), round 1

The delta is one commit. It measures the composer's `.upload-error` notices and publishes their height as
`--notice-reserve` on `.main-area`. The message list adds that value to its bottom padding. The main claim holds in
every skin and size: with a notice showing, the last message and its time sit above the notice. In the control they
sit under it in all 126 measured cases. With no notice, the tip draws exactly what the control draws. One stated
scroll requirement fails (B1). The wiring test checks source text, and 10 of 18 mutants survive the whole suite (N1).

## Blocker

**B1. A reader scrolled up by less than the reserve is moved when the notice goes.** The requirement was that a
scrolled-up reader's visible content stays put within 1 px when the notice appears or disappears.
- Repro: phone (390x844 or 320x640), any skin, long thread. Scroll to the bottom and show the long notice (reserve
  143.47 px at 390, 163.86 px at 320). Scroll up 60 px, which is more than the 32 px `BOTTOM_SLACK`, so the code treats
  the reader as scrolled up. Then let the notice go (its own 5 s timer).
- Result on the tip: the bottom padding shrinks by the whole reserve and the browser clamps `scrollTop`. At 390,
  `scrollTop` goes 3300 to 3217 (-83 px); at 320 it goes 3771 to 3667 (-104 px). The reader ends at the bottom
  (`fromBottom` 60 to 0). This happens in all 7 skins at both sizes.
- Control: `scrollTop` does not change and `fromBottom` stays 60 in every case.
- A reader scrolled up by more than the reserve is not moved: 0 px shift when the notice appears and when it goes,
  at 50, 300 and 600 px up, in every skin, at 390, 320 and 1440.
- Cause: `syncNoticeReserve` removes the whole reserve at once whenever the reader is not within 32 px of the bottom.
  Space the reader is looking into cannot disappear without the content moving.
- Possible fix: when the reserve shrinks and the reader is not at the bottom, keep the larger padding and release it
  once the reader reaches the bottom or changes thread. Another way is to shrink it only by what the scroll position
  allows.
- Evidence: ns1/p3b-table.txt (rows "reader 60px up..."), ns1/p3/rows-allskins.json, ns1/logs/p3b.log.
- Exposure: an upload error lasts 5 s and the update notice 8 s. On the voice branch the voice-ended notice stays up
  until the next recording, so the window there is longer.

## Other findings (not blocking)

- **N1. The wiring test checks source text, not behaviour.** `notice-reserve-wiring.test.ts` only looks for strings in
  MessageList.tsx and Composer.tsx. The unit test stubs `querySelectorAll` so it returns the notices whatever the
  selector is. Of 18 mutants, 10 survive both new files and the whole frontend suite (45 files, 512 tests); tsc is clean
  for all of them (ns1/mutants.json, ns1/bin/ns1-mutants.py):

  | Mutant | New tests | Full suite |
  |---|---|---|
  | M01 reserve never removed on unmount | survived | survived |
  | M02 reserve kept when the notice goes | killed | killed |
  | M03 observer never disconnected | survived | survived |
  | M04 wrong element measured (`.attachment-strip`) | survived | survived |
  | M05 margins ignored | killed | killed |
  | M06 property set on the composer, not `.main-area` | killed | killed |
  | M07 reader at the bottom not kept there | killed | killed |
  | M08 bottom decided after the padding changes | killed | killed |
  | M09 observer observes nothing | survived | survived |
  | M10 watch call commented out, text kept | survived | survived |
  | M11 `ref={composerRef}` removed | survived | survived |
  | M12 later `padding-bottom: 5.5rem` overrides the desktop rule | survived | survived |
  | M13 later phone `padding-bottom` override | survived | survived |
  | M14 wrong variable name, correct text kept in a comment | survived | survived |
  | M15 slack 0 | killed | killed |
  | M16 negative heights not clamped | killed | killed |
  | M17 unitless value | killed | killed |
  | M18 effect re-subscribes on every render | survived | survived |

  Each of M04 and M09-M14 turns the feature off in the real app with every test green.

- **N2. Text typed into the composer is not reserved.** With the notice showing and 14 lines typed (the composer at its
  maximum height), the notice rises with the bar and covers the last message again. Ember 390: last bottom 675.11, notice
  top 574.59. Library 390: 675.92 vs 581.41. Ember 1440: 736.03 vs 613.25. The control overlaps in the same way, so this
  is not a regression, but "the last message stays above the notice" stops being true here. The attachment tray and the
  reply bar are not reserved either; that is unchanged from the control.

- **N3. Removal on unmount reads `composer.parentElement` when the cleanup runs.** If React removed the composer's own
  node before the cleanup ran, the variable would stay behind. A probe test shows this (ns1/ns1-probe.test.ts, test 3).
  Today the composer is always rendered inside `.main-area`, and when they unmount the whole `.main-area` goes too, so
  this cannot happen in the app. Measured: after Chat to Home to Chat, the reserve is empty and the padding is 82.5 px
  again.

- **N4. With no ResizeObserver, the reserve is published once at mount and never updated.** It does not throw (probe
  tests 1 and 2), but there is no fallback.

- **N5. The comment in noticeReserve.ts lists "recording ended" among the notices.** That notice does not exist on this
  branch; it comes from socket-hardening (`VoiceEndedNotice`). After a trial merge it is covered (see below).

- **N6. Brief versus branch.** This branch has no voice notice ("The connection dropped...") and no notice close
  button. Its notices are the upload error (5 s timer) and the update-paused notice (8 s timer). I tested the voice
  sentence on a trial merge with socket-hardening. The close-button case could not be tested.

## Pre-existing issues (same in the control)

- Resizing or rotating unpins a reader at the bottom. Going from 390x844 to 844x390 left the reader 373 px from the
  bottom on the tip and 407 px on the control. Going from 390x844 to 320x640 left 249 px (tip) and 252 px (control).
  Scrolled to the bottom at 844x390, the tip clears the notice by 15.7 px (Ember) and 18.0 px (Library); the control
  overlaps by about 91-93 px.
- The reply bar sits at a fixed `bottom: 4.25rem` and covers the attachment chip, and its relation to the notices is
  also fixed (see ns1/p2/library-w1440-all-t.png).
- Logging in too often gives 429. My harness waited and retried.

## Measurements

### 1. No notice: tip vs control (all 7 skins x 1440x900, 390x844, 320x640)

| What | Result |
|---|---|
| Layout snapshots (scrollTop, scrollHeight, padding, inline style on `.main-area`, every message box, composer box) | 252 states, 0 differences |
| Chat pixel diffs (short and long thread, bottom and scrolled up, empty and 5-line composer: 168 states) | 94 differ by 7-88 px of max channel delta 1-10 |
| Noise check for the 26 states where tip matched tip2 but not control | In every one, a control reshoot (c2) differs from the first control by the same amount, or a tip reshoot (t3) equals c2 exactly (ns1/p1-noise-floor.txt) |
| Home | 21 of 21 identical |
| Settings | Only differences are the worktree path in the identity notice ("ns1-t" vs "ns1-c"): 3944-4574 px, and 14008 px at Ember 1440 |
| `--notice-reserve` with no notice | Never set |

Details: ns1/p1-pixel-diff.txt.

### 2. Notice showing: gap from the last message (and from its time) to the notice top, in px

Negative means overlap. This is the minimum over 7 skins. Full table: ns1/p2-table.txt.

| Case | Tip 1440 | Tip 390 | Tip 320 | Control (worst) |
|---|---|---|---|---|
| one line | 15.97 / 28.22 | 28.59 / 42.34 | 13.46 / 26.37 | -28.54 |
| two lines | 15.97 / 28.22 | 28.20 / 41.95 | 12.68 / 25.59 | -69.32 |
| long (about 400 characters) | 15.97 / 28.22 | 28.64 / 42.39 | 13.12 / 26.03 | -150.88 |
| 220-character unbroken word | 15.97 / 28.22 | 28.03 / 41.78 | 12.51 / 25.42 | -130.49 |
| long, root font 20px, Extra readable | 21.88 / 37.88 | 34.50 / 50.50 | 33.89 / 49.89 | -206.11 |

- Horizontal scroll: 0 for the document, the body and the list in every case. The notice text never overflows its box.
- All at once (two notices, upload tray, recording mic, reply bar where the click worked, Stop at 1440):
  - Every skin is clear except Library and Rain Greenhouse at 1440: -13.9 and -16.2 px.
  - In those two, the item measured is the streaming "..." bubble at the far left, which does not overlap the notices
    horizontally; the 11:58 message is clear (crop checked).
  - The reply bar and Stop could not be triggered at 390 and 320 in some skins (see the rows).

### 3. Scroll behaviour (Ember and Library at 390 and 1440, plus all 7 skins at 390 and 320)

| Scenario | Tip | Control |
|---|---|---|
| Pinned reader, notice appears | stays at bottom (fromBottom 0), clear | at bottom, overlaps |
| Notice replaced by a longer or shorter one | stays at bottom, clear | overlaps |
| Notice goes (real timer) | fromBottom 0, reserve "" | same |
| Scrolled up 50, 300 or 600 px, notice appears or goes | 0 px shift | 0 px shift |
| Scrolled up 60 px after the long notice showed, notice goes | -83 px (390), -104 px (320) **B1** | 0 |
| New message arrives on the socket while the notice shows | clear, fromBottom 0 | overlaps |
| Other thread while the notice shows | reserve kept with the notice, clear | - |
| To Home and back | reserve "", padding back to 82.5 px | same |

### 4. Robustness

| Check | Tip | Control |
|---|---|---|
| 200 Chat/Home cycles: ResizeObservers made / live afterwards | 201 / 1 (no leak) | 0 / 0 |
| JS heap after the cycles | 5.8 MB to 40.5 MB | 5.8 MB to 39.5 MB |
| Window errors (including ResizeObserver loop) | none | none |
| 200 characters typed with the notice showing: wall time | 410-460 ms | 417-450 ms |
| Input-to-frame time, p50 / p95 (3 runs) | 159-282 / 212-364 ms | 136-208 / 215-295 ms |
| Long tasks / RO callbacks while typing | 0 / 6 | 0 / 0 |
| Notice re-wraps after showing (stands in for a font swap) | reserve 61.91 to 123.13 px (390) and 82.30 to 157.13 px (320), still clear | - |

- The heap grows about the same in both; the app grows on its own. The typing numbers are inside the run-to-run spread.
- Only one chat view can be mounted (ChatView is one route), so views fighting over the property cannot happen.

### 5. Trial merge with socket-hardening (real voice sentence)

- I injected the server's `transcription_status {status:error, reason:lost}` on the real socket. "The connection dropped
  during that recording..." showed in all 7 skins at 390, 1440 and 320.
- It was clear every time: gap 13.07-39.5 px, reserve 61.91 px (phone) and 36.88 px (desktop).
- When it went, the reserve was removed and the padding returned to 102 px (phone) and 82.5 px (desktop). The reader
  stayed at the bottom.
- Evidence: ns1/p5/rows.json, ns1/contact-sheet-voice-lost-390-merge.png.

## Builds, tests, hygiene

- `npm run check`: exit 0. `npm run build`: exit 0 on the tip, the control and the socket-hardening merge.
- Full vitest on the tip in a clean checkout (no prompts/wakes, no ~/Documents/companion-home): 297 files passed,
  4880 tests passed, 2 skipped, exit 0.
- The two new test files 20 times: 20 of 20 passed. Frontend with `--no-isolate`: 45 files, 512 tests, exit 0.
- Commit: author and committer are both exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`. Subject line
  only, no body or trailers (SSH-signed; signature not checked).
- No personal names or emails in the diff. No hex, rgb or hsl colour was added. Nothing under `theme/` or
  `public/skins` changed.
- Trial merges (`git merge --no-commit` in throwaway worktrees, and `git merge-tree`): socket-hardening merges cleanly
  (Composer.tsx auto-merged), and so does hardening. No conflicts.

## Not verified

- A notice close button (none exists on this branch).
- A real keyboard opening on a phone.
- Real web-font loading: fonts fall back offline, so a re-wrap stood in for a late font swap.
- The reply bar and Stop at phone width in some skins (the clicks failed in the harness).
- Several chat views at once (the app cannot do it).
- SSH signature validity.

## Method and stubs

- Everything ran inside an `unshare -Urn` namespace with only loopback up. Every script refuses to run outside it
  (ns1/bin/guard.sh).
- Network check at the start and end: no route, only `lo`, 1.1.1.1 and api.anthropic.com unreachable
  (ns1/logs/netcheck-*.txt).
- Servers started from built dist under a wrapper (`ns1-server.mjs`), with an explicit env and the model URL pointing
  at a local 503 stub.
- Stub counts: 159 requests, 152 POST /v1/messages (the outlook-author background runs) and 7 HEAD /. No real model or
  speech call was possible.
- Notices came through the real Composer file input, with the 400 reply sent by Playwright. The update-paused notice
  came from the server's `update_running` socket refusal, injected on the real socket. Stop generating came from a
  `stream_start` frame. The voice notice came from a `transcription_status` frame.
- Clock fixed at 2026-12-05T12:00Z. Animations frozen for shots. Screenshots for people are at DSF 2.

## Evidence (/home/user/sanctum/.review/ns1/)

- Contact sheets:
  - contact-sheet-notice-390.png and contact-sheet-notice-1440.png: tip, two-line notice, all 7 skins.
  - contact-sheet-notice-390-control.png
  - contact-sheet-long-320.png
  - contact-sheet-voice-lost-390-merge.png
- Tables: p1-pixel-diff.txt, p1-noise-floor.txt, p2-table.txt, p3b-table.txt, mutants.json.
- Raw data: p2/, p3/, p4/, p5/ (JSON plus tip shots), logs/.
- Scripts: bin/.

## Cleanup

- Servers (3921, 3922, 3923), the stub and the namespace holder were stopped. I killed only PIDs I started.
- Worktrees ns1-t, ns1-c, ns1-mut, ns1-m-socket-hardening and ns1-m-hardening were removed. Other worktrees were not
  touched.
- Scratch server homes and login-page shots were deleted. The p1 shots were trimmed to samples.
- Nothing was committed or pushed.
