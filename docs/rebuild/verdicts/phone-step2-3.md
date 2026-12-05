# Verification of bash/phone-step2 (tip 5d609c0), pass 3

STATUS: COMPLETE, except what "NOT verified" lists.
Evidence: /home/user/sanctum/.review/ps3/ (logs/, shots/, probe/, fuzz/, mutants3.py, lagproxy3.mjs, launch.sh, ns, guard.sh, stub-counts-*.txt, netcheck-*.txt).
Controls: ed57c78 (pass-2 tip) and 2eff063 (step 1).

## Verdict: SHIP

No blocker was found.
- No false kill on a link with a round trip of 6 s or less, or on a stall of 10 s or less.
- Every let-go trigger passes (8/8), and a broken build fails all of them (0/8).
- No skin moved.
- No real model or speech call was made.

Several non-blocking findings follow. The worst is N1, a step-2 bug that pass 2 missed: it was already in ed57c78, so this round did not cause it. The owner may want N1 fixed before release.

## BLOCKERS
None.

## Liveness table

Real server, real Chromium with a fake mic, and my TCP proxy (`lagproxy3.mjs`). The proxy applies delay, jitter, loss with backoff, bandwidth caps and black holes per direction, and keeps TCP order.
- The fault starts 2.5 s into the recording. Times are from the fault.
- `lag` is one-way delay, so the round trip is 2 × lag.
- "Words" means: stop, then the stub transcript lands in the box.

| Case | Result | Sentence | Frames sent after the fault | Groq calls | Words |
|---|---|---|---|---|---|
| RTT 3 s, 3 min | survived | none | audio 178, ping 29, stop 1 | 1 | yes, 3.6 s after stop |
| RTT 6 s, 3 min | survived | none | audio 178, ping 24, stop 1 | 1 | yes, 6.6 s |
| RTT 6 s, repeated twice (60 s each) | survived ×2 | none | audio 60 | 1 each | yes, 6.6 s |
| RTT 2.4 s + 5% loss (1 s RTO with backoff), 3 min | survived | none | audio 178 | 1 | yes, 3.8 s |
| `navigator.onLine` false, healthy socket | survived 40 s | none | audio 40 | 1 | yes |
| Synthetic `offline` event, healthy socket | survived 40 s | none | audio 40 | 1 | yes |
| Black hole, both directions | released at 18.7 s | "The connection dropped, so this recording was not kept…" | audio 18, ping 2 | 0 | n/a |
| Pongs swallowed | released at 18.7 s | same | audio 18 | 0 | n/a |
| Server SIGSTOP | released at 18.7 s | same | audio 18 | 0 | n/a |
| Server-to-client blocked only | released at 18.7 s | same | audio 18 | 0 | n/a |
| Client-to-server blocked only | released at 18.7 s | same | audio 18 | 0 | n/a |
| Handover (socket destroyed; the app reconnects) | released at once (<0.25 s) | same | none | 0, no orphan audio | n/a |
| RTT 7 / 7.9 / 8.5 / 10 / 15 s, 90 s each | all survived | none | audio 89 each | 1 each | yes, 7.6 / 8.4 / 9.2 / 10.4 / 15.5 s |
| RTT 17 s and 20 s | released at 18.7 s | dropped sentence | audio 18 | 0 | n/a |
| Jitter 0-3.5 s per direction (RTT 0-7 s) | survived 120 s | none | audio 119 | 1 | yes, 4.6 s |
| Jitter 0-7 s per direction (RTT 0-14 s) | survived 120 s | none | audio 119 | 1 | yes, 10.7 s |
| 20% loss (RTO 1 s and 0.4 s, backoff) | survived 120 s | none | audio 119 | 1 | yes |
| Uplink 20 / 50 / 100 kbit/s | released at 30.5 / 28.9 / 30.4 s | dropped sentence | audio 30 / 28 / 30 | 0 | lost |
| Uplink 150 kbit/s, 40 s | survived | none | audio 40 | 1 | yes, 7.7 s |
| Uplink 150 kbit/s, 60 s (3 runs) | survived the recording, but STUCK after stop (N1) | none | audio 60 | 0 | NO: "Turning your words into text" for 200 s and more |
| Uplink 200 kbit/s, 60 s | survived | none | audio 60 | 1 | yes, 1.3 s |
| Stall 10 s, then recovers (twice, fault at 2.5 s and at 6 s) | survived | none | audio 60 / 41 | 1 | yes |
| Stall 15 s, then recovers | survived | none | audio 60 | 1 | yes |
| Stall 19 s and 25 s | released at 18.7 s | dropped sentence | audio 18 | 0 | n/a |
| Tab hidden for 60 s, CPU throttled 20× | cancelled at once (11 ms) | no notice then or in the 75 s after | voice_cancel 1, no audio | 0 | n/a |
| Renderer SIGSTOP 30 s, then SIGCONT | survived, with a 30 s gap in the audio | none (no false notice) | audio 20 in 50 s | 1 | yes, 0.5 s |
| 20-minute recording at RTT 3 s, on its own server | survived 1,200 s | none | audio 1,178, ping 198 | 1 (the stub count of 8 includes other runs) | yes, 3.6 s |

**The mic was never live without a recording control in any case** (liveNoCtlMax = 0 in every run). For SIGSTOP of the renderer, the page could not be sampled while it was stopped.

How the probe rule behaves:
- The worst case for silent death is 18.7 s after the fault, which is about 21 s after the last answer.
- The cliff is a 16 s round trip. Any frame arriving after a probe was sent, including the previous probe's late pong, counts as an answer. So any RTT under 2 × 8 s survives.
- That is sensible. At RTT 15 s the whole audio still arrived: groq bytes were the same as at RTT 0.
- Above the cliff the line is given up on. The words are lost but the mic is released.

Uplink below the audio rate:
- The phone sends about 173 kbit/s on the wire: 21.6 KB of base64 per second.
- At 20-100 kbit/s, the ping waits behind the backlog and the recording is killed with the "connection dropped" sentence after about 30 s. Everything said is thrown away.
- At 150 kbit/s, see N1.

Heartbeat (8 s, was 5 s) on an idle page, black hole, 3 rounds each (logs/hb-tip.log, hb-c.log):
- Time to a new socket: tip 47-59 s, ed57c78 47-51 s. Both are dominated by the close handshake of the dead socket, and the 3 s difference is inside the noise.
- Time to reopen once the line is back: 2.0 s on both.
- Outside recording, it changes nothing measurable.

## Non-blocking findings

**N1. A connection that drops while "Turning your words into text" leaves the phone stuck there, and the words are lost.** This is in step 2 since round 2; it also happens on ed57c78. It is new to this report: pass 2 missed it.
- **Repro** (probe/stuck.mjs; logs/stuck-tip.log, stuck-c.log; shots/stuck-tip.png):
  1. Dictate for 4 s and stop.
  2. While the provider is answering (stub delay 8 s), kill the socket (proxy /kill).
- **Result:** the mic shows "Turning your words into text" for 60 s and more (200 s in the uplink case). No sentence, an empty box, and a tap does nothing.
- **Mechanism:**
  - `packages/phone/src/components/DictationMic.tsx:61` lets go only `if (recording && connection !== 'connected')`. The 'processing' state (`aerie/voice-recorder.ts:457`) has no exit on a dropped connection and no timeout.
  - The server sends the words to the dead socket. On the posted path they are not stored either, because this is a dictation.
- **It also happens without any killed socket on a 150 kbit/s uplink** (logs/f3-up150-60*.log): the socket is closed (readyState 2 at stop +0.3 s), reconnects at +11 s, and the spinner stays.
  - The close comes right at the stop. Inferred, not proven: the 30 s heartbeat ping waits behind about 8 s of uplink backlog and its 8 s timeout closes the socket.
- **Inferred, not run:** leaving Messages and coming back clears it, via `cancelVoiceRecording`.

**N2. A phone open on Messages ignores Settings switching voice off until the person leaves Messages** (logs/s4.log steps 4, 4b, 9).
- After switching off in Settings, two taps on the phone both recorded. No setup-status request was made: the phone re-reads only on coming back to Messages or on tapping a marked mic.
- After going Back and then Messages, the mic is marked "Voice typing (switched off)" and does not record.
- Switching on is picked up at the next tap (step 6, step 8). That part works as the builder said.

**N3. On an install that never touched the switch, Settings shows voice OFF while the phone records** (step 1, shots/s4-1-settings-untouched.png).
- `voice.enabled` defaults to false in the registry (`settings/registry.ts:142`), so the Channels toggle is drawn unchecked. `voice_typing.switch` is 'unset', and the phone records.
- **Correction to the builder's discovery:** Settings CAN write an explicit off on such an install. The voice toggle saves immediately (no save button): one tap writes `voice.enabled: true`, a second tap writes `false`, and the status becomes 'off' (step 2).
- UPGRADE.md's sentence "Settings can only write an explicit off after the switch has been on once" is true only in that sense.

**N4. Read aloud speaks code for a message over 1,000,000 characters whose code block opens before 100,000 and closes after 1,000,000.**
- `lib/read-aloud-player.ts:15,55`: the phone cuts the raw text at 1,000,000, so the server sees no closing mark.
- Measured on the real server (logs/s3-ra30.log, "code 1.05M closes after 1M"):
  - The phone's stub text began "Here is the file:\njs\nconst secretValue0 = computeSomething(0);…".
  - The rooms' text was "Here is the file: And that is the summary." (cut at 5,000).
  - Pure function: fuzz/over1m.mjs.
- An edge case: it needs a single message over 1 MB.

**N5. The phone uploads the whole message for read aloud.**
- A 150 KB message sends 153,288 bytes, and a 900 KB message sends 918,555 bytes, of which the server keeps 100,000 characters. On a 1 Mbit/s mobile uplink that is about 7 s before any speech.
- The rooms do the same: 918,571 bytes.
- POST /api/tts accepts a 1,071,557-byte body (`express.json` limit 10 MB, `server.ts:202`) and answered in 102 ms locally.

**N6. Mutant survivors** (logs/mutants3.log, mutants3-app.log):
- **App.tsx list padding (`App.tsx:1595`) is guarded only by a source-text test** (`lib/float-reserve.test.ts:41-47`). Breaking the behaviour while keeping the text survives. Two mutants survived:
  - The string moved to a `data-pad` attribute with the padding set to `'1.5rem'`.
  - `paddingBlockEnd: '1.5rem'` added after it in the same style.
- **R3 "answered probe waits whole 8 s"** (`socket.ts:209-210` reordered) survives. That is commit 8a036c9's own subject, unpinned.
- **R3 "fails not reset on answer"** (`socket.ts:209`) survives. Two misses separated by answers would then end a recording.
- **R3 "voice-status refresh ignores generation"** (`lib/voice-status.ts:69`): a sign-out racing a refresh is unpinned.
- **R3 "rooms recording also aborted"** (`ws.ts:1044`, tracking dropped to all modes) survives.
  - It is effectively equivalent for a running rooms job: the posted path has its own inner `give`.
  - But a QUEUED rooms recording that receives a cancel would be dropped by `ws.ts:1046`, and no test covers that.
- **R3 "dictation timeout removed"** (`ws.ts:1064`): nothing tests that a dictation gives up after `voiceTuning.transcribeMs`.
- **R3 "config-file tenant overlay dropped"** (`config-file.ts:37`): tenant mode is unpinned.
- **R3 "safeAudioUrl uppercase uuid"** (`audio-safe.ts:15`) is unpinned.
- **Pass 2 "setup-status: voice item changed"** still survives.
- Equivalent or near-equivalent (not counted as gaps):
  - The cancel frame-allowance exemption.
  - safeAudioUrl's length cap: the regex already bounds the length.
  - `stop` keeping `stopped=false` while its timers are cleared.
  - The queued called-off path running anyway: the aborted signal means nothing is sent; it only emits a stray 'processing'.
  - abortTranscription keeping its entry.

**N7. A queued dictation that is called off keeps its socket's waiting slot until the one in flight finishes.** (`voice-recording.ts:244-262` keeps `this.waiting`; `ws.ts:1046` returns only when its turn comes.)
- A stop during that window is ended 'busy' (logs/s2-abort-stress.log, "slot": h3 error:busy).
- CONFIGURATION.md says "its place in the queue given up", which is not true at once.
- The phone itself cannot queue (its mic is disabled while transcribing), so this matters only to other clients.

**N8. Docs:**
- `docs/CONFIGURATION.md` "When a connection closes … A transcription already in flight is not cancelled: it finishes and its message is posted". That is now false for a dictation: `dispose` aborts it, as measured 100/100 (`voice-recording.ts:296`).
- UPGRADE.md's "within about 21 seconds" is true: measured 18.7 s after the fault.
- The rest of the round-3 doc changes read true against the code.

**N9. An uplink below about 173 kbit/s cannot carry a dictation.**
- At 20-100 kbit/s the recording ends at about 30 s with "The connection dropped…". The link did not drop; it is too slow, and nothing said is kept.
- Base64 in JSON costs about 33% over raw opus. This design dates from before round 3. Report only.

**N10. Hardening note, not reachable from a correct server.**
- An error frame with reason `failed`, `no_speech` or `not_configured` that names the OPEN recording makes the phone hide the recording control while the tracks stay live and audio frames keep going: 29 audio frames in 30 s; the next tap does not record (logs/s7-failed-during-recording.log).
- The server sends those reasons only after a stop (`ws.ts:1033,1056,1075`), so a well-behaved server cannot trigger it. A buggy server could. Only the six server-end reasons are wired to `serverEndedRecording` (`socket.ts:762`).

**N11. Merge 04578f9 is conflict resolutions only, with one exception.**
- `packages/shared/src/protocol.ts:16` adds `server_busy` to `TranscriptionReason` outside a conflict hunk (`git show --remerge-diff`). That line is needed for consistency and harmless.

## Pre-existing (report only)
- `vitest --no-isolate packages/phone` is flaky:
  - Tip: 2 of 10 runs fail 3 tests in `aerie/voice-recorder.test.ts` (the frames list comes back empty).
  - ed57c78: 1 of 6 runs fails 2 tests.
  - The isolated runs are always green.
- The shuffled suites fail in the tenancy tests (own-files-net and others). This is identical on tip and ed57c78: seed 101 gives 58/58 failures on both, seed 202 gives 51/51; **0 failures are new on the tip**.
- "[Agent error: Claude Code process exited with code 1]" in builder shots 10 and 12 (the agent.ts ~1384 path; not this branch).
- Builder shot 12: the message tray overlaps the bottom of the reaction chip row by a few pixels. This is a step-1 layout, not round 3.

## Spec lines not met
- "Each fix has a test that goes red when the fix is removed": not met for the survivors in N6, notably the App padding (a text match), the probe's early end and the dictation timeout.
- "Server-ended recordings … stop the recorder, release the mic and show their own sentence" is met. But a dictation whose connection drops after the stop never gets a sentence (N1). The spec's "connection dropped" sentence is not shown in that state.
- "Code blocks are not read": met below 1,000,000 characters (20,020 fuzz messages, 30 real-server messages). Not met above it (N4).

## Per section: what I ran

**0. Safety.**
- A loopback-only user+net+mount namespace (`unshare -Urnm`, lo only, /etc/hosts sending provider hosts to 127.0.0.1, a throwaway CA).
- Every server went through `ps3/launch.sh` via `ps3/ns`. Both refuse outside the namespace, with a route, or outside `/home/user/sanctum-wt/ps3-*`.
- The wrapper is `ps3-sanctum-wrapper.mjs`. Ports were 36101-36232.
- Netcheck at start and end: no route, only lo; 1.1.1.1 and example.com unreachable.
- From mid-run, servers used HOME=ps3/home. `/root/.claude/projects` was checked: nothing new.

**1. Liveness.** The table above: 38 real-server runs plus 6 heartbeat rounds.
- Load: other agents' work and my own mutants were running at the same time (load average up to 9 on 4 CPUs).
- There were no false kills even so. The RTT 6 s case was repeated 3 times and the 10 s stall twice.
- The first 20-minute run was INVALID: my own server-SIGSTOP case hit the same server at 805 s. It was rerun on its own server and survived (logs/f3-long20-INVALID-server-sigstopped.log, f3-long20.log).

**2. Privacy.**
- 8 triggers on the tip: **8/8 pass**. Each gives one voice_cancel, 0 audio or stop after, tracks ended, an empty box, 0 Groq, 0 stored (logs/s2-p1b-tip.log).
- Broken build (the active-effect cancel and `letGo` made no-ops, ps3-k): **0/8**. Audio frames went on and the tracks stayed live (s2-p1b-broken.log).
- Leaving during "Turning your words into text" (Back, hide, pagehide; stub delay 15 s): the provider request was **closed early** in 3/3 cases. The cancel was sent, no words ever landed, 0 stored (s2-p4b.log).
- Stress through the real ws handler, the real VoiceService and a real local provider, 100 runs each (s2-abort-stress.log):
  - Abort in flight: 100/100 requests closed, 0 replies.
  - Abort in queue: 0 of 100 reached the provider.
  - Abort racing completion: 50 complete and 50 silent, never an error and never two finals.
  - Socket close while open, in flight, queued or just done: 100 each; queued and in-flight requests closed.
  - Another socket's cancel: 0/20 aborted.
  - A cancel (from both sockets) for a rooms recording after its stop: 20/20 still posted.
  - Ledger `held` and `running` back to exactly 0 after every scenario.

**3. Read aloud.**
- Fence differential, 20,020 messages (fuzz/fence3.mjs, logs/s3-fence3.log):
  - Cuts at 20,000 / 50,000 / 100,000 with ±12 offsets; marks across the cut; unclosed fences; 1-7 backtick runs; tilde fences; surrogates; CRLF; leading and trailing blanks.
  - After the 5,000 cut, phone = rooms on all 20,020. Before it, 1,098 differ, by the phone's trim only.
  - **0 code leaks and 0 lost words below 1 MB.** All 20 messages over 1 MB leak (N4).
- Real server, 30 long messages (logs/s3-ra30.log): 29/30 identical at the ElevenLabs stub; the exception is the over-1 MB case. Request sizes are in N5.
- The 18 spec lines: 18/18 identical, phone vs rooms, at the stub (s3-17lines.log).

**4. Settings flow** (logs/s4.log, s4c.log). Steps 1-9 are summarised in N2 and N3.

config-file reader:
- Cost: 500 setup-status requests take 2,962 ms on the tip and 2,937 ms on ed57c78. No measurable cost. The API limit is 600/min; my first 1,000-request run hit 429 and was discarded.
- An empty file, a half-written file, invalid YAML, a missing file or a directory all fall back to the boot value ('unset' here). Invalid YAML also makes GET /api/preferences answer 500 "Failed to read preferences", which predates this branch.
- A symlink to a valid file is followed (the Docker layout links sanctum.yaml). Symlinks to /etc/hostname and /etc/shadow: setup-status shows only `voice_typing`, and /api/preferences returned defaults with no file content seen. The path is fixed, so no traversal is possible.
- The helpers moved out of `routes/api.ts` byte for byte (diff). The preferences tests (no-config, save, tenant) are green.
- Tenancy: `findConfigPath` reads the tenant's own tenant.yaml with an overlay. Read from code only; not booted.

**5. safeAudioUrl and voice notes.**
- Server shapes come from `files.ts:107,170`, `api.ts:3712`, `ws.ts:742`, `references.ts:13`, `stickers.ts:13` and `tags/builtin.ts:128`. All produce `companionPath('/api/files/'+crypto.randomUUID())`.
- Exception: share-to-chat reuses a client-given id that `getFile` checks case-insensitively, so an uppercase id would be refused by the phone. Only a hand-made request can do that.
- Unit table (logs/s5-audiourl.log): legit `/api/files/<uuid>`, `/c/echo/…` and `/c/sam-2/…` are accepted. Every attack shape is refused, including the pass-2 siblings (`recent`, `browse`, `raw`, `places`, `read`, `shared`), trailing dot, uppercase, `/c/-x`, a 33-character companion and a nested `/c/`.
- Real server (logs/s5-vn.log): 9 refused links drew no `<audio>` and made no request. The real note played (paused=false at 1.15 s of 2 s); `/c/echo/…` drew an `<audio>`.

**6. Mutants and suites.**
- 192 entries: 101 applicable pass-1/pass-2 mutants, 55 new round-3 mutants, 9 pass-2 mutants ported to the new code, 2 App mutants, and 27 old ones whose code was replaced.
- **Result: 152 killed, 13 survivors (N6), plus both App text-kept mutants survived.**
- Full `npx vitest run` on the tip: **405 files, 5,708 passed, 2 skipped, 156 s**. Same totals as the builder.
- `npm run check`: ddeae1e fails as the builder admitted (TS2451, `MAX_SENT_FOR_SPEECH` redeclared). **066b74a and every later commit, tip included, pass** (logs/checks.txt). `npm run build` passes on the tip, ed57c78 and 2eff063.
- The 22 round-3 test files, 20 times under 3 busy-loop CPU burners: 20/20 green (logs/t20.txt).
- The liveness tests use fake timers. The dictation-abort test uses short real waits (quiet 150 ms); it never flaked here.

**7. Regression.**
- Dictation 5 s and 40 s: words in the box, 1 Groq call each, 0 messages stored.
- Server-end reasons (frames injected as the server sends them; logs/s7-reasons.log): idle, too_long, busy, server_busy, lost and too_fast each give their own sentence, end the tracks, no raw text, and the next tap records.
- Rooms pixel diff, tip vs step 1, one database, frozen clock (7 skins × Chat/Home/Settings × 1440 and 390):
  - 10 of 42 pairs differ, all Settings pages: the worktree path in the identity-ledger warning re-wraps (shots/px-crop-ember-settings.png).
  - The resulting ±1-2 channel antialiasing is at the plate frame's corners.
  - Tip vs tip noise: 4 pairs. **No skin moved.**
  - Round-3 rooms changes are type-only (`voiceSession.ts`, `store/chat.ts`).
- Licence (logs/s7-carried.log):
  - carried.json has 199 carried and 48 Sanctum-only entries, covering src/ exactly.
  - **111 match Aerie d33f56d**, lib/tts.ts included. 84 differ and 4 are missing at d33f56d (the hashes say cef48de, which is not in the local clone), so 88 cannot be checked here.
  - The first line of lib/tts.ts equals Aerie's, its second line is "Modified for Sanctum, 2026: rewritten for Sanctum.", and NOTICE matches.

**8. Hygiene.**
- 15 own commits: author = committer = `Bash <339706802+weldbuilder@users.noreply.github.com>`, one subject line, no body.
- Merge 04578f9: see N11.
- No emails in the diff; names are Echo and Sam. No package.json or lockfile change since step 1.

**9. Screenshots.**
- **A real generating state was achieved** without the Claude CLI. `agent.fallback` is pointed at a local OpenAI-compatible stub (`mode: always`, `base_url http://127.0.0.1:36503/v1`) that answers after 90 s.
- "Stop generating" showed 0.5 s after sending.
- Retakes: shots/08-popup-above-stop-generating-REAL.png and shots/12-everything-at-once-REAL.png (recording, documents, pop-up and real generating; the reply bar and failed-send row were not reproduced).
- "Stop generating" was the element under its own centre in 12/12 samples over 6 s of the pop-up's life, and a trial click succeeded (logs/s9-gen08.log, s9-gen12.log).
- Why the Claude CLI path fails here: the model URL stub answers 503 to the CLI, as the logs show ("API Error: 503 stub"). Pass 2's streaming stub got no /v1/messages call. I did not dig further, because the fallback brain gives a real server-side turn.
- Builder shots reviewed:
  - 08 was injected and is now superseded.
  - There is no shot 11.
  - 10 and 12 show the pre-existing agent-error message.
  - 12 has the tray/reaction overlap noted above.
  - Otherwise the sentences match the code, and only Echo and Sam appear.

## Measured versus inferred
- Measured: everything in the tables and sections above.
- Inferred:
  - The mechanism of the 150 kbit/s close (heartbeat behind the backlog).
  - That leaving Messages clears N1.
  - That `paddingBlockEnd` overrides in Chrome.
  - Tenancy behaviour.

## NOT verified
- A real phone, real lock and real cellular.
- Household mode booted.
- too_long reached by the real 30-minute limit (injected only).
- The rooms double-send on the real server: round-3 rooms changes are types only; the Composer.dictation tests are green.
- Message box height re-measured (no composer change since pass 2).
- A scrolled-up reader not jumping.
- The reply bar and failed-send row in the real-generating shot.
- The 88 carried hashes that reference cef48de.
- A dev-build StrictMode run in a browser.

## Screenshots
- /home/user/sanctum/.review/ps3/shots/08-popup-above-stop-generating-REAL.png
- /home/user/sanctum/.review/ps3/shots/12-everything-at-once-REAL.png
- /home/user/sanctum/.review/ps3/shots/stuck-tip.png and stuck-ed57c78.png (N1)
- /home/user/sanctum/.review/ps3/shots/s4-1-settings-untouched.png, s4-5-phone-off.png
- /home/user/sanctum/.review/ps3/shots/f3-*.png (one per liveness case)
- /home/user/sanctum/.review/ps3/shots/px-crop-*.png
- /home/user/sanctum/.review/ps3/shots/05-voice-note-playing.png

## Zero real calls
Everything ran in the namespace.
- Stub totals before the stub restart: api.anthropic.com 191 (the CLI's own calls, answered 503 locally), api.groq.com 26, model URL 139.
- After the restart: api.anthropic.com 132, api.groq.com 5, api.elevenlabs.io 96, model URL 94, of which 2 were OpenAI-compatible fallback calls.
- Every call was answered locally.

## Cleanup
- Stopped by PID after checking each one's command line: all my servers, the four proxies, the stubs and the namespace holder.
- Removed my worktrees ps3-t, ps3-c, ps3-s, ps3-m, ps3-k and ps3-l with `git worktree remove --force` (no prune), together with their sanctum.yaml, data and prompts/wakes.
- Removed the CA and leaf keys and the raw pixel shots.
- The main checkout's `git status` is clean. Nothing was committed or pushed. The builder's worktree was not touched.
