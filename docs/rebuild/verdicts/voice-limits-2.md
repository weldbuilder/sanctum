# Verify bash/voice-server-limits (4abb88b), round 2

## VERDICT: DO NOT SHIP (one blocker, B2)

B1 is dead as pass 1 framed it: one socket is now bounded. But the same outcome is still reachable by one client that reconnects: closing a socket leaves its transcription in flight, and nothing bounds those. Pass 1 used a 600 s Groq delay, and under the same test 40 connect/record/close cycles took the server to 3.98 GB in 15 s with no socket left open. This is the same on main and on 2074d0a, so it is not a regression. It does mean the branch's promise ("a stuck or runaway recording cannot hold the app's memory"; "when a connection closes, whatever it held ... is freed") is still not true. The fix is narrow, see B2.

Second most important finding (N-A): on the tip, a dictation in a freshly loaded /chat page is posted twice, and the first agent turn is cancelled by `stop_generation`. The bug is older than this branch: main does the same after Home → Chat. This round makes it happen on direct load too: 8 of 8 on the tip against 0 of 8 on main and 2074d0a.

---

## BLOCKER

### B2. Memory per client is unbounded: each closed socket leaves a transcription in flight holding about 69 MB
- **Code.**
  - `voice-recording.ts:181` `dispose()` drops only the waiting recording. The running job started at `ws.ts:1008` carries on after close.
  - That job holds three copies of the audio until Groq answers: `ws.ts:1017` `Buffer.concat`, `voice.ts:113` the multipart `Buffer.concat`, and undici's copy of the body inside `fetch`.
  - `voice.ts:119` `fetch` has no timeout and no AbortSignal.
  - When the answer arrives, the continuation at `ws.ts:1091` still posts the transcript and runs an agent turn for the dead socket, as main does.
- **Measured, tip** (`vl2/recon.log`; one socket at a time doing connect, start, 63 × 380,952 B, stop, wait for `processing`, close; Groq delay 600 s):
  - 40 cycles in 15 s, 40 transcriptions in flight, no socket open.
  - RSS 199 → 3,976 MB. After a forced GC (inspector `HeapProfiler.collectGarbage`), 2,751 MB was still external.
- **Same on main** (20 cycles: 2,108 MB, 20 in flight) and **on 2074d0a** (20 cycles: 2,600 MB).
- **Also measured:** when 20 full sockets closed, 1,373 MB stayed external after GC (68.7 MB per closed socket) until Groq answered (`vl2/nsock.log`).
- **Repro:** `vl2/probes/recon.mjs <port> <tag> 40 <inspector port>` with the stub's `groqDelayMs=600000`.
- **Fix options** (any one):
  - abort the transcription when its socket closes: pass an AbortSignal from `dispose` into `transcribe`, and do not post for a dead socket;
  - or one process-wide cap on transcriptions in flight, by count or bytes, plus a fetch timeout;
  - and count the real copies, or hand `chunks` straight to the multipart body so the in-flight job holds one copy, not three.
- A per-user cap on open sockets (said to be on another branch) does not close this, because no socket stays open.

## Non-blocking findings

- **N-A. Each dictation is posted twice.** The second copy sends `stop_generation` first, which cancels the first agent turn. Not a blocker for this branch, but it should be fixed in this round.
  - **The bug is older than this branch.** `Composer.tsx:589-598` `handleTranscript` writes the transcript into the box and calls `submit()` 120 ms later. The server has already posted the same text (`ws.ts:1091`).
  - **Why main mostly escapes it.** `handleTranscript` is a `useCallback` whose only dependency is `[attachments]`, so it can keep a `submit` from before the connection was up (`disabled=true`). On main this stale closure means a direct load of /chat does not resubmit. Instead the transcript is left sitting in the composer box (measured: box held "ord 34" afterwards).
  - **Home → Chat on main** posts twice: 2 dictations gave 4 user messages and 2 client `message` frames (`vl2/browser.log` navdbl). The same holds on 2074d0a.
  - **Direct /chat on the tip** posts twice: 8 of 8 dictations at 300 ms and 5 s Groq delay (`dbl`), plus rec20 and rec45, plus `order` 2 of 2. One run, b2b2, did not (0 of 2), so it depends on timing. Main and 2074d0a: 0 of 8 each.
  - **Bisect:** removing only the new drop-connection effect (`VoiceRecorder.tsx:66-71`) restored main's behaviour ("tipA-noDropEffect", 2 of 2 not resubmitted). I did not pin down which re-render refreshes the closure.
  - **Fix:** do not auto-submit on a server-posted transcript, or stop posting it on the server; and pin it with a test.
- **N-B. A 10 chunks/s recorder loses its whole recording.** Live, 3 min at exactly 10 chunks/s with ±30 ms jitter: 3 chunks refused, then the `voice_stop` itself was refused, so the recording sat open and was ended `idle` 60 s later. The person would be told "no sound was arriving". Synthetic 25 min at 10/s: 24 refusals; at 9.5/s: 0.
  - No current client sends that fast: the rooms recorder uses 250 ms (`VoiceRecorder.tsx:116`); the Aerie phone recorder and phone-step2's copy use 1000 ms (`voice-recorder.ts:563`/`:611`). So this is not a blocker.
  - The code comment's "headroom for a faster recorder" stops just below 10/s. A refused stop always turns into a silent idle end with a misleading sentence.
- **N-C. "48 MB" is logical bytes; the process holds about twice that per socket.**
  - Measured per full socket (one transcribing, one waiting, one refused): 91.6 MB external after GC, and 120-127 MB of peak RSS.
  - 20 sockets: peak 2,699 MB. 50 sockets: peak 6,192 MB (`vl2/nsock.log`).
  - The docs (`CONFIGURATION.md:1029`, `UPGRADE.md:342`) say "holds at most 48 MB of audio". That is true of audio bytes, not of memory.
- **N-D. The docs over-claim in three places:**
  - "When a connection closes, whatever it held ... is freed" is false for the transcription in flight (B2).
  - "a second ... waits its turn and loses nothing" is false if the socket closes: the waiting recording is dropped. On main, both recordings were posted after close (`vl2/closeq.log`).
  - "answered once" holds only for the last 32 ids. 40 unknown ids cycled 3 times got 120 `lost` replies, and an id replaced 32 starts ago gets `lost` (`vl2/lostids.log`). There is still at most one reply per frame, all within the frame allowance, so there is no amplification. The client ignores ids other than its latest.
- **N-E. Test gaps (mutants that survived):**
  - **C11** (from pass 1, `voiceSession.ts:72`, drop `!this.finished`) still survives.
  - **X1:** a fixed window anchored at the socket's first frame passes every test. Only the exact 2074d0a window, anchored at 0, is caught (`voice-recording.test.ts:442`).
  - **Hook-runtime blind spots:**
    - H6: the mic button always `disabled` passes, because the harness calls `onClick` on a disabled button.
    - H5: the duration interval is never cleared on unmount.
    - H7: the duration timer is removed.
    - H4 (a missing dependency on the complete effect) is effectively equivalent.
  - Every other mutant was killed: 41 in all (`vl2/mutants.log`). The new ones were queue bypass, third not refused, slot held through the agent turn, budget removed, budget without pending, dispose keeps waiting, pending never released, refused frames counted, off-by-one, 30 s window, lost removed, lost repeated, lost for known ids, recordingId dropped, null guard removed, stale check removed or inverted, drop effect removed, drop effect missing dependency, drop effect firing when idle, busy sentence missing. H1-H3 and H8 were killed too.
- **N-F. The `react` mock leaks when isolation is off.** `vitest --no-isolate` (single fork, seed 1, and the whole frontend suite with seed 44) fails `voiceNoticeWiring.test.tsx` twice with "a hook was called outside a render": the mock from `VoiceRecorder.test.tsx` survives into it. Main passes `--no-isolate`. With the repo's default (isolate on), 3 shuffled runs passed 531 of 531.
- **N-G. Builder's total is not reproduced.** I measured 300 files, 4,953 passed and 2 skipped. That is exactly pass 1's 4,910 plus the 43 tests these 5 commits add. The builder's "4,979" cannot be reached from that arithmetic (26 more).
- **N-H. Edge of the window.** The window is half-open, so at most 600 frames pass in (t-60 s, t]. A closed [t, t+60,000 ms] can see 1,200: a burst at t and another at t+60 s (synthetic, `vl2/window.log`). This is the usual sliding-window edge and is harmless at the sustained rate.

## Pre-existing (same on main)
- The double post: see N-A.
- After a dictation on a direct /chat load, main leaves the transcript in the composer box.
- While a transcription runs, the mic is disabled and shows "Processing…". A recording started in the short window before `processing` arrives then cannot be stopped, and is not shown as recording, until the first transcription ends. This is why the queue and `busy` are practically unreachable from the rooms UI. Measured: a tap 0.1 s after stop met an already disabled button (`three`).
- A silent network loss (no FIN or RST) is noticed only after the client heartbeat, 30 s plus 5 s plus the close: 52.8 s measured. Meanwhile 104 audio frames go into the void, then the `lost` sentence shows. The next recording works.
- Groq's fetch has no timeout (`voice.ts:119`). A hung provider now also blocks that socket's queue.
- JSON `[]` and `{"type":null}` are only logged as "Unhandled message type"; there is no reply and no crash.

## What I ran, with numbers

**Setup.**
- `unshare -Urnm` holder with only lo up and `/etc/hosts` bind-mounted, so provider hosts resolve to 127.0.0.1.
- `vl2/guard.sh` refuses unless the namespace is mine, lo is the only interface and there is no route. `nsx.sh` enters with a clean environment (no proxy and no `ANTHROPIC_*` variables). `launch.sh` refuses outside the namespace and outside my worktrees.
- Stubs: TLS :443 with my own CA. Groq answers after a configurable delay and can keep bodies for md5; every other host gets 503. The model URL `ANTHROPIC_BASE_URL=127.0.0.1:29503` returns 503, or holds the request then 503.
- Off: revien, updates, orchestrator, handoff.
- Netcheck at start and end: 1.1.1.1:443 "Network is unreachable", example.com does not resolve, interfaces: lo only, routes 0.
- Stub counters were reset per probe. In the last window: groq 11, api.anthropic.com 51 (all 503), model 45 (all 503), every one local.
- Interference: all four of my servers got an external SIGTERM at 23:23:38 (another agent's cleanup). I relaunched them under a renamed entry file and re-ran what had been affected.

**Section 1, the B1 class (raw ws, Groq 600 s)**

Pass 1's exact repro (`vl2/b1.log`):

| server | accepted frames | transcriptions | busy | RSS start → peak |
|---|---|---|---|---|
| tip (run 1) | 601 | 1 (+1 waiting) | 8 | 230 → 378 MB |
| tip (run 2) | 601 | 1 (+1 waiting) | 8 | 171 → 348 MB |
| 2074d0a | 811 | 12 | 0 | 182 → 1,663 MB |
| main | 240 | 3 | 0 | 202 → 594 MB |

Attacks on the new design (`vl2/attack1-tip.log`):
- 400 empty start and stop pairs: 60 answered "No audio data received" (the rest were limited by the 120-a-minute general limit), no Groq call, RSS flat.
- Alternating ids, 20 rounds: 0 `lost`. The queue refused 18 as `busy` (by design: one transcribing, one waiting).
- 4 recordings back to back with a 2 s transcription: 2 transcribed one at a time (max in flight 1), r3 and r4 `busy`.
- Recordings just under the cap: a third grew 2 chunks, then `busy`. A fourth after 58 s: `busy`.
- Close with one transcribing and one waiting: the waiting one was never transcribed (Groq calls stayed 1), and the in-flight one was posted after close. Main posted both (`vl2/closeq.log`).

Continuation (`vl2/cont.log`):
- 6 recordings of 23.56 MB, Groq 100 ms, model held 300 s: all 6 continuations stuck in the agent queue.
- External memory after GC stayed at 4 MB, so neither the audio nor anything large is kept.
- Agent turns are serialised process-wide by `QueryQueue` (depth 5, then a busy reply).

Dictation against typing, 60 s at full speed with the model held (`vl2/pile.log`): dictation posted 60 messages, because voice start and stop each count against the 120-a-minute limit. Typing posted 120. Dictation is not worse than typing.

Sockets filled to budget (`vl2/nsock.log`):

| sockets | RSS peak | external after GC | per socket | after close (Groq still in flight) |
|---|---|---|---|---|
| 20 | 2,699 MB | 1,836 MB | 126.8 MB peak / 91.6 MB after GC | 1,373 MB |
| 50 | 6,192 MB | 4,582 MB | 120.4 MB peak / 91.6 MB after GC | 3,437 MB |

Bounded per open socket at about 92 MB after GC and 127 MB at peak: demonstrated. Reconnect: B2.

**Section 2, the window**
- Synthetic, against the built module (`vl2/window.log`):
  - 200 adversarial runs of 2 h (edge bursts, refused frames interleaved): at most 600 in any half-open 60 s.
  - 25 min at 4/s: 0 refused. At 1/s: 0. At 10/s: 24. At 9.5/s: 0.
  - A flood of 100,000 at 1 s: 600 admitted; refused at 60.999 s, admitted at 61.000 s.
  - 4.5 ns per frame with a full ring (O(1), no scan). 12.2 KB of heap per `VoiceRecording` with a full ring and both id lists full.
- Live (`vl2/longrec.log`):
  - 25 min at 4/s (6,001 chunks, 22.8 MB): 0 refused, md5 match at Groq.
  - 3 min at exactly 10/s: 3 refused, the stop refused, ended `idle` (N-B).
  - Chunk cap at 9.95/s for 1,006 s: 0 refused.

**Section 3, `lost` and ids**
- Raw (`vl2/lostids.log`):
  - Unknown ids: one `lost` per id.
  - 2,000 fresh ids: 600 `lost` and 1,400 rate-limited replies, so at most 1 reply per frame.
  - Cycling more than 32 ids repeats the reply (N-D).
  - N5 holds: 8 malformed starts, then okA transcribed with only its own 2,000 B.
  - Frames `null`, `7`, `"voice_start"`, `true` each got `invalid_message`, the socket stayed up, and `ping` was answered.
- Browser (Chromium with a fake device, `vl2/browser.log`):
  - Server-side cut via my proxy: within 300 ms, the `lost` sentence, tracks ended, mic disabled, 0 frames after the cut, no stop. Reconnected after 3.0 s; the next recording was transcribed and the notice cleared.
  - Playwright `setOffline` did not close the loopback socket, so this was not a usable test. A silent loss was noticed after 52.8 s (above).
  - `lost`, `idle`, `too_long` and `busy` naming an old id during a new recording were all ignored (still recording, live track), and the new one was transcribed. `lost` naming the current id ended it with no stop sent.
  - 3 cuts while not recording: 0 notices. 3 cuts while recording: 1 notice, and the next recording worked.
  - Initial connect: the mic is disabled until `connected` (`ChatView` passes `disabled`), so the new effect cannot fire wrongly.
  - Two dictations with a 5 s transcription: both transcribed in order, no notice, the mic usable again at 5.9 s (b2b2).
  - Three: unreachable from the rooms UI (the mic is disabled from about 0.1 s after stop). The `busy` sentence is reachable only from raw or other clients.
  - Could the third recording's audio have been kept? Yes, by bytes: the budget had room, and only the count of one waiting refuses it.

**Section 4, mutants and harness**
- 41 killed and 5 survived (C11, X1, H4, H5, H6). See N-E.
- Runtime fidelity:
  - Effects run in order with per-effect cleanup then setup; React runs all cleanups first.
  - Store changes re-render synchronously.
  - Setter identity is not stable.
  - No StrictMode double mount; `main.tsx` uses StrictMode.
  - No DOM, so a disabled button can still be "clicked" (H6) and pointer behaviour is not seen.
  - Stale closures and missing dependencies are modelled faithfully (D2, H1, H3 were killed).
- The `react` mock with isolation off: N-F.

**Section 5, regressions**
- Live (`vl2/reg.log`):
  - 45 s (180 chunks of 4-40 KB) and 5 min (1,200 chunks, 20.5 MB): whole, md5 match, 0 refused.
  - Idle: 60.00 s after the last chunk and 60.02 s after a start with no chunk. A late chunk or stop got no reply; the next recording was transcribed.
  - Byte cap: `too_long` at about chunk 64 (counted 65 because of reply lag), stop ignored, 0 Groq calls.
  - Chunk cap: `too_long` after chunk 10,001 (reported 10,002 with lag) at 1,006 s.
  - Duration: `too_long` on chunk 41 at 1,800.6 s.
  - Floods of 100,000 frames, non-empty 20 KB or empty: about 600 accepted, RSS 242 → 252 MB, recovered after 61 s.
  - 1,000 abandoned 20 MB recordings, every fifth ended by an unmasked-frame socket error: RSS 270-282 MB throughout, 4 MB external after GC.
- Browser:
  - 20 s: 1 start, 67 audio, 1 stop, 313,999 B, md5 match.
  - 45 s: 151 audio, 718,463 B, md5 match. Main truncated its 20 s recording.
  - Double-tap start: 1 start. Double-tap stop: 1 stop. Stop 50 ms after start: 1 start and 1 stop. Tracks ended each time.
  - FileReader stalled: stop at 3,009-3,012 ms after the tap, and 0 voice frames after the stop once lifted.
  - Composer pixel-identical to main with no notice, in 7 rooms (hedgewitch, night, ember, library, salon, cloister, conservatory) at 390 and 1440 wide (`vl2/pixels.log`).

**Section 6, whole branch**
- 17 files change, as claimed: no CSS, theme or skins, and `routes/api.ts` unchanged (POST /tts has no new gate).
- `npm run check` passes. `npm run build` passes.
- Full `vitest`: 300 files, 4,953 passed and 2 skipped, 0 failed (N-G).
- The new and changed voice test files: 30 of 30 runs pass unloaded, and 10 of 10 with 6 busy loops on 4 CPUs (`vl2/flaky.log`). `ws-voice.test.ts` listens on port 0.
- Hygiene: all 5 commits (all 15 on the branch) have author and committer `Bash <339706802+weldbuilder@users.noreply.github.com>`, one subject line, no body. The diff has no emails and no names other than Echo and Sam.
- Docs: checked sentence by sentence; see N-C and N-D.

**Section 7, merge-tree**
- origin/bash/notice-plates: clean.
- origin/bash/phone-step2 (5272b34, already contains 4abb88b): clean.
- origin/bash/hardening (e1bdff2) and bash/phone-layout (2eff063): conflict in `UPGRADE.md` only. Both add a section at the same place, so it is docs only.

## Measured versus inferred
Measured: everything above.

Inferred:
- That the third in-flight copy is undici's body copy. The 3 × 23 MB total was measured; where each copy lives is from reading the code.
- The mechanism by which the drop effect refreshes the Composer closure (N-A). Only the bisect was measured.
- Real-world reachability of B2, which needs Groq to be slow relative to the client's upload rate.

## Not verified
- Safari or mp4 recorders, and real mobile background behaviour.
- Groq's real latency for 24 MB.
- A heap snapshot naming each retained Buffer (I used GC plus `process.memoryUsage`).
- Aerie conversation mode against this server.

## Cleanup
- Killed only my PIDs: 4 servers, their claude children, stubs, proxy and the namespace holder. Busy loops killed.
- Removed worktrees vl2-t, vl2-p, vl2-m, vl2-x and vl2-v (with their sanctum.yaml, data and prompts/wakes) and my scratch folder. Deleted the stub CA and leaf private keys.
- Nothing committed or pushed. The main checkout is unchanged apart from `.review`.
- Evidence: `.review/vl2/` (logs and probes, 592 KB).
