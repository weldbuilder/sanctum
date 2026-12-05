VERDICT: DO NOT SHIP (B2 is fixed, but a new blocker, B3: the release now fires without the reader scrolling, so a chat area 1-25 px taller, or a last message 23 px shorter, drops a reader who is 9-30 px up by 53-132 px; the old tip moved them 0 px)

# Verify bash/notice-spacing round 3 (7cf5422) against 458fa20 (old tip) and f233dcf (control)

Tip checked: 7cf5422, fetched by name. The branch moved on the remote to 9e8cc07 while I was working; this report covers
7cf5422 only. All numbers below are measured unless marked "inferred".

The round-3 change does what it says for B2: the held padding no longer sticks at the bottom, by any route I tried. But
removing the direction check also lets the release fire for a reader who did nothing. The builder's premise ("a hold
only ever exists with the reader at least 9 px up, so a reader inside the 8 px band has arrived") is false. A holding
reader sits at exactly 9 px from the bottom. Any change that shortens that distance without a scroll puts them inside
the band: a chat area 1 px taller, or content below them a few px shorter. The ResizeObserver then releases the whole
hold and re-pins, and the conversation drops by the held amount.

## Blocker

**B3. A reader who did not scroll is dropped by the held amount when the chat area grows a little, or the content below them shrinks.**

Repro (Ember, 390x844, DSF 2, long thread):
1. Scroll to the bottom and show the long upload error.
2. Scroll up 20 px and let the notice go on its 5 s timer. The padding is held at 234.47 px (base 102), and the reader
   sits 9 px from the bottom.
3. Then do one of these, with no scroll:
   - make the viewport 1 px taller; or
   - first scroll up 21 px more (30 px from the bottom), then make it 25 px taller; or
   - edit the last message (`message_edited`) so it gets shorter.

Measured: how far a message near the middle of the screen moved on screen. 0 means nothing moved.

| Case | Reader before | Tip 7cf5422 | Old tip 458fa20 |
|---|---|---|---|
| 390, chat area +1 px | 9 px up | **125** (Ember) / 124 (Library) | 0 (ends 8 px up, hold kept) |
| 390, +2 px | 9 px up | 126 / 125 | 0 |
| 390, +4 px | 9 px up | 128 / 127 | 0 |
| 390, +8 px | 9 px up | 132 / 131 | 0 |
| 390, +25 px | 30 px up | **128 / 127** | 0 (ends 5 px up, hold kept) |
| 390, +40 px | 50 px up | 0 (not in the band) | 0 |
| 1440x900, +1 / +2 / +4 / +8 px | 9 px up | 53 / 54 / 56 / 60 (Ember and Celestial-salon alike) | 0 |
| 1440, +25 px | 30 px up | **56** | 0 |
| 1440, last message edited ~23 px shorter (no clamp) | 30 px up | **55** | 0 |
| 1440, the same edit | 9 px up | 76 | 14 (browser clamp only) |
| 390, the same edit (clamps) | 9 / 30 px up | 247 / 226 | 114 / 93 (browser clamp only) |
| Notice still showing, reader 20 px up, +4 px | 20 px up | 0 | 0 |

- In the no-clamp rows the browser moves nothing, because the viewport only grows into blank padding. The whole movement
  is the release: it shrinks the padding by the held amount and pins to the bottom.
- On the control f233dcf, the same reader (no hold) sees nothing move for the same growth (inferred from the mechanism;
  the control has no held padding to give back).
- Picture: `/home/user/sanctum/.review/ns3/b3-taller-drop-390.png`. Panels 1-2 are the old tip: reader 30 px up, then
  25 px taller; nothing moves. Panels 3-4 are the tip with the same steps: +127 px. Lines mark the same message.
- Evidence: p1/nonscroll-t.jsonl, p1/nonscroll-o.jsonl, p1/nonscroll-t1440.jsonl, p1/nonscroll-o1440.jsonl.

Why it matters:
- Growth like this happens without the reader doing anything: a desktop window dragged taller (it passes through 1 px
  steps), a phone keyboard or URL bar settling, an element above the list changing height.
- Shrinks like this happen too: an edit, a removed reaction, or a tombstone shorter than the message.
- The reader is reading 9-30 px up and the whole conversation jumps down by up to the full reserve.

Mutant R01 (the direction check restored for every trigger) is killed by a test. So the tests now forbid the old
behaviour that kept these readers still.

Possible fix (inferred, not built or tested): release from an observer only when the browser actually clamped the
reader (the distance from the bottom is about 0 and scrollTop went down). Keep the direction test for scroll events.
A reader who ends 1-8 px up without scrolling keeps the hold. They are not stuck: their next 1 px scroll down releases
it. That would keep the B2 fix (clamp cases) and remove B3 (no-clamp cases). Clamp cases would still slide by the held
amount on top of the clamp, as pass 2 accepted for B2.

## B2 (pass 2): fixed

Steps: hold with the reader d px up, then make the chat area taller by g px, then six 40 px wheel ticks down.

| Build | Coverage | Stuck after taller | Stuck after wheel | Padding after | Blank under last message |
|---|---|---|---|---|---|
| Tip | 390x844: 7 skins x d 9, 20 x g 20, 60, 200 (42 runs) | 0 | 0 | base 102 | 28-39 px (normal) |
| Tip | 1440x900 and 320x640, Ember and Library (24 runs) | 0 | 0 | base 82.5 / 102 | 13-39 px |
| Old tip 458fa20 | 390, Ember and Library (12 runs) | 12 | 12 | 245.47 / 234.47 | 164-183 px |

Other ways to the bottom without scrolling down (390, d 9 and 20):

| Way | Tip: Ember, Library, Cloister, Celestial (night) | Old tip (Ember) |
|---|---|---|
| Last message edited shorter | released, base padding | stuck (245.47) |
| Last message hard-deleted | released | stuck |
| Last message soft-deleted (tombstone) | released | stuck |
| Hold made with a short viewport (keyboard open), then +300 px | released | stuck |
| Hold made in landscape 844x390, then back to portrait | released | stuck (210.88) |
| Composer grows 5 lines, then clears | hold kept, reader 9 px up; wheel releases | same |
| Keyboard-like -300 px, then +300 px | hold kept, reader back at 9 px; wheel releases | same |
| Rotate 844x390 and back | hold kept; wheel releases. Reflow jump 59-206 px, the same 59.17 px on the control | same |

In each released case, the release added a single slide of up to the held amount (124-144 px at 390) on top of any
browser clamp. That is the B2 design.

Picture: `/home/user/sanctum/.review/ns3/release-and-stuck-390.png` (Ember 390, DSF 2):
- (a) tip, held blank 167 px, reader 9 px up.
- (b) tip, the frame after a 3 px nudge down: released, blank 33 px.
- (c) old tip, held, then 60 px taller, then wheel down: stuck, blank 176 px under the last message.
- (d) tip, same steps as (c): released, blank 33 px.
- Brackets mark the measured blank.

## Non-blocking findings

- **N12. Thread switch shows a jump in the old thread.** When a hold exists and the reader switches threads, the hold is
  cleared as soon as `activeThreadId` changes. The old thread's messages are still on screen until the new ones load,
  and they drop by held minus 9 px.
  - Measured at 1440 with the messages fetch delayed 800 ms: 64 px (reader 9 up), 53 (20 up) and 13 (60 up).
  - The control moved 0. It lasts for the fetch (52 frames here; a few ms locally).
  - Evidence: p4/slow-t.jsonl, p4/slow-c.jsonl.
- **N13. Test survivors** (see the mutant table): R02, R06, R07, R12, R15 and R17.
- Carried over: N8 (style-only notice growth without ResizeObserver) and the 1-8 px band pin (pass 2).

## What held

- **B1 for readers who scroll or stay put.** With the long notice and the notice going on its real timer, no reader
  9+ px up moved by more than 1 px. Runs:
  - 32 at 390 for Ember and Library, at DSF 1, 1.25, 1.5, 1.75, 2 and 3, with d 9, 9.25, 9.5, 9.75, 10, 12, 20 and 33
    (fractional scrollTop).
  - 19 for Ember at 320 and 1440, at DSF 1, 1.25, 1.5 and 2.
  - No hold was released on its own at any scale factor (p1/dsf-*.jsonl).
- **Notice changes while held.** A notice came, grew in place, shrank, was replaced and went while held (reader 9 and
  30 px up, Ember and Library, 390 and 320): 0 px movement at every step (p1/notice-t.jsonl).
- **Slow drag and momentum** (1 px wheel and scrollTop steps down then up, a decaying wheel burst, oscillating
  +2/-1 steps, scrolling up through the band with the notice showing; Ember and Library 390):
  - exactly 1 release per run, with no loop or second jump;
  - the slide at release was 123-130 px;
  - after that, the padding stayed at base (p1/jitter-t.jsonl).
- **Readers MessageList does not follow** (120+ px up; 320 standard and Extra readable, 390 Extra), with a hold: a new
  message, a 20-word stream and the stream end moved them 0 px. Readers 60 px up are followed by MessageList, as on the
  control (p1/stream-*.jsonl).
- **A thread too short to scroll without the notice** (Ember and Library, 390 and 1440):
  - The hold is made with 0 px movement.
  - Scrolling to the top releases with 0 px movement.
  - Scrolling to the bottom releases.
  - A reader at the top when the notice goes has nothing held (p4/short-t.jsonl).
- **Thread change** (Ember and Library, 1440 and 390):
  - A hold is cleared in the new thread (padding at base).
  - A showing notice keeps its padding in the new thread and is removed when it goes.
  - Switching while a notice was on its timer and coming back left nothing stuck. The notice going there made a new
    hold with 0 px movement.
  - Back and forth twice: padding at base each time.
  - At 390, coming back lands 16-35 px up on both the tip and the control (MessageList behaviour, not this change).
  - Evidence: p4/thread-*.jsonl.
- **No-notice identity vs f233dcf.**
  - Layout snapshots: 7 skins x 1440, 390 and 320 x 4 states (bottom/up x empty/5-line composer) = 84 states, plus page
    errors. **0 differences** (p2/ident.json).
  - Pinning with a new message, a stream and the stream end, readers 0, 5, 10, 20, 30, 40, 60, 119 and 121 px up
    (Ember, Library and Celestial at 390 and 1440, 54 pairs). After the new message and at stream end, the tip and the
    control are the same in every pair: 0-119 follow, 121 stays. Padding is always base and the variable is unset.
  - The only differences were 7 mid-stream samples in Celestial, in both directions. In a rerun the same check differed
    in 1 other cell. I read this as timing noise.
  - Evidence: p2/follow.jsonl, p2/follow-night-rerun.jsonl. (p2/follow-invalid-no-thread-id.jsonl was a broken first run;
    ignore it.)
- **The list-content ResizeObserver writes nothing without a notice.** It fires 4-10 times during a 60-token stream,
  1-2 times per new message, and 2 times per resize. Across 12 runs it made 0 `--notice-reserve` sets or removes and
  0 scrollTop writes on the list, the same as the control (p3/nowrite-*.jsonl).
- **Leaks over 200 Chat-Home-Chat cycles plus 40 thread switches** (tip, Ember 1440):
  - 1 live capture scroll listener on `.main-area`;
  - 1 live ResizeObserver, out of 201 made;
  - 0 window errors and 0 ResizeObserver loop errors;
  - afterwards the padding was at base and the variable unset.
  - The control rerun failed on the server's 429 rate limit (harness error, not the app).
  - No "ResizeObserver loop" message appeared in any of the 734 runs.
- **Cost.**
  - 300 streamed tokens: frame p50 16 ms on all runs. p95 is 26-31 ms on the tip and 26-29 ms on the control, with and
    without a hold, and no long tasks.
  - Typing 200 characters: p50 95-284 ms on the tip and 106-251 ms on the control. The ranges overlap; this headless
    setup is noisy.
- **Tests.**
  - Two notice files 20 times: 20/20 passed (29 tests).
  - Frontend `--no-isolate`: 45 files, 533 tests passed.
  - Full vitest (prompts/wakes moved aside, no companion-home): 297 files, 4901 passed, 2 skipped.
  - `npm run check`: exit 0. `npm run build`: exit 0 on the tip, the control and the old tip.
- **Hygiene.**
  - All 4 commits since f233dcf (158f814, 7dc4c81, 458fa20, 7cf5422): author and committer exactly
    `Bash <339706802+weldbuilder@users.noreply.github.com>`. Subject only, empty body, no trailers.
  - The diff touches only Composer.tsx, MessageList.tsx, noticeReserve.ts and the two tests. Nothing under theme/ or
    public/skins.
  - No raw colours, and no personal names or emails in the diff.

## Mutants (17, each run against the two files, the full frontend suite and tsc; mutants.json)

Killed (11):
- R01 direction check restored for every trigger
- R03 list content not observed
- R04 list not observed
- R05 cannot-scroll release removed
- R08 thread clear made a no-op
- R09 second padding-bottom in the desktop rule
- R10 second padding-bottom in the phone rule
- R11 observers no longer release
- R13 release slack 0
- R14 release slack 120
- R16 held taken as 0

| Survivor | Realistic? |
|---|---|
| R02 direction check restored for scroll events only (observer path unchanged) | Realistic. Behaviour stays close in a browser, since the observer catches clamps. No test covers scroll-event direction. |
| R06 at-top condition of the cannot-scroll release removed | **Realistic and harmful.** I built and served it. In a short thread at 390 the reader was moved 74 px when the notice went (5 px at 1440); the tip moved 0 (p4/short-mutR06.jsonl). |
| R07 the Composer's thread-change effect deleted | Realistic. The thread-clear wiring is untested; only the library function is. |
| R12 release without re-pin | Close to equivalent: the browser clamps to the bottom anyway. |
| R15 thread clear also re-pins | Realistic. It would move the reader in the new thread; untested. |
| R17 thread effect runs once (deps `[]`) | Realistic. The same gap as R07. |

Test note: the case "lets go on a scroll that ends at the bottom ... here by scrolling UP" actually scrolls down (from
109 px up to 3 px up). No test scrolls up into the band.

## What I did not verify

- A real phone keyboard or URL bar, and a real window drag. The growth was simulated with `setViewportSize`.
- The suggested B3 fix: inferred, not built.
- The control's leak counts this pass (rate-limited); pass 2's control figures stand.
- Extra readable at 1440. SSH signatures. Fonts are fallback fonts.
- Server notes: the server added its own system notes to the thread twice ("context fold failed" at 14:55, "rolling
  context check" at 15:22, identical on all three servers). In runs after 15:22 that note was the last message, which
  changes `blank` values but not padding, distance from the bottom or movement. I deleted the notes before the final
  pictures.

## Method, network, cleanup

- Everything ran inside an `unshare -Urn` namespace with only `lo` up, behind a guard script:
  - servers (`env -i`, a local 503 stub for every model and speech URL);
  - browsers, builds, vitest and the mutants.
- `npm ci` ran outside the namespace, before any server started.
- Netcheck at the start and the end (logs/netcheck-start.txt, logs/netcheck-end.txt): no routes, only `lo`, and 1.1.1.1
  and api.anthropic.com unreachable ("Network is unreachable").
- Stub: 343 requests, 323 POST /v1/messages (server background runs) and 20 HEAD /. No real model or speech call was
  possible.
- Cleanup:
  - Stopped the servers (3941 tip, 3942 control, 3943 old tip, 3944 R06 mutant), the stub and the namespace holder.
    Only PIDs I started were killed.
  - Removed worktrees ns3-t, ns3-c, ns3-o and ns3-mut with `git worktree remove`. No prune.
  - Deleted the server homes.
  - Did not touch other worktrees (notice-spacing, notice-spacing-7cf and others) or the main checkout.
  - Nothing was committed or pushed.

Evidence: /home/user/sanctum/.review/ns3/
- bin/: the scripts.
- p1/: B2, arrive, B3, DSF, jitter, stream and notice runs.
- p2/: identity and follow.
- p3/: no-writes, leaks and cost.
- p4/: thread, slow switch and short thread.
- logs/, mutants.json and shots/.
- release-and-stuck-390.png and b3-taller-drop-390.png.
