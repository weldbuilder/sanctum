VERDICT: DO NOT SHIP (one blocker, B2: the held padding gets stuck when the chat gets taller, and a reader at the very bottom cannot clear it; B1 is fixed and everything else holds)

# Verify bash/notice-spacing (458fa20) against 158f814 and bash/notice-plates (f233dcf), round 2

The delta is two commits, 7dc4c81 and 458fa20, and only touches `packages/frontend/src/lib/noticeReserve.ts` and the two
test files. Pass 1's blocker B1 is fixed. In the full scroll matrix (210 runs, 1,050 measured steps), no reader who was
not at the bottom saw anything move by more than 1 px. Ordinary pinning with no notice is the same as in the control.
With no notice, the layout is the same as the control in all 252 snapshots, and every pixel difference matches the
noise between two shots of the same build. The new problem is in the hold itself. In the normal case it is released
correctly. But if the chat area gets taller while padding is held, the browser pushes the reader to the very bottom
with a blank band of up to 143 px (390) or 73 px (1440) under the last message. Wheel, End and scrolling down cannot
clear it, because the release only happens on a downward scroll and nothing can scroll down from the bottom.

## Blocker

**B2. The hold gets stuck at the bottom after the chat area grows taller.**
- Repro (390x844, any skin, long thread):
  1. Scroll to the bottom and show the long upload error (reserve 143.47 px).
  2. Scroll up 9 or 20 px and let the notice go on its 5 s timer. The padding is held: 143.47 or 132.47 px over base.
  3. Make the viewport taller by 20, 60 or 200 px (a window resize, a rotation back to portrait, devtools closing).
- Result on the tip:
  - The browser clamps `scrollTop` upward and the reader ends at fromBottom 0. The padding stays at 245.47 px (base
    102) and there are 168.84 px of blank between the last message and the bar (Ember).
  - Six 40 px wheel ticks down change nothing. Pressing End changes nothing. The padding stays held.
  - Only a new message (MessageList's own scroll) or scrolling up and back down releases it.
  - Same in Library. At 1440x900 (+20 px), 72.88 px stay held with 77.63 px of blank.
  - 13 of 13 runs stuck: Ember and Library at 390 (each with d 9 and 20 and growth of 20, 60 and 200 px), plus 1 run
    at 1440.
- Why: `onScroll` releases only when `list.scrollTop > st.lastTop` (a downward scroll). The clamp is an upward scroll
  that lands inside the slack, so it is ignored. After that, no downward scroll is possible.
- Checked fix: the same build with the direction test removed (mutant H09, served from its own build) released at
  the clamp in 6 of 6 runs. Ember 390 ended at padding 102 and blank 25.8 px, with nothing left held. I did not run the
  rest of the matrix against that variant.
- This is new in round 2. The control has no reserve, and 158f814 had no hold.
- Evidence:
  - p3h/stuck.jsonl, p3h/stuck-1440.jsonl, p3h/stuck-H09.jsonl
  - logs/hold-stuck*.log
  - Screenshot: stuck-w390-taller.png (third panel of release-pair-390.png)
- How it looks: the reader is at the bottom, and a band about one and a half messages tall stays empty above the
  bar. Scrolling down does nothing. Their own next message or the companion's next reply fixes it.

## B1 (pass 1) is fixed

Pass 1's exact repro was run with its own script (`ns2-p3b.mjs`). Steps: long notice, reader 60 px up, notice goes on
its timer. Result: 0 px shift in all 14 tip cases (7 skins x 390 and 320). Examples: scrollTop 3300 to 3300 (Ember 390)
and 3771 to 3771 (Ember 320). Pass 1 measured -83 and -104 px for these. The control is also 0. The reader ends 9 px
from the bottom with the rest of the padding held. Log: logs/p3b.log.

## Measurements

### 1. Scroll matrix: tip, mid-viewport message top and scrollTop, tolerance 1 px

- Offsets: 0, 1, 7, 8, 9, 20, 31, 32, 33, 60, 100, 142, 144, 300 and 600 px.
- Order A (scrolled first): reader up d px, notice appears, grows (the text node changed in place), shrinks, is
  replaced (cleared for 250 ms, then shown again) and goes on its real timer.
- Order B (notice first): pinned while the notice appears, then up d px, then grow, shrink, replace and go.
- Coverage: Ember and Library at 390x844, 320x640 and 1440x900 (180 runs). The 60 px case in the other 5 skins at all
  three sizes (30 runs). DSF 1.

| Check | Result |
|---|---|
| Steps where a reader more than 8 px from the bottom saw content move more than 1 px | **0** of 1,050 steps |
| Reader at the bottom (fromBottom of 8 px or less) not kept at fromBottom 0, or not clear of the notice | **0** |
| Replace (clear, then show) re-pins a scrolled-up reader | never: after the clear they sit at 9 px, outside the slack |
| Page errors | none |

Held padding after the notice goes (order B, notice "two" at the end) and the release slide when the reader reaches the
bottom:

| d (px) | 1440 held / slide | 390 held / slide | 320 held / slide |
|---|---|---|---|
| 9 | 36.88 / 37 | 61.91-62.47 / 62 | 82.3 / 82 |
| 20 | 25.88 / 26 | 50.91 / 51 | 71.3 / 71 |
| 31-33 | 12.9-14.9 / 13-15 | 37.9-39.9 / 38-40 | 58.3-60.3 / 58-60 |
| 60 | 0 / 0 | 10.91 / 11 | 31.3 / 31-32 (all 7 skins) |
| 100 and up | 0 / 0 | 0 / 0 | 0 / 0 |

In order A (scrolled up before the notice), the room below the reader always covered the reserve, so nothing was held.
Release then caused 0 px movement.

**The 1-8 px band.** Readers 1, 7 or 8 px up count as at the bottom (`BOTTOM_SLACK = 8`). When a notice appears they
are pinned, so the content rises by the reserve plus the offset. For example, at 390 with d = 8 it rose 70 px. 9 px is
the first offset that is never moved. This is the boundary as documented. I do not count it as a blocker, but it is
the one place where a reader who is technically "up" sees content move.

Data: p1m/matrix.jsonl, p1m/matrix7.jsonl, p1m/matrix-report.txt, p1m/matrix7-report.txt.

### 2. Slack 32 to 8: does ordinary pinning change? No.

- `BOTTOM_SLACK` and `atBottom` are used only in `noticeReserve.ts`. MessageList.tsx is not in the delta, and its own
  `SCROLL_THRESHOLD = 120` is unchanged.
- With no notice, `syncNoticeReserve` never stores state, because the measured 0 equals the default. So `onScroll`
  returns at once.
- Measured with no notice ever shown, tip vs control. Ember and Library at 390 and 1440. Reader 0, 5, 10, 20, 30, 40,
  119 and 121 px up. A new message on the socket, then a streamed reply (stream_start, cumulative tokens, stream_end).

| Reader up | Tip and control (all 32 pairs identical) |
|---|---|
| 0-119 px | follows to fromBottom 0 after the new message, while streaming and at stream end |
| 121 px | stays: 252-309 px from the bottom afterwards, the same in both |
| Padding / `--notice-reserve` | always base (82.5 or 102 px) / unset |

Data: p2f/follow.jsonl, p2f/follow-table.txt.

### 3. The hold

**Twenty notices in a row while scrolled up** (Ember, Library and Celestial at 390). Mixed texts, and the reader nudged
5 px up and 3 px down in each cycle.

| Check | Result |
|---|---|
| Largest padding | 245.47 px = base 102 + largest reserve 143.47 (bounded) |
| Held amount per cycle | 130.47, 128.47, ... down to 92.47 px; never grows |
| After reaching the bottom | padding exactly 102 px, variable unset |

**Release** (3 skins at 390, d 9 / 20 / 60 with the long notice). The table shows the slide of the last message when the
reader arrives at the bottom: px, moving down, in one frame.

| Way down | d 9 | d 20 | d 60 | Scroll events | Ends at fromBottom 0 and stays | Padding back to base |
|---|---|---|---|---|---|---|
| scrollTop set to max | 134-135 | 123-124 | 83-84 | 2 | yes | yes |
| Wheel, small ticks | 134-135 | 123-124 | 83-84 | 2 | yes | yes |
| Wheel burst with decaying momentum | 134-135 | 123-124 | 83-84 | 2 | yes | yes |
| End key | 134-135 | 123-124 | 83-84 | 2 | yes | yes |
| New message (MessageList smooth scroll) | 134-135 | 124 | 84 | 7-9 | yes | yes |
| Streaming reply | 128 | 116-117 | 76-77 | 12-15 | yes | yes |
| `scrollIntoView` on the last message | scrolls up instead (block end); hold kept | | | 13-15 | no (199-250) | no |

- At 320 with d 9, the slide is 154-155 px (held 163.86).
- No loop or repeated bounce. In the wheel and key cases, there is exactly one frame where the last message drops by
  the held amount. The new-message and stream cases show one reversal: the content glides up about 60-85 px (the
  smooth scroll), then snaps down about 120 px in one frame, then stays.
- One of 63 runs (Celestial, d 20, scrollTop set to max) read fromBottom 19 px 0.8 s later. It did not repeat in 2
  re-runs.

How it looks: once the notice has gone, a reader sitting 9-60 px up sees a band of 25-170 px of empty space under the
last message. The bar does not move. The first downward nudge of 1-3 px makes the whole conversation drop by that band
in one frame, the opposite direction to their scroll. After that it behaves normally.

The builder's note ("up to about 132 px ... 84 px in one measurement") understates the maximum. The held amount is the
full reserve at d 9: 143 px at 390, 164 px at 320, and more with Extra readable. The slide is 134-155 px.

Pair: release-pair-390.png (panels 1 and 2 = release-w390-1-held.png and release-w390-2-released.png, Ember, d 20).
Panels 1 and 2 were shot after a send test, so the thread ends with the stub's "[Agent error ...]" reply.

**Lifecycle with a hold active** (Ember and Library at 390, and Ember at 1440; d 20):

| Event | Result |
|---|---|
| Send a message | releases: fromBottom 0, base padding |
| 390 to 320 and back, 390x844 to 844x390 and back | hold kept (132.47 px), reader still 9 px up; reaching the bottom releases to base |
| Chat to Home to Chat (1440) | padding at base, state cleared |
| Thread change (1440, to "Garden plan", 2 messages) | **hold carried into the other thread (144.38 = 82.5 + 61.88)**. The thread is too short to scroll, so it is never released there; harmless to look at in that thread (N7) |
| Chat area grows taller | **stuck (B2)** |
| No notice ever: scrolled around, resized | padding always base, variable never set |

Data: p3h/release-*.jsonl, p3h/release-table.txt, p3h/cycles.jsonl, p3h/life-*.jsonl.

### 4. No-notice identity, tip vs f233dcf (7 skins x 1440 / 390 / 320)

| What | Result |
|---|---|
| Layout snapshots (scrollTop, scrollHeight, padding, `.main-area` style, every message box, composer box) | 252 states, **0 differences** |
| Chat pixels: short and long thread, bottom and scrolled up, empty and 5-line composer (168 states) | 77 differ (2-56 px, max delta 3-17) |
| Of those, also differing tip vs a second tip shot | 56 |
| The other 21 | All explained by a reshoot: in each, the control differs from its own reshoot (c2), or a tip reshoot (t3) equals c2, or the tip differs from t3 (p1-noise-floor.txt) |
| Home | 21 of 21 identical |
| Settings | Only the worktree path in the identity notice differs ("ns2-t" vs "ns2-c"): 3944-4578 px, and 14012 px at Ember 1440; crop checked |

**Notice showing, reader at the bottom** (final tip, all 7 skins). Minimum gap to the notice top, in px, for the last
message and for its time:

| Size | Two-line notice | Long notice | Worst skin |
|---|---|---|---|
| 1440 | 15.97 / 28.22 | 15.97 / 28.22 | Ember |
| 390 | 28.20 / 41.95 | 28.64 / 42.39 | Hedgewitch |
| 320 | 12.68 / 25.59 | 13.12 / 26.03 | Ember |

- In every case the reader stays at fromBottom 0, and there is no horizontal scroll.
- Contact sheets, re-shot on the final tip: contact-sheet-notice-390.png and contact-sheet-notice-1440.png.

### 5. Without ResizeObserver (deleted by an init script) and cleanup

| Check | Ember / Library at 390 and 1440 |
|---|---|
| Notice appears | reserve 61.91 px (390) / 36.88 px (1440); clear by 15.97-38.74 px |
| Text grows in place | reserve follows (143.47 / 72.88) and the reader is still clear |
| Longer replacement, then goes on its timer | follows; variable removed; back to base |
| Reader 60 px up when it goes | 0 px shift |
| Notice grows by style only (font size) | **not followed**: covers the last message by 95-226 px (N8; the MutationObserver cannot see re-wraps) |
| Errors | none |

200 Chat to Home cycles at 1440, with a notice in each of the first 20 visits:

| Run | Scroll listeners added / removed | Live on `.main-area` (capture) | Observers made / live |
|---|---|---|---|
| Tip, ResizeObserver present | 604 / 200 | 1 | RO 201 / 1 |
| Tip, ResizeObserver removed | 604 / 200 | 1 | MO 202 / 1 on the composer |
| Control | 403 / 0 | none | - |

- The other 201 live listeners on `.message-list-container` are React's own `onScroll`. They are never removed and the
  same in the control; each one goes with its element.
- After the cycles: variable unset, padding 82.5 px. No ResizeObserver loop or window errors in any run.

Typing 200 characters with a notice showing (Library 390, 3 runs each):

| Run | Wall time | Input-to-second-frame p50 / p95 |
|---|---|---|
| Tip | 391-424 ms | 185-248 / 256-333 ms |
| Control | 406-436 ms | 179-204 / 250-287 ms |
| Tip without ResizeObserver | 384-392 ms | 145-269 / 191-334 ms |

These are inside the run-to-run spread of this headless setup.

### 6. Tests and mutants

- `npm run check`: exit 0. `npm run build`: exit 0 on the tip and the control.
- Full vitest on the tip (no prompts/wakes, no ~/Documents/companion-home): 297 files, 4894 passed, 2 skipped.
- The two test files, 20 times: 20 of 20 passed (22 tests). Frontend `--no-isolate`: 45 files, 526 tests passed.
- Mutants (ns2/mutants.json, bin/ns2-mutants.py). Each was run against the two files, the full frontend suite and
  tsc. 26 of 34 were killed.

| Survivors | Note |
|---|---|
| M10 watch call commented out, with the exact text kept in a comment | contrived: text in a comment |
| M14 wrong variable name, with the correct text kept in a comment | contrived: text in a comment |
| M12 a later `padding-bottom: 5.5rem` inside the same `.message-list` rule | realistic; turns the feature off on desktop |
| M13 the same, in the phone rule | realistic; turns it off on phones |
| H08 release without re-pin | close to equivalent: the browser clamps to the bottom anyway |
| H09 direction check removed | this survivor is the B2 fix: the tests do not care about direction |
| H10 state not deleted on cleanup | equivalent in the app (`.main-area` unmounts too) |
| H16 `lastTop` never updated | the direction check is never tested |

Killed this time, unlike pass 1: M01, M03, M04, M09, M11 and M18.

Killed new hold mutants:
- H01 hold never released
- H02 released while scrolled up
- H03 slack back to 32
- H04 replace re-pins
- H05 give-back sign flipped
- H06 scroll listener never removed
- H07 no hold
- H11 no MutationObserver fallback
- H12 MO never disconnected
- H13 cleanup reads the parent again
- H14 hold below the measured reserve
- H15 listener in the bubble phase

### 7. Hygiene

- Both commits: author and committer are exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`. Subject
  only, with an empty body and no trailers (SSH-signed; signature not checked).
- No names or emails in the diff. No hex, rgb or hsl colour. Nothing under `theme/` or `public/skins`.
- Trial merges:
  - `git merge-tree` and `merge --no-commit` in throwaway worktrees: origin/bash/socket-hardening (89f56ae) and
    origin/bash/hardening (30d0dc7) both merge cleanly.
  - `npm run check`: exit 0 on both.
  - Frontend vitest: 52 files / 591 tests and 51 / 670 passed.

## Other findings (not blocking)

- **N7.** The hold is not cleared on thread change. In a thread too short to scroll it can never be released, and the
  padding stays at base plus the hold until the reader scrolls to the bottom of a long thread.
- **N8.** The MutationObserver fallback does not follow a notice that grows from a style or width change (a font swap,
  a resize re-wrap). It does follow text changes and notices coming and going.
- **N9.** Sub-pixel remnant: in order A at 320, d 9, a hold of 0.3 px is left with the variable set to "0.3px". It is
  invisible and released at the bottom.
- **N10.** The hold is only given back on reaching the bottom, not when the reader scrolls up, which would cost no
  movement. That is why the release slide reaches the full reserve.
- **N11.** M12 and M13 still survive: the wiring test does not catch a later padding override in the same rule.

## Not verified

- A real phone keyboard or URL bar.
- The B2 fix variant against the whole matrix.
- Extra readable or root font 20 for the release slide (the slide grows with the reserve).
- Fonts are fallback fonts. SSH signatures not checked.

## Method, stubs, cleanup

- Everything (servers, browsers, builds, tests) ran inside an `unshare -Urn` namespace with only `lo` up, behind
  pass 1's guard. Servers ran with `env -i` and a local 503 stub for every model and speech URL.
- Network check at the start and end (logs/netcheck-start.txt, logs/netcheck-end.txt): no route, only `lo`, 1.1.1.1
  and api.anthropic.com unreachable.
- Stub counts: 274 requests, 255 POST /v1/messages and 19 HEAD /. The POSTs are the server's background runs plus the
  send tests; the send produced the "[Agent error ...]" stub reply.
- The tip server tried huggingface.co 56 times for a tokenizer and failed DNS, since the namespace has no network. No
  real model or speech call was possible.
- After heavy runs the server sometimes served an empty thread for a short while; the harness waits and reloads.
- `npm ci` ran outside the namespace, before any server started.
- Cleanup:
  - Servers (3931, 3932, and 3933 for the H09 build), the stub and the namespace holder were stopped. Only PIDs I
    started were killed.
  - Worktrees ns2-t, ns2-c, ns2-mut, ns2-m-sh and ns2-m-h were removed. Other worktrees were not touched, and the main
    checkout was untouched.
  - Server homes were deleted. The p1 shots were trimmed to samples.
  - Nothing was committed or pushed.

Evidence: /home/user/sanctum/.review/ns2/ (bin/ scripts, logs/, p1m/, p2f/, p3h/, p4s/, p5/, p1/ samples,
mutants.json, contact sheets, release-pair-390.png).
