DO NOT SHIP: N2's pre-tap question turns a tap followed by leaving (Back, Lock, hiding the page, pagehide) into a live microphone that nobody can see.

# Verification of bash/phone-step2, round 4 (tip b3dee5e), pass 4

Scope: the nine commits 5d609c0..b3dee5e. Control: 5d609c0, which pass 3 judged SHIP.
Evidence: /home/user/sanctum/.review/ps4/ (probe/, logs/, shots/, px/, pxskin/, mutants4.py, launch.sh, ns, guard.sh, stub-counts, netcheck-*).

## BLOCKER

**B1. A tap on the mic followed by leaving Messages, locking, or hiding the page while the voice-status question is in flight starts a recording afterwards, behind the user's back.** This is new in 49701fa: on the control it cannot happen.

Mechanism:
- `DictationMic.tsx` `tap()` now does `await refreshVoiceAvailability()` (a `GET /api/setup-status`) on every tap, and only then calls `startVoiceRecording()`.
- Leaving (`active` goes false), `visibilitychange` hidden and `pagehide` all call `cancelVoiceRecording()`. During the await there is nothing to cancel, so the call does nothing. Its `captureGeneration += 1` is also useless, because `startVoiceRecording` takes a fresh generation after the await.
- When the answer arrives, `startVoiceRecording()` runs anyway. Nothing re-checks `active` or visibility, and the `[active]` effect does not run again.
- On the control, an unmarked mic calls `getUserMedia` synchronously in the click, so the same triggers hit `captureGeneration` and cancel it.

Repro: `probe/n2edge.mjs` (real Chromium, fake mic, built server, the delaying proxy `lagproxy3.mjs`). Tap the mic, and 200 ms later fire the trigger.

| Round trip | Trigger | Tip result | Control result |
|---|---|---|---|
| 3 s | Back | mic **live** 60 s later, 55 audio frames sent, no cancel, Messages not on screen | cancelled: 0 audio, tracks ended, 1 voice_cancel |
| 3 s | page hidden | **live** 60 s later, 55 audio frames, the page still hidden | cancelled |
| 3 s | pagehide | **live**, audio flowing | cancelled |
| 3 s | Back, then Lock | **live**, audio flowing, lock screen up | cancelled |
| 0.4 s | Back / hidden / pagehide / Lock | all four **live**, 14 audio frames in 15 s | all four cancelled (logs/n2edge-ctl-400.log) |
| 0 s | Back / hidden | cancelled (the window is about 10 ms) | cancelled |

Logs: logs/n2edge-tip-3000.log, n2edge-tip-3000-long.log, n2edge-tip-400.log, n2edge-tip-0.log, n2edge-ctl-3000.log, n2edge-ctl-400.log.

What happens afterwards:
- The audio streams to the server as an open dictation. It is stopped only by the server's idle or 30-minute limit, or by the person coming back and seeing a recording they did not start.
- Nothing reaches the speech provider unless a stop is sent.

The window is the round trip of one request. On a poor or relayed mobile link (0.4-3 s) a person can easily tap the mic and then press Back or lock the phone inside it. The brief calls a hidden live mic a blocker.

The unit tests do not cover this. DictationMic.test.tsx mocks `refreshVoiceAvailability` to resolve at once.

Suggested fix, for the builder to choose:
- Take a token before the await. Have `cancelVoiceRecording`, `!active`, hidden and pagehide invalidate it. Start only if the token is still current and Messages is active and visible.
- Better, bound the question with a short timeout, or start from the cached availability and ask in parallel.

## N2 measurements (required table)

Tap-to-recording-start latency. Real Chromium, fake mic, built servers, the delaying proxy. Three runs per cell: median (range), in ms from the click.
- "gUM" is when `getUserMedia` is called.
- "UI" is when the Stop control appears.
- "audio 1" is when the first audio frame is sent. The recorder's 1 s timeslice adds about 1,010 ms on both builds.

| Round trip | Tip: question answered | Tip: gUM | Tip: UI shows recording | Tip: audio 1 | Control: gUM | Control: UI | Control: audio 1 | Added wait on the tip |
|---|---|---|---|---|---|---|---|---|
| 0 | 11 (10-13) | 11 | 18 (17-31) | 1,030 | 0 | 19 (14-34) | 1,029 | about 0 |
| 0.4 s | 406 | 407 | 449 (417-451) | 1,424 | 0 | 19 (12-37) | 1,027 | +0.4 s |
| 1 s | 1,009 (1,007-1,403) | 1,009 | 1,035 (1,032-1,434) | 2,033 (up to 2,421) | 0 | 20 (12-37) | 1,028 | +1.0 s (once +1.4 s) |
| 3 s | 3,008 | 3,009 | 3,037 | 4,026 | 0 | 20 (13-40) | 1,028 | +3.0 s |
| 6 s | 6,008 | 6,009 | 6,044 (6,038-6,051) | 7,026 | 0 | 24 (14-42) | 1,029 | +6.0 s |

(The 6 s row on the tip has 2 runs; the probe's 30 s budget ended the third.) Logs: logs/n2lat-tip.log, logs/n2lat-ctl.log.

- **What the person sees while waiting:** nothing changes. The mic stays "Voice typing", enabled, unmarked: no spinner, no pressed state.
- **First words:** anything said between the tap and recording start is lost: one round trip (0.4 s / 1 s / 3 s / 6 s above). On a real network the fetch may also pay TCP/TLS handshake round trips if no connection is warm. My proxy does not delay handshakes, so these numbers are a lower bound.
- On a normal link (round trip under 0.2 s) the added wait is under about 0.2 s, which is not a blocker. At 1 s round trip it is 1.0-1.4 s. That is a finding, not a blocker.

No answer at all (logs/n2edge-tip-bh.log, n2edge-tip-ss40.log, n2edge-tip-stall15.log, n2edge-ctl-bh.log):

| Case | Tip | Control |
|---|---|---|
| Black hole both ways | nothing for 32 s; then the mic is marked offline; at **88 s** "You are offline, so voice typing can't start." The mic never opened. | records at once; let go at 21 s with "The connection dropped…" |
| Server SIGSTOP (150 s watched) | **no sentence at all in 150 s**; the mic never opens; marked offline at 32 s | records; let go at 21 s with the sentence |
| Server SIGSTOP 40 s, then SIGCONT | the request answers at 40 s; by then the socket is down, so "You are offline…" | n/a |
| 15 s stall that recovers | **the recording starts 15.0 s after the tap**, with no feedback in between | records at once |

There is no timeout on the question (`apiFetch` has none).

Other N2 cases (logs/n2edge-tip-3000.log):

| Case | Result |
|---|---|
| Double tap 150 ms apart | 1 `getUserMedia`, 1 recording, no hidden second mic. Two setup-status requests. |
| Tap, then a second tap meant as "stop" during the question | That tap lands on "Voice typing" (a second start, ignored). The recording then starts and keeps going. The person who wanted to stop is recording. On the control the same tap stopped it. |
| Tap while offline (CDP offline) | The fetch fails at once, so the mic tries, as before. Same as the control. |
| A recording in progress | The stop tap does not ask (unit test; mutant n2-stop-tap-asks killed). |
| Off honoured at the next tap without leaving Messages | Unit-tested, and mutants n2-reverted and n2-off-ignored are killed. **Not re-run on the real server this pass.** |

**User gesture.** On the tip, `getUserMedia` is now called **after an awaited network request**. On the control it was called synchronously inside the click handler.
- Chromium did not mind: `navigator.userActivation.isActive` was still true at gUM even at 6 s, and permission was auto-granted in the test.
- WebKit (iOS Safari) does not require transient activation for `getUserMedia` (it does for `getDisplayMedia`, and for AudioContext start). The analyser's AudioContext was already created after an await on the control, so that part is not a regression.
- I expect no refusal on iOS. This is **not verified on a device**.

## Non-blocking findings

**F1. N2 adds one round trip, with no feedback, and no limit.** The numbers are in the tables above.

**F2. N1: the words-lost exits work.** Pass 3's stuck state is gone.
- **stuck.mjs:** on the tip, the sentence shows 26 ms after the kill and the next tap records. On the control, "Turning your words into text" stays and a tap does nothing (logs/stuck-tip.log, stuck-ctl.log).
- **The phone timer is in practice unreachable on the real server.** The server's Node `fetch` (undici, default headersTimeout 300 s) fails the provider request at 300 s ("fetch failed"), whatever `voiceTuning.transcribeMs` says. With the server limit raised to 400 s, providers answering at 310 s and at 330 s both ended at 301 s with "The recording could not be turned into text", not with words (logs/n1-long.log, run/L.log was removed with cleanup).
- So a provider answer after 300 s can never land, and the phone's 320 s timer is reached only by a server that answers pings but never answers the dictation.
- The timer itself is pinned by a fake-time unit test (mutant timeout-removed killed). The brief expected "310 s: words land". That is not how the system works today. It is not a regression of this round.

**F3. N10 is met as claimed. Two older holes remain for frames the claim does not cover.** Both are only reachable from a misbehaving server. logs/n10-tip.log: 78 injected frames, one fresh page each.
- Error frames naming the open recording, all 11 reasons plus a bogus one: tracks ended, audio stops, the sentence is right, the next tap records (11/11 + bogus).
- The same frames for another id: ignored, and the recording goes on (13/13). After a stop: the normal answer is shown as before (39/39).
- **An error frame with NO recording id** whose reason is no_audio, not_configured, no_speech, failed or bogus: the control is hidden, the **mic stays live**, audio keeps going, and the next tap does not record (5/5). This is pass 3's N10 for id-less frames. The six end reasons with no id are handled.
- A `processing` or `complete` frame naming the open recording (or with no id) during recording: the spinner or the words appear while the **mic stays live** and audio keeps going (4/4).

**F4. N1 under slow links.**

Round trip, provider answering after 60 s (logs/n1-rtt.log, n1-rtt2.log):

| Round trip | Tip | Control |
|---|---|---|
| 3 s | words at 63.0 s | n/a |
| 6 s (3 runs) | words at 66.0-66.1 s, 3/3 | words at 66.1 s |
| 7 s | words at 67.1 s | n/a |
| 8 s | words at 68.0 s | n/a |
| 10 s | words-lost sentence at 12.2 s | **stuck spinner, no words** |
| 15 s | words-lost sentence at 2.1 s | n/a |

- **No false "words were lost" at or under a 6 s round trip** (nor at 7 or 8 s).
- At 10 s the socket is closed (the 8 s heartbeat or probe, with no inbound traffic right after the stop). The server then aborts the dictation, so the words cannot arrive on either build. The tip says so; the control hangs.

Uplink cap from 2.5 s into a 60 s dictation, 5 runs each (logs/n1-uplink.log):

| Uplink | Outcome |
|---|---|
| 100 kbit/s | 4× "The connection dropped" during recording; 1× recorded to the end, then the words-lost sentence |
| 150 kbit/s | 4× words landed (10.2 s after stop); 1× the words-lost sentence at 2.9 s |
| 200 kbit/s | 5× words landed (1.1-1.2 s) |

- Never stuck, never two outcomes, and the next tap recorded in 15/15.

Drop at each moment (stub answer 3 s, logs/n1-tip.log):

| Drop moment | Outcome |
|---|---|
| At stop / +300 ms / 500 ms before the answer / 50 ms / 7 ms before the answer / +1 ms | words-lost sentence; the box empty; the next tap records |
| +11 ms / +51 ms after the answer | the words once in the box; no sentence |
| Healthy | words once |

- Never both, never twice, never stuck.

Other N1 cases:
- **The line watch gives up with the socket open** (server-to-client stalled 30 s): the sentence at 21.1 s. The late answer, released at 30 s, did not land (logs/n1-stall30.log).
- **A 10 s stall:** the words landed at 10.1 s, with no false kill (n1-stall10.log).
- **Reconnect during the wait:** the words are not recoverable. The server cancels a dictation when its socket closes, and the phone shows the sentence.
- **Leaving Messages during the wait and staying away 330 s** (past the 320 s timer): 1 voice_cancel; no sentence while away or on return; the box empty; the tracks ended; no page errors (logs/leave-330.log).

**F5. N7 (server) is correct.** Randomized stress through the real ws handler, the real VoiceService and a local provider. The audio carries a marker, so the provider knows which recording it got (logs/n7-stress.jsonl, n7-mut-*.jsonl).
- **Tip, 200 runs × 2 seeds (4242, 777), plus 120 runs with a scenario I added** (cancel the in-flight dictation while a rooms recording is queued): 0 failures.
  - The ledger `held` and `running` are exactly 0 after every run.
  - Every rooms recording is posted exactly once.
  - No called-off queued dictation reached the provider.
  - In-flight ones had their request closed.
  - Racing a cancel with completion never produced two finals or an error.
- **Control 5d609c0, same seed:** 20/20 "cancel queued, then stop the next" runs were refused 'busy'. That is the bug N7 fixes, so the harness can see it.
- The same stress kills the mutants "ledger not freed" (all scenarios) and "any waiting job dropped" (17/17 rooms recordings lost). The branch's own tests do not kill either (F7).

**F6. MessageListFrame and layout: no skin or phone theme moved.**
- **Phone:** the Sanctum skin does not affect the phone. Seven skins at 390 give byte-identical renders at rest and while recording, tip and control alike (pxskin/, 14 pairs, 0 px).
  - I therefore varied the phone's own themes: pal-smoke dark and light, pal-garnet light, pal-nord dark, pal-ember dark, pal-everforest light, pal-rosepine dark.
  - Seven themes × 390 and 320 × at rest with a 40-message thread pinned to the bottom, scrolled up, with the `::` tray open, and recording: **56 pairs, 0 px different** (logs/px-phone-tip-vs-ctl.log).
  - The 14 words-lost pairs differ by design: the control is stuck on the spinner.
- **Rooms:** 7 skins × chat, home and settings × 1440 and 390: 13 of 42 pairs differ, none from a code change (logs/px-rooms-tip-vs-ctl.log, px-rooms-tip-vs-tip2.log).
  - 7 Settings pairs: the worktree path in the identity-ledger warning (`ps4-t` against `ps4-c`; shots/crop-ember-settings-*.png).
  - The rest are 1-167 px of corner antialiasing on chat bubbles. The same kind of noise shows tip against tip (10 pairs).
  - No frontend, shared or public file changed in the nine commits.
- **The words-lost sentence:** readable at 390 and 320 in all seven phone themes. No overlap: the line's bottom is at 721 px and the composer starts at 728 px. No horizontal scroll.
  - Contrast of the ink on the panel colour: 6.64 (everforest light) to 15.35 (logs/wl-contrast.txt).
  - Contact sheets: shots/words-lost-contact-sheet-390.png and -320.png (DSF 2).
- The builder's shots 14 and 15 match the code.

**F7. Mutants: 23 of my own, 12 killed, 11 survived** (logs/mutants4.log; the baseline of the 9 target files is green, 166 tests). Survivors:
- `MessageListFrame`:
  - The padding changed to `calc(1.5rem + 0 * var(--float-reserve, 0px))` survives: the test only checks that the string contains the var.
  - `ref={scrollRef}` removed survives. That would break every scroll behaviour App drives through `scrollContainerRef`.
- N7:
  - "ledger.held not freed on a queued cancel": the branch tests survive; my stress kills it.
  - "any waiting job dropped by a dictation cancel": the branch tests survive; my stress kills it, and it would drop a queued rooms recording.
  - "pendingBytes not freed": survives both.
  - "id passed for rooms too": equivalent.
- N1:
  - "processing timer without the id check".
  - "PROCESSING_TIMEOUT_MS = 300_001": the test only asks for more than 300,000.
  - "stop frame not suppressed": near-equivalent.
- N10: "isRecordingInProgress without the status check": in-progress-after-stop is only briefly distinguishable.
- Copy: the words-lost sentence's wording is not pinned.
- Killed: timeout removed, release removed, late answer kept, the drop exit removed or narrowed, the watch while waiting removed, N2 reverted, off ignored, the stop tap asking, N10 removed, the reason forced, the queue kept.

**F8. MessageListFrame licensing nit.** `components/MessageListFrame.tsx` is listed in carried.json as `sanctumOnly` and says "Written for Sanctum". Its `<main … className="aerie-wallpaper-text flex-1 overflow-y-auto overflow-x-hidden px-4 … scrollbar-hide relative z-1">` is Aerie's App.tsx element (Aerie d33f56d App.tsx:2414), moved with Sanctum's padding change. It is one element, arguably de minimis, but "Written for Sanctum" is not quite accurate.

**F9. Docs.**
- CONFIGURATION.md's new "When a connection closes" paragraph is true: rooms not cancelled, dictation cancelled, queued gives its place up at once (F5).
- UPGRADE.md's new sentences are true as far as they go. Two omissions:
  - The phone also gives the words up when the line watch gives up.
  - "Every tap … asks first" does not say that the tap waits on that answer with no limit (F1).
- The 320 s figure is real in code, but the server always answers by about 300 s (F2).

## Tests (section 6)

- **`npm run check` and `npm run build` on each of the nine commits:** all pass (logs/checks.txt; check-*.log, build-*.log).
- **Full `npx vitest run` on the tip:** 407 files, 5,737 passed, 2 skipped, 150 s (logs/vitest-full-tip.log). prompts/wakes and my stress file were moved aside; there is no ~/Documents.
- **The 10 changed or new test files, 20 times under 3 CPU burners:** 20/20 green, 128 tests each (logs/t20.txt).
- **`vitest --no-isolate packages/phone`, 10 times:** 9/10 green. 1 run failed 3 tests in `aerie/voice-recorder.test.ts` (the frames list is empty). That is the same pre-existing flake pass 3 reported.

## Hygiene (section 7)

- **Commits:** all nine have author = committer = `Bash <339706802+weldbuilder@users.noreply.github.com>`, a subject only, and no body or trailers.
- **Diff content:**
  - No email addresses.
  - Capitalised words are Echo, Sam, Groq, Sanctum and prose only.
  - No theme, skin, CSS or frontend file changed.
- **Carried files:** the edited files (voice-recorder.ts, socket.ts, index.ts, App.tsx) keep Aerie's copyright line and their "Modified for Sanctum" line. carried.json adds the two new files as sanctumOnly (see F8).
- **POST /api/tts** has no consent check. Its routes are untouched. Dictation worked throughout with `voice.enabled` false (the server log says "[Voice] Disabled via config.voice.enabled"), so the server is not gated on the switch.

## Pre-existing (report only)

- The `--no-isolate` flake (above).
- Undici's 300 s headers timeout effectively caps the provider wait regardless of `voiceTuning.transcribeMs`.
- The reaction chip overlaps a bubble's time in builder shots 14 and 15 (pass 3 noted it as step-1 layout).

## Not verified

- A real phone, real iOS Safari or a real mobile network. In particular, `getUserMedia` after an await on iOS.
- The phone's 320 s timer firing in a real browser. The server always answers by about 300 s, and with fake time the line watch fires first. Unit test only.
- N2's "off honoured at the next tap" on the real server: unit tests only.
- Sign-out racing the pre-tap question in a browser: unit test only (c9bfac8).
- Household or tenant mode booted.
- Handshake cost of a cold setup-status request (the proxy does not delay handshakes).

## Zero real calls

- Everything (stubs, three servers, four proxies, Chromium, builds and all vitest runs) ran inside a loopback-only user+net+mount namespace (`unshare -Urnm`). It had lo only, no routes, and an /etc/hosts sending the provider hosts to 127.0.0.1, with a throwaway CA. Each launch went through `ps4/guard.sh`.
- Servers got `ANTHROPIC_BASE_URL=http://127.0.0.1:36503` and stub keys. The session's own variables were not passed (`env -i`).
- Netcheck at start and end: only lo, no route; 1.1.1.1 refused; example.com unresolvable (logs/netcheck-start.txt, netcheck-end.txt).
- `npm ci` ran outside the namespace, for the registry only.
- Stub counts (logs/stub-counts.txt):

| Stub | Calls |
|---|---|
| api.anthropic.com (the CLI's own calls) | 369, all answered 503 locally |
| api.groq.com | 117 |
| Model URL stub | 253 |
| api.elevenlabs.io | 0 |

## Cleanup

- Stopped by PID after checking each process's command line, working directory and namespace: servers t, c and L; four lagproxy3 instances; the stubs; the namespace holder. The burners were killed by the script.
- Removed my worktrees ps4-t, ps4-c and ps4-b with `git worktree remove --force` (no prune). Nobody else's worktree was touched.
- Removed the CA and leaf keys, the raw rooms pixel shots and temporary files.
- The main checkout is clean. Nothing was committed or pushed.
