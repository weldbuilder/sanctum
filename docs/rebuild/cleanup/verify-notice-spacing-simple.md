# Verification: notice-spacing-simple (A) and notice-plates (B)

**A (`bash/notice-spacing-simple`, 8ff693e): DO NOT SHIP** (one blocker, below; everything else held)
**B (`bash/notice-plates`, 3aa9a2a): SHIP** (no pixel beyond noise; one lost test guard worth restoring)

Everything that ran the app or tests ran inside `unshare -Urn` (lo brought up with a Python ioctl, loopback connect checked, outside
unreachable: `Network is unreachable`), with a local 503/streaming model stub on 127.0.0.1:3940 and no proxy or model URL from the session.
Worktrees `vc-ns-{base,a2,a,b,m,x}` (all `--detach`), removed at the end. Scripts: `bin/` here. Real clock (no fake timers; Date fixed only
for the pixel shots so timestamps match).

## Blocker (A)

**A send refused while an update installs leaves the reader at the bottom 74 px up with the paused notice over the last message (phone).**

Repro (A tip, server built from 8ff693e, Ember 390x844, any skin at 390 or 320): seed the daily thread, scroll to the bottom (0 px from bottom),
type a message and press Enter while the server answers `{"type":"error","code":"update_running"}` (the real refusal). In the same frame the app
shows the connection banner "Updating; your message was not sent." at the top (32.02 px tall on a phone) and the paused notice
(`.upload-error`, role status) in the composer.

| | from bottom | paused notice top minus last message bottom | reserve |
|---|---|---|---|
| A, Ember 390 | 0 → **74** | **−40.89 px** (covered) | 41.52px written |
| A, Library 390 | 0 → **75** | **−34.89 px** | 41.52px |
| A, Ember 390 + long upload error added | 136 | −102.79 px | 103.42px |
| f233dcf, same flow (Ember 390) | 0 → 33 | −40.89 px | none |
| A, 1440 (banner 28.38 px) | 0 → 0 | +15.59 px | pinned, fine |

Cause (measured by frame trace): the banner shrinks the list by 32.02 px in the same frame, so when the ResizeObserver runs the reader is
33 px from the bottom, 1 px past `BOTTOM_SLACK = 32`; `pin` is false, the reserve is added below them and they stay put. On f233dcf the
notice covers the same 40.89 px, so A does not make this case worse, but it does not do what it is for here either. Extra readable and the
other skins measured the same (ember/library/hedgewitch at 390, 320; banner always 32.02 px on a phone). Picture:
`blocker-refused-send-390.png`. Raw: `edge-two.json`, `logs/refused-base.log`.

Hint for the fix (inferred, not tried): decide "at the bottom" from where the reader was before this frame (for example the list's
`clientHeight` change since the last callback added to the slack), not from a fixed 32 px.

## Smaller findings

A
- Cliff at the slack edge (by design, measured): a reader 1–32 px up is pulled to the bottom on appear, moved R + d (Ember 390 short: 42–73 px;
  long: 63–94; 1440: 38–87); at 33 px up they are not moved and the notice covers the last message by 42–82 px. Moving a reader who was
  within 32 px so the last message clears is reasonable; it is at most 32 px more than a reader exactly at the bottom gets (`edge-slack.json`).
- Lean (owner's Code standard): `notice-reserve-wiring.test.ts` (40 lines) is source-text matching, which the standard names as a layer to cut;
  it is also why two mutants survive (a later CSS rule overriding the clamp). The `MutationObserver` fallback (6 lines + a 13-line test) serves
  browsers without ResizeObserver, which no current browser is; its own comment calls it a shortcut. `Math.max(0, …)` in `measure` is redundant
  (a sum of heights and margins). `noticeReserve.test.ts` is 155 lines with a 30-line DOM fake; its MutationObserver test repeats the
  bottom-pin test. Nothing else I would remove.
- Mutant survivors (2 test files): MutationObserver not disconnected; clamp overridden by a later `.upload-error > span` rule (two forms).
  All 21 others killed (list in `mutants-a.json`), including every mutant named in the brief.
- Old Safari (inferred from the CSS, not run): `overflow-y: clip` is Safari 16+. In Safari 15 the declaration is dropped, the span's box is
  still clamped to two lines but lines 3+ would paint below it, over the notice padding and the bar; the reserve follows the box, not that
  overflow. `overflow: hidden` would cover both (also inferred).
- A11y: Chromium exposes the alert with no name and no description and the full text once as its static text, so the `title` adds nothing
  there (`a11y.json`). Playwright's own name algorithm takes the `title` as the alert's name, so an engine or reader that does the same could
  read it twice (inferred; Firefox and screen readers not run).
- During a socket-fed stream the list's own follow-scroll lags the growing reply by up to 24–25 px, with or without a notice; once
  (Library 1440) the reply's tail sat 1.8 px under the notice for a frame. End state 0 px from bottom (`edge2-stream.json`).

B
- The cleanup dropped `expect(NOTICE_DRAWER_SHADOW_ALPHA).toBeGreaterThanOrEqual(0.06)`. Lowering the measured shadow to 0 or 0.03 now fails no
  test on 3aa9a2a (it failed on f233dcf). One line to restore (`mutants-b-b.json` vs `mutants-b-base.json`).
- Also gone: the pair-count pin `2 * 3 + 3`. Minor.

Pre-existing on f233dcf too (not caused by either branch)
- Upload error timer: each upload starts an uncleared 5 s timer, so an earlier one removes a later notice early.
- A window resize or rotation does not keep a reader at the bottom (f233dcf: 0 → 407 px at 844x390; tip 0 → 400) (`edge-resize-base.json`).
- 320x640 with the root font at 24 px: the bar already covers the last message by 13–49 px with no notice; with A and a notice the cover is 4–40 px.
- After 200 Chat/Home cycles in one page, switching to the second thread shows it empty (both builds); the 40 switches were run in a fresh page.
- The successful upload clears an error notice by design (`setUploadError(null)`), which is a "notice goes" event, so the slide happens (21.5 px for 20 up).

## What held

A, requirement by requirement (all seven skins unless said)

| Check | Result |
|---|---|
| Appear / grow / shrink / replace / go, reader at bottom: 7 skins × 390, 320, 1440 × standard, Extra readable × short ("File too large") and long | 84/84 cases: 0 px from bottom at every step; min gap last message → notice 13.07 px, its time → notice 25.98 px; padding and bar gap back to f233dcf's after go; no horizontal scroll (`steps-all.json`) |
| Reserve size | 41.52 / 61.91 px on a phone, 36.88 / 54.88 px at 1440 (two-line cap) |
| No notice: layout vs f233dcf (8 states each: bottom, 300 up, 20 more up, 4-line draft, cleared, rotated, back, Chat→Home→Chat) | 42/42 identical snapshots; 0 writes of the variable; no style attribute on the chat area (`identity.json`) |
| One live observer | 201 created, 1 live after 200 Chat/Home cycles; 1 live after 40 thread switches; without ResizeObserver 1 live MutationObserver (`robust.json`) |
| No ResizeObserver | Ember, Library × 390, 1440 × std, Extra × short, long: 16/16 at 0 px with positive gaps (`steps-noro.json`) |
| Two notices (paused + upload) and a third plain unclamped `.upload-error` | Reserve equals the measured sum every step (≤ 0.6 px); at 1440 reader stays at 0; at 390 see blocker |
| Thread switch with a notice | Reserve kept and correct in the other thread; space given back when it goes (`edge-thread.json`) |
| Chat → Home → Chat with a notice | Variable removed on Home; back to f233dcf padding, no notice (`edge-home.json`) |
| Timer during a wheel scroll | Reader never moved against the gesture; notice went at 26–30 px from bottom (`edge-gesture.json`) |
| No notice change, reader 20 or 200 px up (typing 4 lines, clearing, focus): | 0 px moved; with a notice showing also 0 (`edge-quiet.json`) |
| Slide when it goes, reader 20 px up | 42.0 px = 61.91 − 20 (owner picture) |
| Cap: 7 skins × 390, 320, 1440 × standard, Extra, root 24 px × long, 300-char word, emoji, Arabic, Japanese, newlines (378 cases) | Always ≤ 2 visible lines; third line's boxes start ≥ 3 px below the span; line 2 ends ≥ 3 px inside it; ellipsis seen in shots; no span or page horizontal overflow; reserve = measured ± 0 (`cap.json`, `shots/cap/`) |
| Clamp removed in the browser (stands in for "no clamp") | Notice up to 218.66 px, reserve follows exactly, reader at 0, gap ≥ 12.52 px |
| One-line notice vs 2fc40fd, 7 skins × 3 sizes × 2 modes, shot twice | 36/42 identical; the other 6 (all 1440 Extra) differ only in 3 small antialias spots that also differ between reshoots of one build (`pixdiff-oneline.json`) |
| Tests | Notice files 20/20 runs green (11 tests); full `npx vitest run` 297 files, 4883 passed; `npm run check` and `npm run build` pass |
| Trial merge with voice-server-limits + socket-hardening | Up to three notices (paused, voice-ended unclamped, upload). Tallest 165.34 px on a phone, 128.64 px at 1440; with root 24 px 288.57 px. Reserve equals the measured sum in every case; reader at 0. Voice sentences are at most two lines at 320 standard. At 320 with root 24 the last message is covered, same as without a notice (pre-existing) |

Hygiene (both): every commit author and committer `Bash <339706802+weldbuilder@users.noreply.github.com>`, subject only, no trailers; no
emails or names added; no raw colour added (the one hex line in B is the existing constant rewritten); A touches nothing under `theme/` or
`public/skins`. Line counts: A +261 −3 (production: `noticeReserve.ts` 50, Composer +14 −1, MessageList +2 −2; tests 195). B +29 −54.

B
| Check | Result |
|---|---|
| Real-flow shots: Settings → look → room card (Ember first for Hedgewitch) → Extra readable switch → Apply (saved to `sanctum.appearance.v2` and `PATCH /api/identity`), fresh load of /chat, upload error through the file input; 7 skins × 390x844, 1440x900 × decorated, Extra readable × one-line and long notice; f233dcf vs 3aa9a2a, shot twice | 56 cases: identical except one 10-px spot at (444,18) in the 1440 Extra header. Four more reshoots per build of the four affected cases: the spot takes the same two states on both builds; every other pixel identical across all 16 shots of each case. Computed notice colour, background, border and box identical in all pairs |
| `npm run gen:skins` on 3aa9a2a | no diff |
| Contrast gate after the cleanup | Lightened Hedgewitch notice ink: killed by `textures.test.ts`. Plated notice ink losing contrast: killed by `textures.test.ts`. Edge lightened: killed. (Drawer alpha: see finding) |
| Full `npx vitest run`, `npm run check`, `npm run build` | 295 files, 4871 passed; check and build pass |

## Merge of B into A (trial, never pushed)

`git merge --no-ff --no-commit 3aa9a2a` on 8ff693e: **no conflicts** (A touches Composer, MessageList, lib; B touches theme files and
`theme-hedgewitch.css`). Resolution for the real merge: none needed; then `npm run gen:skins` gives no diff. On the merged tree: full vitest
297 files, 4882 passed; `npm run check` and build pass; notice + theme tests 15 files, 227 passed. Merged contact sheets:
`merged-capped-long-390.png`, `merged-capped-long-1440.png`. Merged vs A alone, 7 skins × 390, 1440 × std, Extra, twice: below the header
strip identical except the known noise spots; in the header the companion status dot differs in shade between the two servers (seen in
crops; the servers' presence state, not a skin rule; inferred cause).

The voice + socket trial (for item 4) conflicts in `UPGRADE.md`, `docs/CONFIGURATION.md` and `packages/backend/src/services/ws.ts` between
those two branches, not with A; resolved mechanically (both doc texts kept; socket-hardening's constants kept without the voice re-export the
voice branch removed) only to build it.

## Pictures

- `owner-390.png`: Ember 390, dsf 2: one-line notice (gap 32.1 px, time 45.0 px, reserve 41.52 px, 0 from bottom); capped long notice (32.7,
  45.6, 61.91 px); after it goes for a reader 20 px up (slid 42.0 px once, then 0 from bottom, bar gap 32.6 px).
- `blocker-refused-send-390.png`: the blocker.
- `merged-capped-long-390.png`, `merged-capped-long-1440.png`: seven skins, merged A+B.

## Not verified

- Firefox and Safari (only Chromium installed); the Safari 15 note is read from the CSS.
- Real touch scrolling: CDP touch events and synthesized touch gestures did not scroll the list in headless Chromium, so the timer-during-gesture
  check is wheel only.
- A real model-streamed reply: the agent process exited with an error against the stub, so streaming was fed over the page's own socket
  (`stream_start` / `stream_token` / `stream_end`).
- Screen readers. iOS keyboard and safe-area behaviour.
- The `scripts/browser-mcp-filter.test.mjs` known failure did not appear in these runs.

---

# Re-check of 796d8c7

**A at 796d8c7: DO NOT SHIP**. The refused-send blocker is fixed in all seven skins. The new "at the end" flag has a wrong "no" case that 8ff693e
did not have: after a notice goes, a reader left within the 32 px slack, with no scroll event, is not pinned when the next notice comes, and that
notice covers the last message. Everything else held. B's part of the merge (347cbfa, the restored shadow pin) is fine.

Harness as before (loopback-only namespace, local stub, own worktrees `vc-ns-t` at 796d8c7 and `vc-ns-o` at 8ff693e then f233dcf, both removed).
Scripts: `bin/vcns-bool.mjs`, `bin/vcns-bool2.mjs`, `bin/vcns-hyg.mjs`, `bin/vcns-mutants-t.py`, `bin/vcns-owner-re.mjs`.

## Blocker: a wrong "no" after a notice goes

Repro (tip, Ember 390, any of the measured skins and sizes):
1. Reader at the bottom; an upload error shows. Reserve R: 41.52 px for a one-line notice, 61.91 px for two lines (phone); 36.88 and 54.88 px (1440).
2. The reader scrolls up d px, with R < d ≤ R + 32 (for example 80 px with the long notice). The flag is now false (correct).
3. The notice goes after 5 s. The list loses R px of padding. The reader does not need clamping, so `scrollTop` does not change and no scroll
   event fires. They are now d − R px from the bottom (3 to 32 px), inside the slack. The flag stays false.
4. The upload is retried and fails again. The new notice is not pinned and covers the last message.

| Ember 390, long notice, reader up | after it goes | tip: new notice top − last message | 8ff693e |
|---|---|---|---|
| 65 px | 3 px from bottom | −32.27 px, 65 px from bottom | pinned, +32.73 px |
| 80 px | 18 px | −47.27 px | pinned, +32.73 px |
| 93 px | 31 px | −60.27 px | pinned, +32.73 px |
| 100 px (outside the slack after it goes) | 38 px | −67.27 px | −67.27 px (same) |

The same window measured on Ember and Library at 390 and 1440 with one- and two-line notices (40 rows per build): tip covered by 5.9 to 64.0 px (24 cases)
whenever 0 < d − R ≤ 32; 8ff693e pinned every one of them. At 1440 even a reader 40 px up with the short notice is left 3 px from the bottom and
then covered by 24 px. `re-bool-window.json`. Picture: `owner-recheck-390.png` (panel 3: covered by 47.3 px, 80 px from the bottom).

Fix hint (inferred, not tried): pin when either the flag or the present distance says the reader is at the end
(`atEnd || list.scrollHeight - list.scrollTop - list.clientHeight <= BOTTOM_SLACK`). The flag alone keeps the banner fix; the present distance
alone is 8ff693e. The union covers both cases above.

## 1. Last round's blocker rows on the tip

Refused send (`update_running`; banner 32.02 px on a phone, 28.38 px at 1440) with the reader at the bottom:

| | 390 std | 390 Extra | 320 std | 320 Extra | 1440 |
|---|---|---|---|---|---|
| All 7 skins: from bottom | 0 | 0 | 0 | 0 | 0 |
| Gap paused notice → last message (min over skins) | +29.58 | +28.78 | +14.45 | +22.92 | +15.59 |

Paused notice plus long upload error plus a plain unclamped `.upload-error`: 0 px from bottom, gap ≥ +15.59 px, reserve equals the measured sum
(Ember and Library, 390 and 1440). `logs/re-refused-t.log`, `edge-two-re.json`.

## 2. Trying to make the flag wrong (tip t vs 8ff693e o; Ember; a notice comes after each sequence)

| Sequence | t: moved down / from bottom after / gap | o (8ff693e) |
|---|---|---|
| a1 scrolled up 200 on purpose, rotate to 844x390 | not moved; 662; −646 | same |
| a2 at bottom, rotate to 844x390 | pulled 462 px to the bottom; gap +15.7 | not moved; 462 up; −446 |
| a3 at bottom, viewport 844 → 500 tall (keyboard-like) | pulled 406 px; gap +32.7 | not moved; 406 up; −373 |
| a4 scrolled up 200, keyboard-like shrink | not moved | same |
| a5 at bottom, last message grows 300 px below (image or disclosure), no scroll | **pulled 369 px** to the bottom | not moved; covered |
| a6 same, then the reader wheels up 60 px | not moved | same |
| a7 scrolled up 200, content grows above | not moved | same |
| a8 scrolled up 200, composer grows with typing | not moved | same |
| a9 scrolled up 300, thread switch away and back (opens at the bottom) | at bottom, pinned, gap +16.0 | same |
| a10 scrolled up 300, Chat → Home → Chat (returns at the bottom) | pinned, gap +32.7 | same |
| a11 wheel up 60 px and a notice in the same task | not pinned (the flag sees the scroll first) | same |
| a12 scrolled up 200, a 32 px banner comes and goes | not moved | same |
| b1 at bottom, the composer's text box scrolls (30 lines) | pinned (filter works); last message under the tall bar, as on 8ff693e | same |
| b2 at bottom, a wide inner element scrolls sideways | pinned, gap +32.3 | same |
| b3 momentum wheel from 600 up to the end | pinned, +32.7 | same |
| b4 jump-to-bottom smooth scroll, notice after it ends | pinned, +32.7 (the flag updates at the end of the smooth scroll) | same |
| b5 jump-to-bottom smooth scroll, notice 60 ms in | ends 62 px from bottom, covered by 29.3 px | same |
| b6 short notice, reader 50 up, notice goes, new notice | **covered by 38 px** (blocker above) | pinned |
| b7 scrolled up 300, switch to a short thread | fine (no scrolling needed) | same |
| b8–b11 device scale 1.25, 1.5, 2, 3: wheel up 200 then back down | pinned, +32.7 | same |
| b12 scrolled up 300, send a message | not moved; the list does not follow on send from up there (both builds) | same |

No sequence I tried moved a reader who had scrolled up on purpose (a1, a4, a6–a8, a12). The flag says "yes" without a scroll event only when the
reader was at the end and the layout moved them off it: rotation (a2), a shorter viewport (a3), content growing under them (a5). In those
cases the tip returns them to the end; 8ff693e left the notice covering them. a5 is the only one that could surprise someone: a reader at the end
who opens a disclosure or whose image loads, and is reading its top, is pulled 300+ px down when a notice comes. They had not scrolled, so this is
a smaller finding, not a blocker. b5 is the same on both builds: a notice arriving during the list's own smooth scroll leaves the reader short by the reserve.

## 3. Listener hygiene and cost

| | t | o |
|---|---|---|
| Capture scroll listeners on the chat area, live after open / after 200 Chat/Home / after 40 thread switches | 1 / 1 (201 added, 200 removed) / 1 | 0 |
| `--notice-reserve` writes, list `scrollTop` writes, no notice ever (open, cycles, switches, wheel, typing) | 0, 0 | 0, 0 |
| No-notice layout against f233dcf, 7 skins × 390, 320, 1440 × std, Extra (8 states each) | 42/42 identical, 0 writes, no style attribute | |
| Scroll frames on a long thread (300 messages seeded, 50 rendered), 300 frames, 3 runs | median 16.7 ms, p95 16.7–16.8, max 16.8 | median 16.7, p95 16.7–16.8, max 16.8–33.4 |
| Page script time over the run (CDP) | 0.038–0.051 s | 0.036–0.041 s |

The scroll cost was compared with 8ff693e, which has no listener and the same scroll path as f233dcf. Any difference is within run-to-run noise.

## 4. The rest, briefly

| Check | Result |
|---|---|
| Appear / grow / shrink / replace / go, 7 skins × 390, 320, 1440 × std, Extra × short, long | 84/84 at 0 px from bottom; min gap 13.07 px (message), 25.98 px (time); same minima as 8ff693e |
| One-line notice, tip vs 8ff693e, 7 skins × 3 sizes × 2 modes, each shot twice | 33/42 identical; the 9 others (all 1440) differ only at the four known noise spots (10–16 px), each of which also differs between reshoots of one build |
| Two-line notice, same matrix | 34/42 identical; the other 8 only at the same noise spots |
| Capped long notice, 390 and 1440 | 20/28 identical; the other 8 only at the same noise spots |
| Slide and slack numbers (Ember, Library × 390, 1440 × short, long × 11 distances) | 88/88 identical to the 8ff693e run |

## 5. The merge

`796d8c7`'s tree equals a mechanical `git merge-tree` of 362f8d5 and 347cbfa (bf9161d), so there was no hand resolution. `npm run gen:skins` on
the tip: no diff. Contact sheets from the tip: `recheck-capped-long-390.png`, `recheck-capped-long-1440.png`. Pixel for pixel they match
8ff693e's shots except at the noise spots, so they look as the merged trial did.

## 6. Mutants, tests, hygiene

22 hand mutants on the two notice test files (`re-mutants.json`). Killed: flag never updated; listener never added; flag updated from any scroll;
flag read fresh at sync; flag read after the padding change; listener not removed; slack 0; reserve kept; no pin; observer not disconnected;
margins ignored; either overflow declaration removed; the two swapped; clamp removed; clamp 3; span removed.
Survived:
- **listener added without capture**. In a browser, scroll does not bubble, so the flag would never update; the test's fake hands every
  scroll to every ancestor whatever the capture flag. Worth a test.
- initial `onScroll()` dropped (the flag starts true): minor.
- `title` removed (the wiring test now checks only `<span>{uploadError}</span>`): minor.
- the two clamp-override survivors from last time (a later CSS rule) still survive. The MutationObserver one is moot.

Full `npx vitest run --maxWorkers=2`: 297 files, 4882 passed, 2 skipped. `npm run check` and `npm run build` pass.
Hygiene on f4bd67f, 3852410, 85da10d, 362f8d5, 796d8c7: author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`,
subject only, no trailers, no emails or names added, nothing under `theme/` or `public/skins` from A's commits.

## 7. Lean

8ff693e → 362f8d5: `noticeReserve.ts` +18 −17 (51 lines), Composer +2 −1, `noticeReserve.test.ts` +33 −19 (169 lines), wiring test +4 −4 (40 lines).
A in total against f233dcf: +277 −3 (production about 70 lines). Removed as asked: the MutationObserver fallback, `Math.max`, the
padding-block checks. Left that should not be there:
- `const pin = list !== null && atEnd;` followed by `if (list && pin)`: the `list !== null` is redundant.
- `notice-reserve-wiring.test.ts` still matches source text (the standard's "tests that match source text"); it is why three CSS/markup mutants
  survive.

## Not verified (re-check)

Firefox and Safari 15 (the `overflow: hidden` then `overflow: visible clip` order is read from the CSS: Safari 15 drops the second and keeps
`hidden`; inferred). Real touch momentum (wheel only). A real model-streamed reply.

---

# Re-check of abfaad2

**A at abfaad2: SHIP.** The 24 "wrong no" cases now pin. The refused send still pins in all seven skins. Readers who are more than the slack
from the bottom are never moved, and the OR adds no new pull. Every earlier check held. No blocker found.

Worktrees `vc-ns-t` (abfaad2) and `vc-ns-o` (f233dcf), loopback-only namespace and local stub as before, both removed at the end.

## 1. Last round's blocker (the 24 cases)
Ember and Library × 390 and 1440 × one- and two-line notices. The reader is up d px with R < d ≤ R + 32; the notice goes; the upload is retried:
**24/24 pinned, 0 px from the bottom, gap ≥ +15.97 px** (796d8c7: 24/24 covered by 5.9–64 px).
Readers left more than 32 px up after the notice went (12 cases): not moved, the same as every earlier build.
Readers the browser clamped to the bottom (4 cases): gap +32.1 to +39.1. Raw data: `re-bool-window-r2.json`.

## 2. Refused send
All seven skins × 390, 320, 1440 × standard and Extra readable (42 rows): 0 px from the bottom, smallest gap +14.45 px.
At 390 standard: Ember +33.1, Cloister +39.9, Hedgewitch +29.6, Library +40.1, Velvet +40.1, Greenhouse +39.7, Celestial +40.4.
Paused notice + long upload error + a third plain notice (Ember and Library × 390, 1440): 0 px, gap ≥ +15.59 px.

## 3. The OR, and trying to fool the flag (Ember; a notice comes after each sequence; abfaad2 compared with 796d8c7)

| Sequence | abfaad2: moved / from bottom after / gap | 796d8c7 |
|---|---|---|
| Scrolled up 200, rotate to 844x390 | 0 / 662 / −646 | same |
| Scrolled up 200, keyboard-like shrink | 0 | same |
| At bottom, rotate to 844x390 | pulled 462 to the bottom / +15.7 | same |
| At bottom, keyboard-like shrink | pulled 406 / +32.7 | same |
| At bottom, last message grows 300 px under the reader, no scroll | pulled 369 / +32.3 | same |
| At bottom, last message grows 1500 px under the reader, no scroll (new) | **pulled 1569** / +32.3 | flag path, same logic |
| At bottom, rotate to 844x390, then wheel up 100 (new) | 0 | |
| Scrolled up 40, last message shrinks 20 px, so now 20 px from the bottom (new) | pinned (moved 75) | not pinned |
| Scrolled up 100 in landscape, rotate to portrait (clamped to the bottom) and back (new) | pulled 462 | flag path, same logic |
| Grows 300, then wheel up 60 | 0 | same |
| Scrolled up 200: content grows above / composer grows / banner comes and goes | 0 / 0 / 0 | same |
| Wheel up 60 and a notice in the same task | not pinned | same |
| Thread switch, Chat→Home→Chat (both reopen at the bottom) | pinned, +16.0 / +32.7 | same |
| Composer text box scrolls; inner element scrolls; momentum to the end; smooth scroll ends; scale 1.25, 1.5, 2, 3 | pinned, +32.3 to +32.7 (the text-box case shows the gap to the tall composer bar, −100.5, the same on f233dcf) | same |
| Notice 60 ms into the list's own smooth scroll | ends 62 px short, covered 29.3 | same (all builds) |
| Short notice, 50 up, it goes, new notice | pinned, +32.7 | covered, −38.3 |
| Scrolled up 300, sends | not moved (the list does not follow from there) | same |

**The OR breaks nothing new.** It only adds a pin when the reader is within 32 px of the bottom at that moment, which is 8ff693e's rule. Every
reader more than 32 px from the bottom both before and after a change moved 0 px.

**Worst pull:** 1569 px. The reader was at the end when something below them grew 1500 px without the list following and without them
scrolling (a long tool result or image opening in the last message), and then a notice came. This is the flag's behaviour since 796d8c7, not the
OR's.
- Realistic? (Inferred.) An upload error or the paused notice follows the reader's own action at the composer, where going to the bottom
  is expected.
- Where it could surprise: the voice-ended notice on the voice branch arrives without any action, and would pull a reader who opened something
  long in the last message.
- The landscape → portrait → landscape round trip (462 px) is the same kind of case: the portrait clamp really put them at the bottom.

By the brief's rule ("a reader who was at the bottom … returned to it is not a blocker") neither is a blocker.

## 4. No notice
- No-notice layout against f233dcf: 42/42 identical, 0 variable writes, no style attribute.
- One capture listener after 200 Chat/Home cycles (201 added, 200 removed) and after 40 thread switches; 0 writes with no notice.
- Scroll frames: median 16.7 ms in both builds, p95 16.7–16.8, max 16.8. Page script time 0.030–0.038 s against f233dcf's 0.031–0.035 s.
- Appear / grow / shrink / replace / go, 7 skins × 390, 320, 1440 × standard, Extra readable × short, long: 84/84 at 0 px, smallest gaps
  13.07 px (message) and 25.98 px (time).

## 5. Mutants, tests, hygiene
**Killed:**
- flag only, distance only, AND instead of OR;
- listener without capture (the new fake DOM catches it), listener removed without capture;
- flag updated from any scroll, flag never updated;
- slack 0, distance read after the padding change.

**Survives:** dropping the first `onScroll()` at mount. This is harmless while `atEnd` starts true; whether that start value is right is not tested.
The CSS clamp-override and `title` survivors from before are unchanged.

**Full runs:** `npx vitest run --maxWorkers=2`: 297 files, 4883 passed, 2 skipped. `npm run check` and `npm run build` pass.

**Hygiene, abfaad2:** author and committer exact, subject only, no trailers, no names, emails or raw colours. It changes only
`noticeReserve.ts` (+4 −2) and its test (+19 −6).

## 6. Lean
- `noticeReserve.ts` is 53 lines; `noticeReserve.test.ts` is 182 lines.
- `nearEnd` is used twice and earns its place. `list !== null &&` in the OR is needed for the type.
- Still left from before: the source-text wiring test (40 lines), and the `shortcut:` comment, which is accurate.
- Nothing new that should not exist.

## On the design question
I found no case this design gets wrong under the brief's rules. Inferring "at the bottom" from the reader's last scroll, OR'd with the present
distance, covers:
- a banner shrinking the list unseen;
- a notice that went leaving the reader near the end;
- every deliberate-scroll case I could build.

The one thing it cannot know is whether a reader who was at the bottom has since started reading something that grew under them without
scrolling. A scroll-free design cannot know that either, short of tracking focus or clicks on the content. If the owner wants such readers
left alone, the inferred one-line rule would be to clear the flag when the list's scroll height grows while no notice is changing. I have not
built or measured that.

Not verified: Firefox and Safari, real touch momentum, a real model-streamed reply.
