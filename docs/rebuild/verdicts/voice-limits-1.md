# Verify bash/voice-server-limits (2074d0a), round 1

## VERDICT: DO NOT SHIP (one blocker, B1). Everything else the branch claims held up when tested live.

Fixing B1 is narrow. Allow at most one transcription in flight per socket, or cap audio bytes per socket per minute (24 MB a minute would still allow a 25-minute recording). Then add a test for the ws.ts glue. After that, a re-verify should be quick.

---

## BLOCKER

### B1. One socket can make the server hold about 2 GB within seconds. The limits bound each recording, not the socket.
- **Code.** `ws.ts:991-1033`: `handleVoiceStop` takes the chunks, concatenates them at `:1012`, then awaits `transcribe` at `:1033` (and later `handleMessageSend` at `:1082`). Nothing limits how many stops a socket can have waiting on transcription.
- **Why the caps do not stop it.** A client can repeat start, 62 audio frames of 380 KB, stop. Each finished 23.56 MB recording stays in memory until the provider answers. The voice allowance is now 600 frames a minute for `voice_audio` (it was 120 a minute on main, `ws.ts:461`). The fixed window lets about 1,200 frames through across a window edge. No connection cap is visible (no maxConnections in ws.ts).
- **Measured: tip** (transcription stub delayed 600 s, one socket, burst across the window edge):
  - 999 frames accepted in about 12 s
  - 15 recordings waiting on transcription (15 × 23,560,000 bytes reached the stub)
  - server RSS went from 180 MB to a peak of 2,123 MB (`vl1/edge.log`)
- **Measured: main**, same script: 240 frames, 3 recordings, RSS 182 to 586 MB (`vl1/edge-main.log`). On this attack the tip is about 3.6 times worse than main.
- **Inferred:** about 9 finished recordings a minute per socket while the provider is slow, and each one also starts a Groq call and an agent turn (cost). This grows linearly with sockets. Measured: 20 sockets each holding an open 23.94 MB recording added 575 MB of RSS (`vl1/nsock.log`).
- **Repro:** `vl1/edge.log` came from a script that sends one `voice_start` at t0, waits until t0+58 s, then loops `{start id_k; 62 × voice_audio(380,000 B); stop id_k}` until t0+70 s, with Groq answering after 600 s.

## Non-blocking findings

- **N1. A reconnect mid-recording now loses the recording silently.**
  - Store `sendRaw` (`store/chat.ts:294`) drops voice frames while the socket is down. The new socket has no open recording, so its chunks and `voice_stop` are ignored with no reply.
  - Browser, tip (`vl1/br-rc-tip.log`): 23 audio frames and 1 stop sent, 0 transcription calls. The UI goes back to "Voice input" with no badge and no notice.
  - Main (`vl1/br-rc-main.log`) shows the mic badge "No audio data received".
  - No spinner hangs, but the person's speech disappears without a word. Suggest: reply to an unknown stop with a reason the client has a sentence for, or have the client notice the socket changed.
- **N2. The notice is barely readable in the default skin.**
  - It reuses `.upload-error` (`Composer.tsx:943`). Estimated contrast is about 1.7:1 (dark red on dark brown), at both 1440 and 390 px wide.
  - The style itself was already there before this branch, but this notice is now the only explanation the person gets.
  - Screenshots: `vl1/notice-toolong-1440.png`, `vl1/notice-idle-390.png`.
- **N3. Docs say "600 voice frames a minute".** The window is fixed, so about 1,200 can pass in a few seconds across its edge.
- **N4. Test gaps (mutants that survived):**
  - Every ws.ts glue mutant survived the 13 test files that import ws.ts: W1 allowance check removed, W2 `voice_audio` back in the 120-a-minute limit, W3/W4/W5 the id ignored on start, audio or stop, W6 a recording not bound to its socket's close.
  - Every wiring mutant survived the 4 frontend files that touch it: R1 `serverEndedRecording` removed (`VoiceRecorder.tsx:57`), R2 unmount no longer stops (`:136`), R3 notice not rendered (`Composer.tsx:747`), R4 store drops the reason, R5 mic tracks never stopped.
  - C11: the `!this.finished` guard (`voiceSession.ts:63`) can be dropped and no test fails. The guard matters: the recorder's last chunk usually arrives after the stop is requested, so its read can finish after the 3 s deadline and be sent after `voice_stop`.
  - S17 (`readyState` check, `voice-recording.ts:140`) is never reached by a test.
  - S12 and C3 are equivalent mutants (the code is redundant, not untested).
- **N5. A malformed `voice_start` id leaves the open recording running** (measured). This is harmless but differs from "nothing starts" if that was meant as "nothing changes".

## Pre-existing (the same on main)
- `WebSocketServer({ noServer: true })` (`ws.ts:292`) uses ws's default maxPayload of 100 MiB. Every frame is turned into a string and JSON-parsed before the 512 KB voice size check.
- The JSON frame `null` logs "Cannot read properties of null (reading 'type')". It is caught and the socket stays up.
- The mic button is hidden while the agent streams, so starting a reply unmounts the recorder mid-recording. Leaving the chat mid-recording sends the recording for transcription, which posts it (tip and main both: 1 transcription call, tracks ended).
- Main only: `setup.test.ts` fails 2 tests in my namespace whether or not my sanctum.yaml is present. The tip passes them. I did not investigate.

## What I ran, with numbers

**Setup.** A user, network and mount namespace with only lo up (`unshare -Urnm`), and /etc/hosts bind-mounted so provider hosts point to 127.0.0.1. A guard script refused to run unless the netns inode matched, the only interface was lo, there was no default route and the outside was unreachable. The stubs were a TLS stub on :443 (Groq returns a fixed text; Hume and ElevenLabs and api.anthropic.com return 503) and a 503 stub on :9503 that ANTHROPIC_BASE_URL pointed to. Revien, updates, orchestrator and handoff were off.
- Final stub counts: groq 52, hume 0, elevenlabs 0, api.anthropic.com 459 (all 503), model URL 368 (all 503), other 0. All were local.
- Netcheck at start and end: guard OK, 1.1.1.1:443 unreachable, no DNS.
- Another agent's cleanup sent SIGTERM to my first servers at 21:18. I relaunched them under renamed entry wrappers and reran the affected probes.

**S2. Live, raw ws client:**
- **Normal recordings, tip:**
  - 45 s, 4 chunks a second, 4-40 KB chunks: whole, 1 call, md5 match.
  - 5 min with 4-30 KB chunks (20.3 MB): whole, 1 call, md5 match.
  - 5 min with 4-40 KB chunks (26 MB): ended `too_long` at 275 s, as designed. Real browser opus measured 125-128 kbps, so 24 MB is about 25 minutes.
- **Normal recordings, main:** 45 s was cut off by the rate limit (62 refused frames, the stop was refused too, no transcription). 5 min: 602 refused frames, no transcription. The tip fixes this.
- **Floods on the tip:**
  - 100k non-empty 20 KB frames: 600 accepted, RSS 187 to 253 MB.
  - 100k empty frames: 600 accepted, RSS flat.
  - start/audio/restart loop: 420 accepted (300 audio, 120 starts that also passed the 120-a-minute limit), RSS 231 to 239 MB.
  - Each recovered after the minute: the next recording completed with 1 call.
- **Caps, live on the tip:**
  - Byte cap: chunk 64 of 380 KB (23.94 MB held) ended `too_long`.
  - Chunk cap: ended at chunk 10,001 after 1,053 s, with no rate-limit replies.
  - Duration: chunk 40 at 1,800.3 s ended `too_long`.
  - A stop after any of these ends was ignored, and no transcription happened.
- **Idle on the tip:** dropped 60.00 s after the last chunk, and 60.00 s after a start with no chunk. A late chunk or stop afterwards got no reply. The next recording was transcribed.
- **Ids on the tip:**
  - A late chunk or stop from an old id did not land in the new recording (md5 shows only the new audio).
  - A stop with a wrong id was ignored, and the open recording survived.
  - A frame with no id was accepted.
  - Two sockets using the same id did not interfere (1 and 1 calls). On main the same flow gave 2 and 2 calls, with extra "No audio" errors.
  - Malformed ids (7, {}, [], null, 65 characters, "a b", "", true) started nothing.
  - Garbage data (number, null, missing, object, array, "====", "not base64!!", a 600 KB frame) did not throw. The socket stayed up and the server kept running.
  - After the voice allowance was spent, `voice_mode` still answered with an ack.
- **Close and error:** 1,000 sequential abandoned recordings of about 20 MB each (every fifth ended with a masked-frame socket error): RSS stayed between 271 and 312 MB throughout and was 216 MB 65 s later (`vl1/abandon.log`).

**S3. Stops with no open recording.** The only client is the rooms recorder. Its spinner shows only after the server sends `processing`, so an ignored stop cannot hang it. After an idle or too_long end, the button is back to "Voice input" and the tracks have ended (measured). The real flow that relied on the old error reply is a reconnect (N1).

**S4. Browser (Chromium with a fake device):**
- **Recordings, tip:**
  - 20 s: 1 start, 68 audio, 1 stop, one id; 314,328 bytes sent equals bytes received (md5).
  - 45 s: 1 start, 152 audio, 1 stop; 717,529 bytes, md5 match.
  - Main truncated the 45 s recording to 457,778 of 718,495 bytes.
- **Double taps.** Double-tap start gave 1 start on the tip, against 2 starts and a live mic track left behind on main. Double-tap stop gave 1 stop. Stopping right after starting gave 1 start, 1 audio, 1 stop, and the tracks ended.
- **Idle at 390 px.** The notice appeared at 60.3 s with the right sentence, the tracks ended, no stop was sent, and the next recording worked and cleared the notice.
- **too_long at 1440 px**, on my own build with MAX_RECORDING_BYTES set to 200,000. The notice appeared at 13.4 s with the right sentence, the tracks ended and no stop was sent. The notice stayed after typing and cleared when the next recording started.
- **Give-up paths.** With FileReader stalled, the stop went out 3,047 ms after the tap, and nothing arrived late after the stall was lifted. A 1 s stall mid-recording: the server received exactly what was sent.
- **Layout.** The composer is pixel-identical to main with no notice showing, for default, Hedgewitch, Celestial and Ember at 390x844, and at 1440x900 once the chat history behind the composer's translucent top edge was hidden (with the history showing, the first 7-9 px rows differed because the two servers had different messages).

**S5. Tests.**
- The 3 new files pass 60 out of 60 runs idle and 20 out of 20 under 6 busy loops on 4 CPUs.
- Mutants killed: 17 of 19 server logic mutants and 10 of 12 client logic mutants. The survivors are listed under N4.

**S6. Whole branch.**
- Only the claimed files change: no CSS, theme or skins, no changes to routes (so POST /api/tts is unchanged and has no new gate).
- `npm run check` and `npm run build` pass.
- Full `vitest`:

| | Files | Passed | Failed | Skipped | Total |
|---|---|---|---|---|---|
| tip | 297 | 4,907 | 3 | 2 | 4,912 |
| main | 294 | 4,855 | 5 | 2 | 4,862 |

  On the tip the 3 failures are in prompts-system (hard-link and symlink tests), and they fail the same way on main inside the namespace, so they come from the environment. Main also has the 2 setup.test failures noted above. Ignoring those failures, the totals match the builder's 4,910 and 4,860.
- Hygiene: all 10 commits have author and committer `Bash <339706802+weldbuilder@users.noreply.github.com>` and a single subject line with no body. The diff has no emails, and the only demo name is Sam.

## Not verified
- Safari or mp4 recorders, and real mobile background or lock-screen behaviour (whether the 60 s idle drop catches a backgrounded tab).
- A heap snapshot: I used RSS only.
- The full-page-reload sub-case in the browser; the server side of a close is covered by the abandon run.
- The 30-minute cap and the chunk cap were measured live only via the raw client, not in the browser.

## Cleanup
I removed the worktrees vl1-t, vl1-c and vl1-p, which also removed the sanctum.yaml, data, logs and prompts/wakes the servers created in them. I killed every server, stub, probe and the namespace holder, and deleted my scratch folder. Nothing was committed or pushed. The main checkout is unchanged apart from .review.
