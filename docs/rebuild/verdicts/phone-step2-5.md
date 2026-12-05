SHIP: no live microphone without a control and no audio after leaving, in 129 trigger x moment runs on the tip (95 of them leave triggers), 17 rapid-input runs and the switch tests on the real server; the delta keeps every pass-3 and pass-4 behaviour, closes B1 and both N10 holes, and its tap latency equals 5d609c0.

# Verification of bash/phone-step2, round 5 (tip 41209f2), pass 5

Scope: the three commits b3dee5e..41209f2 (45c070f redesign, 54bf868 tests and carried header, 41209f2 docs).
Controls: 5d609c0 (pass 3, SHIP) and b3dee5e (pass 4, DO NOT SHIP).
Evidence: /home/user/sanctum/.review/ps5/ (probe/, logs/, shots/, px/, pxrooms/, mutants5.py, the run scripts, stubs.mjs, lagproxy3.mjs, guard.sh, ns).

## Blockers

None.

## What I ran

- Four servers, built from my worktrees: tip (ps5-t), 5d609c0 (ps5-c), b3dee5e (ps5-p), and a second tip (ps5-s) for the switch tests, whose voice switch I flipped through Settings' own route (`PUT /api/preferences`).
- Each server sat behind the delaying proxy (lagproxy3).
- Real Chromium with a fake microphone. The probes count `getUserMedia` calls and streams in the page, track `readyState` from the page, and WebSocket frames at the network level (CDP `Network.webSocketFrameSent`), so the counts survive an unload.
- New probes:
  - probe/mx.mjs: the trigger x moment matrix.
  - probe/rp.mjs: rapid input.
  - probe/sw.mjs: the switch.
  - probe/ra.mjs: read aloud and voice note.
- Copied from pass 4: n1, n10, n2lat, stuck, leave, pxphone (plus a voice-off state), pxrooms and pxcmp.
- The builder's note about n2edge's `double` row is correct: n2edge clicks a selector that already reads "Stop recording" by the second click. rp.mjs clicks whatever the mic button is at that moment, so its double, triple and 20-tap rows are valid.

## 1. Trigger x moment matrix (tip)

Each cell is one fresh page. The trigger fires at the moment named, then the probe watches for 30 s, samples every 250 ms, and returns to Messages and taps again.

Cell legend:
- `g` = `getUserMedia` calls.
- `L` = live tracks 30 s after the trigger.
- `a` = audio frames sent after the trigger.
- `s/c/t` = voice_start / voice_cancel / voice_stop frames.
- `ret✓` = back in Messages the mic was idle, the next tap recorded (a new stream, "Stop recording" shown) and Cancel ended its track.

Logs: logs/mx-tip-r0.jsonl, mx-tip-r0-nav2.jsonl, mx-tip-r400/3000/6000.jsonl, mx-tip-sigstop.jsonl, mx-tip-proxykill.jsonl.

| moment | back | hide | pagehide | lock | nav (Settings and back) | unload | socket close (client) | SIGSTOP 10 s |
|---|---|---|---|---|---|---|---|---|
| before gUM resolves, gUM +0.5 s | g1 L0 a0 0/0/0 ret✓ | g1 L0 a0 0/0/0 ret✓ | g1 L0 a0 0/0/0 ret✓ | g1 L0 a0 0/0/0 ret✓ | g1 L0 a0 0/0/0 ret✓ | L0 a0 ret✓ | g1 L0 a0, "connection dropped" sentence, ret✓ | recording, Stop shown |
| gUM +2 s | same, ret✓ | same | same | same | same | same | **records on the reconnected socket, Stop shown** (P1) | recording, Stop shown |
| gUM +10 s | same, ret✓ | same | same | same | same | same | **records on the reconnected socket, Stop shown** (P1) | recording, Stop shown |
| between gUM and MediaRecorder start (fired synchronously inside gUM's resolve) | g1 L0 a0 0/0/0 ret✓ | same | same | same | same | same | sentence, L0 | recording, Stop shown |
| during the switch question, RTT 0 | g1 L0 a0 0/0/0 ret✓ | same | same | same | same | same | sentence, L0 | recording, Stop shown |
| during the question, RTT 0.4 s | g1 L0 a0 1/1/0 ret✓ | same | same | same | same | L0 | sentence, L0 | n/r |
| during the question, RTT 3 s | g1 L0 a0 1/1/0 ret✓ | g1 L0 a0 1/1/0 (ret✗, P2) | ret✓ | ret✓ | ret✓ | L0 | sentence, L0 | n/r |
| during the question, RTT 6 s | g1 L0 a0 1/1/0 ret✓ | g1 L0 a0 1/1/0 (ret✗, P2) | ret✓ | ret✓ | ret✓ | L0 (ret✗, P2) | sentence, L0 | n/r |
| the question black-holed | g1 L0 a0 1/1/0 ret✓ | same | same | same | n/r | L0 | sentence, L0 | n/r |
| 100 ms into the recording | g1 L0 a0 1/1/0 ret✓ | same | same | same | same | L0 | sentence, L0 | recording, Stop shown |
| 1.9 s into the recording | g1 L0 a0 1/1/0 ret✓ | same | same | same | same | L0 | sentence, L0 | recording, Stop shown |
| 2.1 s into the recording | g1 L0 a0 1/1/0 ret✓ | same | same | same | same | L0 | sentence, L0 | recording, Stop shown |
| during stop | g1 L0 a0 1/1/0 ret✓ | same | same | same | same | L0 | words-lost sentence, L0 (P3) | ended normally, L0 |
| during "Turning your words into text" | g1 L0 a0 1/1/1 ret✓ | same | same | same | same | L0 | words-lost sentence, L0 | ended normally, L0 |

Proxy kill (the line cut at the server side, logs/mx-tip-proxykill.jsonl) gives the same row as the client socket close: 10/10.

- **0 audio frames after any trigger** in the leave triggers (back, hide, pagehide, lock, nav, unload): 0 of 95 runs.
- **0 live tracks after 30 s** in every leave cell.
- The control (5d609c0, 36 cells, logs/mx-ctl-r0.jsonl and mx-ctl-r400/3000/6000.jsonl) gives the same results cell for cell.
- No unhandled rejections and no page errors anywhere.

Notes:
- **P1. Socket closed while `getUserMedia` is still pending (≥2 s).** The phone reconnects before the microphone arrives. The recording then starts on the new socket: a fresh voice_start, audio flows, and "Stop recording" is on screen with the page visible.
  - It is not a hidden microphone, and 5d609c0 does exactly the same (logs/mx-ctl-r0.jsonl).
  - The cause is pre-existing: `connectionLostWhileRecording` returns early while only a start is pending.
  - I report it, but it is not a regression.
- **P2.** The ret✗ cells after hide at RTT 3 and 6 s are probe timing. The socket is still reconnecting when the probe taps, so the mic is "Voice typing (offline)" (logs: retMic). 5d609c0 shows the same at the same RTTs (logs/mx-ctl-r3000.jsonl, mx-ctl-r6000.jsonl). Unload at 6 s is a page reload over a 6 s link that had not finished loading.
- **P3.** At "during stop" with the socket closed, one sample shows the track still live for at most 250 ms while "Turning your words into text" is up. That is the normal stop path: the track is released once the last chunk is handed over. It is not a hidden mic.
- **SIGSTOP of my own renderers for 10 s** (the PIDs chosen as descendants of the probe process only): nothing fires while the tab is frozen. After resume the recording simply goes on, visible, with its Stop control. Nothing hidden.
- **Sign-out** has no control on the phone: `logout()` is exported but nothing calls it, and Messages does not unmount on `auth.authenticated`. It cannot race a tap in the app. The stale-answer guard that protects it is unit-tested and the mutant is killed (section 7).

## 2. Rapid input (logs/rp-tip.jsonl)

| case | gUM delay | gUM calls | streams left live | recordings started | end state | next tap |
|---|---|---|---|---|---|---|
| double tap 150 ms | 0 | 1 | 0 | 1 (tap 2 stopped it, transcribed) | idle | records |
| double tap 150 ms | 2 s | 1 | 0 | 0 (tap 2 cancelled the start) | idle | records |
| triple tap 100 ms | 0 | 1 | 0 | 1 | idle | records |
| triple tap 100 ms | 2 s | 2 | 1 (the one recording, Stop shown) | 1 | recording | records |
| 20 taps in 1 s | 0 | 1 | 0 | 1 (stopped; the button is disabled while processing) | idle | records |
| 20 taps in 1 s | 2 s | 10 | 0 (all 10 handed back) | 0 | idle | records |
| hold 800 ms and release | 0 / 2 s | 1 | 1 (Stop shown) | 1 | recording | records |
| tap while an earlier start is still being cancelled | 2 s | 2 | 1 (Stop shown; the first stream ended) | 1 | recording | records |
| second tap 0.9 / 1.0 / 1.1 s, "off" answer arriving at 1.0 s | 0 | 1 | 0 | 1 | at 0.9 s: stopped and transcribed (F1); 1.0 and 1.1 s: ended with the sentence | sentence (off) |
| same | 2 s | 1 | 0 | 0 | off, no recording | sentence (off) |
| taps right after the switched-off sentence | 0 | 1 | 0 | 1 (the first tap) | sentence, nothing recorded | sentence |

- Never two recordings.
- Never two streams left open.
- Never a stuck control. After every run Cancel left 0 live tracks.

## 3. The switch, on the real server (logs/sw-tip.jsonl)

Server ps5-s. The switch was flipped through `PUT /api/preferences`: true, then false, which writes `voice.enabled: false`; setup-status then says `switch: off`.

Messages was already open and knew "ready". The tap's own setup-status answer was held in the browser for the time shown (the real server was asked at request time). The socket was fast.

| off answer arrives | first tap after the flip | voice_start | audio frames to the server | voice_cancel | speech stub calls | on screen |
|---|---|---|---|---|---|---|
| ~0 s | the start is cancelled before the mic arrives; the mic is handed back | 0 | 0 | 0 | 0 | the off sentence, mic marked (switched off) |
| 0.5 s | records, cancelled at 540 ms | 1 | 0 | 1 | 0 | the sentence, tracks ended |
| 1.9 s | records, cancelled at 1,938 ms | 1 | **1** | 1 | **0** | the sentence (shots/switched-off-sentence-390.png) |
| 2.1 s | records and is not ended; the probe stopped it at 6 s | 1 | 6 | 0 | **1, transcribed** | the words in the box; mic marked off afterwards |
| 10 s | same; the probe stopped it at 13 s | 1 | 13 | 0 | **1, transcribed** | the words in the box |

- **Audio in the up-to-2 s window:** at most one 1 s chunk reaches the server before the voice_cancel. The server throws the recording away, and nothing reached the speech provider in any cancelled case (stub groq calls 0). Exactly as claimed.
- **The tap after:** the mic is marked off. It shows the sentence, calls `getUserMedia` 0 times and sends 0 frames (shots/off-state-mic-with-sentence-390.png, off-state-mic-390.png).
- **Flip back on, in the same open Messages:** the first tap still shows the off sentence and records nothing (0 gUM). The second tap records. See F2.
- **The question black-holed:** the tap recorded at 35 ms. The request was aborted at 5,029 ms (`net::ERR_ABORTED`). No unhandled rejection. The recording went on.
  - 50 taps 120 ms apart: 25 starts, so 25 questions. At most 9 were in flight at once, 8 just after the burst, and **0 six seconds later**. 0 live tracks.
- **Server SIGSTOP at the tap:** recording at 36 ms. The question was aborted at 5,028 ms. The line watch let go at **21.09 s** with "The connection dropped…". 0 live tracks.
- **Stale answers out of order:** the old answer was held 3 s and the newer one answered at once.

  | old answer | newer answer | mic afterwards |
  |---|---|---|
  | "on" | "off" | marked off |
  | "off" | "on" | ready |

  The newer answer won both ways.

## 4. Latency (logs/lat-tip.jsonl, lat-ctl5d6.jsonl, lat-ctlb3d.jsonl)

Real Chromium, through the delaying proxy. Median (range) in ms from the click, 3 runs each.

| RTT | tip gUM | tip MediaRecorder start | tip Stop shown | 5d609c0 gUM | 5d609c0 MR start | 5d609c0 Stop shown | b3dee5e gUM | b3dee5e Stop shown |
|---|---|---|---|---|---|---|---|---|
| 0 | 1 (1-1) | 16 (15-43) | 17 (12-34) | 0 | 15 (15-37) | 29 (12-46) | 12 | 50 |
| 0.4 s | 1 | 14 (13-15) | 16 (11-35) | 0 | 15 (13-15) | 28 (13-46) | 406 | 435 |
| 1 s | 1 (0-1) | 15 (15-16) | 18 (13-19) | 0 | 16 (15-16) | 31 (14-47) | 1,009 (1,008-1,417) | 1,036 |
| 3 s | 1 | 16 (13-17) | 21 (13-34) | 0 | 16 (15-16) | 14 (12-32) | 3,008 | 3,038 |
| 6 s | 1 (0-1) | 16 (16-16) | 21 (13-39) | 0 | 17 (15-17) | 17 (13-34) | 6,009 | 6,040 |

- The tip equals 5d609c0 within noise.
- `getUserMedia` is called inside the click: 1 ms against 0 ms, the background `fetch` being started first. `navigator.userActivation.isActive` was true at gUM in all 45 runs.
- First audio frame: about 1,027 ms on the tip and on 5d609c0 (the 1 s timeslice).

## 5. Regressions of what passes 3 and 4 approved (tip)

| scenario | result | log |
|---|---|---|
| Liveness: 3-minute dictation at 3 s RTT | ran 180 s, never let go; words landed once 3.4 s after stop | logs/reg-liveness.log |
| Liveness: 3-minute dictation at 6 s RTT | ran 180 s; words landed once 6.5 s after stop | same |
| Dead line (server frozen) | let go at 21.09 s with the sentence | logs/sw-tip.jsonl |
| Drop at stop / +300 ms / 500, 50, 10, 0 ms before the answer | the words-lost sentence, box empty, next tap records (6/6) | logs/reg-n1.log |
| Drop +10 / +50 ms after the answer; healthy | the words once, no sentence (3/3) | same |
| Drop during processing (stuck.mjs) | sentence at 17 ms; the next tap records | logs/reg-stuck.log |
| 60 s provider at 3 s RTT | words at 63.1 s, no false sentence | logs/reg-prov60.log |
| 60 s provider at 6 s RTT | words at 66.0 s, no false sentence | same |
| Six server-ended reasons, and all 13 reasons x open/other/none id x recording/after-stop (78 frames) | see below | logs/reg-n10.log |
| Read aloud | one `POST /api/tts`; the fenced code block and the link address were not sent (inline code is read as words, by design); the "Reading aloud" bar shows | logs/ra-tip.log, shots/read-aloud-390.png |
| Voice note | plays (t = 1.12 s of 2 s, no error) | logs/ra-tip.log, shots/voice-note-390.png |
| Leave during processing | 1 voice_cancel; the provider request was closed early (closedEarly true); no sentence while away or on return; tracks ended | logs/reg-leave.log |

N10 detail (78 frames):
- Error frames naming the open recording: all handled.
- **Error frames with no id: now handled** (13/13). The recording ends, the tracks end, the right sentence shows and the next tap records. These were the pass-4 hole.
- Frames for another id: ignored (13/13).
- After stop: 26/26 as before.
- `processing` or `complete` during recording, with the open id or no id: **ignored**. "Stop recording" stays on screen and the recording goes on, which is the claimed fix of the pass-4 hole, where the control hid over a live mic.
  - The old n10 probe marks these 4 rows "not ok" because it was written for the old expectation. With the claim's semantics they are correct: the control is visible over the live mic.

## 6. Layout

**Phone Messages, tip against 5d609c0** (logs/px-phone-tip-vs-ctl.log; px/):
- Covered: 7 phone themes (smoke dark and light, garnet light, nord dark, ember dark, everforest light, rosepine dark), at 390 and 320, in the states rest (40-message thread), scrolled, recording, words-lost, voice-off rest and voice-off sentence.
- 84 pairs: 70 identical.
- The 14 that differ are all the words-lost state. That is by design: 5d609c0 has no words-lost exit and stays on the spinner.
- The voice-off sentence is pixel-identical between tip and 5d609c0 in all 14 pairs.

**Rooms, 7 skins x chat, home and settings x 1440 and 390, tip against 5d609c0** (logs/px-rooms-tip-vs-ctl.log, px-rooms-tip-vs-tip2.log, px-rooms-tip2-vs-ctl2.log):
- No frontend, shared, public, theme or CSS file differs between 5d609c0 and the tip. Only phone, backend, UPGRADE.md and CONFIGURATION.md changed.
- 18 of 42 pairs differ.
  - Settings at 1440: the worktree path in the identity-ledger warning (`ps5-t` against `ps5-c`), which wraps differently. This is the known exception (shots/crop-ember-settings-tip.png and -ctl.png).
  - The rest are 1-191 px of antialiasing noise on chat and settings. The same noise appears tip against tip (9 of 42 pairs, up to 166 px).
- No approved skin moved.

## 7. Tests

- **`npm run check` and `npm run build`** on 45c070f, 54bf868 and 41209f2: all pass (logs/checks.txt, check-*.log, build-*.log).
- **Full `npx vitest run` on the tip:** 407 files, 5,766 passed, 2 skipped, rc 0 (logs/vitest-full-tip.log). There is no prompts/wakes and no ~/Documents/companion-home.
- **The six changed test files, 20 times under 3 CPU burners:** 20/20 green, 179 tests each (logs/tests.txt, t20-*.log).
- **`vitest --no-isolate packages/phone`, 10 times:** 7/10 green under the burners.
  - 3 runs failed the same 3 tests in `aerie/voice-recorder.test.ts`. This is pass 4's pre-existing flake (logs/noiso-3, -5, -7).
  - To check whether the delta made it worse, I alternated 10 more runs each on b3dee5e and the tip, under the same load (logs/noisocmp.txt).

    | Build | Failed runs |
    |---|---|
    | b3dee5e | 1/10 |
    | tip | 1/10 |

  - Same tests, same rate class: not caused by this delta.

**Mutants: 30 of my own on 45c070f's lines; 21 killed, 9 survived** (logs/mutants5.log, mutants5.py).

Killed:
- token check removed; visibility check removed;
- 2 s compare inverted, removed, set to 20 s, and measured from mount;
- refresh awaited by the tap;
- late gUM release removed; second-tap cancel removed;
- stale-answer guard removed; 5 s limit removed; limit set to 50 s; a failure resets to unknown;
- the off answer no longer cancels; ready no longer clears the line;
- known off records; known no-key records;
- visible no longer refreshes; the tap no longer refreshes;
- the socket's processing/complete guard removed; isRecordingInProgress ignoring id-less frames.

Survived:
- `!activeRef.current` removed, `!mountedRef.current` removed, and the token bump removed on hide, on leaving, or on unmount (5 mutants). Each is a second belt for the other: the token is spent on the same events that the direct checks test. No single one is pinned, and both halves would need to go to fail. I count these as near-equivalent. The browser matrix confirms the combined behaviour.
- `token-not-per-tap` (the tap reuses the current token). An answer to an older tap could then end a newer tap's recording within 2 s. The answer still says "off", so the outcome is the truth, but it is not pinned.
- `timeout-no-abort` and `no-abort-signal`. Without the abort, a timed-out question stays open in the browser. The tests check only that the promise settles. The real browser shows the abort working (`net::ERR_ABORTED` at 5,028 ms, 0 in flight after 50 taps).
- `inprogress-starting-id-dropped`: not pinned.

## 8. Hygiene

- **Commits:** all three have author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, and a subject only (no body, no trailers).
- **Diff content:**
  - No email addresses added.
  - The capitalised words are prose, Aerie, Sanctum and the licence line only. No personal names. The demo content in the probes is Echo and Sam.
  - No theme, skin, CSS-token or frontend file.
- **MessageListFrame.tsx:**
  - It now carries Aerie's exact first line and "Modified for Sanctum, 2026: extracted from App.tsx."
  - The carried.json hash `9ba2e2aa…` is the sha256 of Aerie's `packages/phone/src/App.tsx` at d33f56d (checked against /home/user/match-stik/aerie, read-only). The note explains that.
  - The element is Aerie App.tsx:2414's `<main>`, with `py-6` split into `pt-6 pb-6` and the reserve padding added. Honest; this resolves pass 4's F8.
- **POST /api/tts:** no consent check, and its route is untouched. The server is not gated on `voice.enabled`: dictations were transcribed with the switch off (section 3, the 2.1 and 10 s rows).
- **UPGRADE.md:** every sentence of the new paragraph matched what I measured. The two omissions are F1 and F2.
- **docs/CONFIGURATION.md:** not changed by these commits. Its `voice_typing` paragraph (line 784) is still true.

## Findings (non-blocking)

**F1. A voice-off recording can still reach the speech provider.** This happens whenever the person stops before the "off" answer arrives, or when the answer takes more than 2 s.
- Stop at 1.3 s with the answer held 1.5 or 3 s: voice_stop was sent, 1 provider call, and the words went into the box (logs/sw-tip.jsonl, `off-stop-before-answer`).
- The same happens with a tap at 0.9 s against an answer at 1.0 s (logs/rp-tip.jsonl).
- This follows from the design (start at once, server not gated) and from the claim. UPGRADE.md does not say it, though. A reader would expect "switched off" to mean nothing is transcribed after the next answer.

**F2. Switching voice on needs two taps in an already-open Messages.**
- The first tap uses the known "off": it shows the sentence and records nothing, and only its background answer clears the mark. The second tap records.
- On 5d609c0 a marked mic asked first and then recorded, so one tap was enough.
- UPGRADE.md describes the new behaviour truthfully ("records nothing, and its line goes by itself when a later answer says it is ready"). This is a small UX regression against the SHIP control, not a safety issue.
- Leaving and re-entering Messages, or the page becoming visible again, refreshes the state without a tap.

**F3. Mutant survivors** (section 7): the abort of the timed-out question and the per-tap token are not pinned by unit tests.

## Pre-existing (report only)

- **P1:** a socket drop while `getUserMedia` is pending is not seen as a drop. The recording starts on the reconnected socket, with its control visible. 5d609c0 does the same.
- The read-aloud cleaner reads inline code as words. This is by design in speech-text.ts; only code blocks and link addresses are dropped.
- The pass-4 `--no-isolate` flake in `aerie/voice-recorder.test.ts` (3 tests, about 1 run in 10 under load, the same on b3dee5e): see section 7.

## Not verified

- A real phone, iOS Safari, real mobile networks, and real permission prompts. The fake UI auto-grants; the gUM delays were simulated by an init-script wrapper.
- Sign-out racing a refresh in a browser: the phone has no sign-out control. Unit test only.
- A true OS-level lock or app switch. I simulated them with the phone's own Lock control, `visibilitychange` and `pagehide`.
- The tip's `n2edge` rows were not re-run as such. rp.mjs and mx.mjs cover them with corrected selectors.
- The speech-stub count in the liveness runs is not attributable per run, because the pixel run ran beside it. The words landed exactly once each time.

## Zero real calls

- Everything ran inside a loopback-only user+net+mount namespace (`unshare -Urnm`, pid in ps5/ns.pid): stubs, four servers, four proxies, Chromium, builds, vitest and mutants.
  - It had lo only and no routes, and /etc/hosts sent the provider hosts to 127.0.0.1 with a throwaway CA.
  - Each launch went through `ps5/guard.sh`.
  - Servers got `env -i`, `ANTHROPIC_BASE_URL=http://127.0.0.1:36503` and stub keys.
- Netcheck at start and end: only lo, no route, 1.1.1.1 refused, example.com unresolvable (logs/netcheck-start.txt, netcheck-end.txt).
- `npm ci` ran outside the namespace, for the registry only, before any server started.

Stub counts (cumulative, never reset; logs/stub-counts.txt):

| Stub | Calls |
|---|---|
| api.anthropic.com (answered 503 locally) | 497 |
| model URL stub (36503) | 336 |
| api.groq.com (speech) | 131 |
| api.elevenlabs.io (read aloud) | 1 |

## Cleanup

- Stopped by PID, after checking that each command line was under ps5/:
  - the four servers (t, c, p, s);
  - the four lagproxy3 instances;
  - the stubs;
  - the namespace holder.
- The burners were killed by their scripts. My SIGSTOP touched only renderer processes descended from my own probe, and each was resumed with SIGCONT. No stopped processes remain.
- Removed my worktrees ps5-t, ps5-c, ps5-p, ps5-b and ps5-s with `git worktree remove --force` (no prune). The other worktrees (notes, phone-step2, socket-hardening) were not touched.
- The mutant harness restored every file; `git status` in ps5-t was clean before removal.
- Removed the throwaway CA and leaf private keys.
- The main checkout is untouched and clean. Nothing was committed or pushed.
