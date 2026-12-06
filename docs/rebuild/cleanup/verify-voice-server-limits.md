DO NOT SHIP (one blocker, B1. It is NOT caused by the cleanup: it behaves the same on e2088b0. The cleanup itself broke nothing I could find.)

# Verify: cleanup of bash/voice-server-limits (e2088b0..d82c64a)

Scope: 11 commits, 151 lines added, 351 removed. Commands ran inside `unshare -Urn` or `-Urnm`. lo was brought up with an ioctl, since there is no `ip` tool. Loopback was checked to work, and 1.1.1.1 and DNS were checked to be unreachable. `/etc/hosts` was bind-mounted so that api.groq.com, api.hume.ai, api.anthropic.com and api.elevenlabs.io all point to local TLS stubs with a throwaway CA. ANTHROPIC_BASE_URL pointed to a local 503 stub. No real model or speech call was made.

## Blocker

### B1 (present before the cleanup): when a transcription fails fast, its prosody request is never cut off, and it holds the audio outside the ledger
- **Code:** `ws.ts` handleVoiceStop. If `transcribe` rejects early, `Promise.all` rejects and `finally { clearTimeout(timer) }` runs. The timer was the only thing that aborts `prosodyAbort` on the timeout path. `analyzeProsody` keeps running with its own `Buffer.concat` copy of the audio, and only a socket close or this socket's next recording aborts it. The ledger has already been released.
- **Measured, the same on both commits:** I ran 3 sockets kept open, each with one 23.94 MB recording. Groq answered 500 at once, and Hume sent one byte every 2 s forever. The provider limit was shortened to 3 s. After 15 s and a GC:
  - ledger held 0, running 0
  - external memory 219.6 MB (base 4.1 MB)
  - 3 Hume connections still open

  This is about 73 MB per open socket outside the 72 MB process limit, and with a trickling provider it is unbounded in time. Closing the socket freed it (same run without keep-open: 4.1 MB).
- **Who can trigger it:** HUME_API_KEY must be set, and Hume must be slow or hung. A fast Groq failure is reachable by a client (inferred, not tested against real Groq: junk audio should get a quick 4xx). With a healthy Hume, the orphan ends after at most about 30 polls.
- **Fix (one line):** abort `prosodyAbort` when the transcription settles with an error (for example in a `catch` before the rethrow, or call `prosodyAbort.abort()` in the `finally` when `transcript` is unset).

## Should fix (the cleanup weakened these)

1. **The window rule lost its edge tests.** Two realistic mutants now pass the whole suite, and both were killed on e2088b0:
   - a fixed window that starts at the first frame;
   - a fixed window on minute boundaries from 0 (the round-1 B1 shape, which lets 1,200 frames through at an edge).

   The property test the review relied on does not catch either. Restore one of the deleted tests: "one frame at 0 then a full burst at 59.9 s" or "600 at the end of one minute and 600 at the start of the next".
2. **No permanent prosody-timeout test, and one is needed.** Mutant: the timer no longer calls `prosodyAbort.abort()`. It passes all 117 voice tests.
   - Live, with that mutant and a hung or trickling Hume: the client was told nothing, the ledger slot stayed held, and the Hume socket stayed open past 23 s against a 3 s limit.
   - Before the cleanup, the `Promise.race` bounded this case. Now that one call is the only bound.
   - Add a real-request prosody test next to the transcription one.
3. **Behaviour change in finding 2, not mentioned in the commit.** When Hume hangs past the limit and Groq has already answered:
   - e2088b0 ends the recording `failed` and throws the words away;
   - the tip posts the words with no prosody (`complete` at the limit).

   Measured on all 7 Hume stall modes. I think this is better, but it is a change, and the commit says nothing about it.
4. **Docs lost two true caveats.**
   - CONFIGURATION.md no longer says that open recordings add up to 24 MB per connection with no cap on connections, or that it is "not a promise about total memory". "The whole app: 72 MB" now reads like a total bound. Measured: 20 open full recordings = 503 MB external.
   - It also says a recording "faster than that is ended", but up to 5 refused frames are first dropped silently, leaving a gap in the audio.
   - The general 120-a-minute limit (which `voice_start` and non-open stops count against) is no longer mentioned anywhere.

## Smaller findings
- **The merged id list (finding 8):** frames that name 32 or more unknown ids push this socket's own started ids out of the list. A late frame for an ended recording then gets `lost`; on e2088b0 it got nothing.
  - Measured live: lost-for-mine 1 on the tip, 0 on the base. In the unit run: `lost@e1` after 40 unknown ids.
  - The client drops it unless that id is still its latest. It only happens to a client that names unknown ids itself. Low.
- **`transcriptionFromStatus` now keeps a non-string reason whose string form is a known key:** `["idle"]` and `{toString(){return "idle"}}` come back as reason (old: null). An array `["failed"]` would also get past the new `=== 'failed'` guard.
  - `voiceEndedNotice('toString'|'constructor'|'hasOwnProperty'|'__proto__')` now returns a function or object instead of null. It is only reachable without the store filter.
  - Only a server could send these, and ours never does. Latent.
- **Two comments are now tautologies** ("The server ended a voice recording (the server ended it)" in Composer.tsx and voiceSession.ts).

## What held

| Check | Result |
|---|---|
| 1a Finding 1 in Chromium (fake mic) through a proxy that holds `transcription_status` 2 s; A stopped, B started 70 ms later, A's Groq call 500 | **e2088b0:** B's track `ended`, no stop for B, button back to "Voice input", only 12 frames of B; idle notice "no sound was arriving" about 62 s after A's failure; 1 Groq call. **Tip:** B's track live, 25+ frames, the failed notice shows, B's stop sent, `complete: words of recording B`, 2 Groq calls, words shown in chat |
| 1b Every sender of `reason:'failed'` | Only `reportVoiceError`: after a stop (provider error or timeout) and after `complete` (handleMessageSend failure). The ledger refusing sends `server_busy`; recording ends send idle/too_long/busy/too_fast/lost. `failed` always follows a `voice_stop`, which the client sends only in `finish()`, right before `releaseMic()`. No path leaves its own recorder or mic live; `failed` is status error, so the UI leaves processing |
| 2 Hung providers at the limit (timer shortened to 3 s by intercepting only the 300,000 ms setTimeout called from `services/ws.js`; real timers otherwise) | Groq: no-read, hang, headers then stall, trickle, ignore-close, 24 MB, over HTTPS and over the plain-HTTP whisper URL. Hume: the same plus poll hang and poll trickle. Every case told the client at 3.00-3.07 s, ledger 0/0, provider socket closed (no-read: socket left half-open by the peer, memory still freed). After 4 full recordings per mode and close: external back to 4.1 MB |
| 3 Floods, 3,000 frames each: `voice_x` (400 KB), `voice_cancel`, `voice_stop`, `voice_mode`, `voice_interrupt`, `voice_start`, unknown 9 KB | Same reply counts and kinds on both commits (120 handled, then `rate_limited` per frame); 240 "Unhandled message type" log lines on both; RSS flat. Only difference: on the tip an unknown `voice_*` flood no longer uses up the audio allowance. No type got cheaper to flood |
| 4 Old verdicts' attacks | Identical outcomes and reasons on both: 64×380 KB `too_long`; 650 fast `too_fast` once (+45 `rate_limited`); stop at 599 taken; start/audio loop; late, wrong and reused ids (Groq bytes 3,450 and 539); stop storm 120 lost and 1,080 limited; 4th by count `server_busy`; over 72 MB `server_busy` with 2 running; 20 sockets 3 processing and 17 `server_busy` at 71.82 MB; 15 reconnects held at 3 running, back to 0/0; idle at 60.0 s. Chunk cap and 30 min: unit tests only |
| 5 Sentences | All 7 byte-identical; namesOpen table (66 cases) identical to old namesOpen and to `namesOpenRecording`; prototype keys and numbers give null in `transcriptionFromStatus` |
| 5 Dictation helper | Nothing on the tip imports it from shared |
| 6 Mutants (117 voice tests) | 31 killed, including: 4th transcription, one byte over, `>=` budget, queued counted as running, no `too_fast`, tolerance 50, sentence swap and one word, lost cap and memory, allowance audio-only or counting stop, signal not passed, 30 min timeout, `failed` guard, stop twice, late chunk, `in` operator, Composer submit. Survivors: the 2 window mutants and the prosody-abort mutant (above); `namesOpen` without the validity check is equivalent |
| 8 Build and tests | `npm run check` pass, `npm run build` pass. Full vitest at 2 workers (load 7-18): 304 files, 4,977 passed, 2 skipped, 0 failed |
| 8 Composer.test.ts | 10 of 10 pass on each commit. Its last change is main's initial release, so it is not this branch's. No flake reproduced |
| 10 Hygiene | All 11 commits are author and committer `Bash <339706802+weldbuilder@users.noreply.github.com>`, subject only, no trailers. No names or emails in the diff. POST /api/tts has no `voice_out` check (the check is on /internal/tts). The server is not gated on `voice.enabled`. No routes changed |
| 7 Numbers in docs | 60 s, 24 MB, 10,000, 30 min, 600, 48 MB, 3, 72 MB and 300 s all match the constants. There are still no settings |

## Descendant merges (trial only, never committed; worktrees removed)

| Branch | Conflicts | After mechanical resolution |
|---|---|---|
| socket-hardening | UPGRADE.md, CONFIGURATION.md, ws.ts (1 hunk: its new constants against the deleted re-export) | Keep its constants, drop the 2 re-export lines. `tsc` gives 0 errors; 13 voice and socket test files pass 171 of 171. The docs need a manual merge of its own sections |
| phone-step2 | UPGRADE.md, CONFIGURATION.md, ws.ts (3 hunks), voice-recording.test.ts (2), shared index.ts, shared protocol.ts | 5 type errors and 23 failing tests from them |

phone-step2 errors after the mechanical resolution:
- `voice-recording.ts:194` uses `namesOpenRecording`: use `this.namesOpen(id)`.
- `ws.ts:1060`: the dictation path uses `voiceTuning.transcribeMs`. Use `VOICE_TRANSCRIBE_TIMEOUT_MS`. Its own `Promise.race` (`ended`) is the same pattern finding 2 removed, so decide whether to drop it too.
- `ws-voice-dictation-abort.test.ts:15,123-137`: `voiceTuning` (switch to fake timers as in ws-voice.test.ts).
- `ws-voice-dictation.test.ts:16`: `boxAfterDictation` and `landTranscript` from `@sanctum/shared`. They now live in `packages/frontend/src/components/dictation-box.ts`; drop or move those sections the way finding 4 did.
- Index: keep `./ui.js` and `./voice-end.js` (dictation-box.js is gone).
- Protocol: keep phone-step2's `TranscriptionReason` and `mode`. It is a superset of `VoiceEndReason` (`no_audio`, `not_configured`, `no_speech`). `VOICE_END_NOTICES` has no sentence for those, so `transcriptionFromStatus` maps them to null, which is what the old chain did too.
- Rate condition: keep its `voice_cancel` early block, and take `msgType === 'voice_start' || msgType === 'voice_audio'`.
- Test hunk: keep its dictation and cancel describes.
- Phone-step2's `failed` carries a recordingId, so on that branch the stale filter already drops A's failure.

## Lean (one line each)
- Tautological comments (two places) should go.
- `VOICE_END_NOTICES` (UI copy) now lives in `@sanctum/shared`, though only the frontend reads it. That is the reverse of finding 4's own reasoning; the review asked for it in voiceSession.ts.
- Nothing else was added that should not exist. The new tests (the failed-guard test, the `stop(null)` and named-id lines, and the `too_fast` id line) each pin something.

## Not verified
- Real Groq's answer to junk audio (B1's trigger is inferred).
- Safari and mp4 recorders.
- The 10,000-chunk and 30-minute caps live (unit tests only).
- A heap snapshot (I used external memory and RSS after GC).
- Prosody under a real 300 s timer (the timer was shortened, as described).
- The builder's own 2 Composer failures (not reproduced).
- Full vitest on e2088b0 (only the voice files and Composer were run there).

Scratch and logs: /tmp/claude-0/s/894422419477/scratchpad/vc-voice/logs/

---

# Re-check of e8e2775

SHIP. B1 is fixed, and my three surviving mutants are now killed. One small docs inaccuracy remains (below); it does not block.

Scope: the 7 commits d82c64a..e8e2775. I reused the same harness: a loopback-only namespace (`unshare -Urnm`, lo up by ioctl, `/etc/hosts` pointing to local TLS stubs), real servers, and the provider timer shortened by intercepting only the 300,000 ms setTimeout called from ws.js. No real model or speech call was made.

## 1. B1, live

Setup as before: 3 sockets kept open, 23.94 MB each, Groq 500, Hume sending a byte every 2 s, limit 3 s, measured 15 s later after GC.

| | d82c64a (before) | e8e2775 (after) |
|---|---|---|
| ledger | 0 / 0 | 0 / 0 |
| external memory (base 4.1 MB) | 219.6 MB | 4.1 MB |
| Hume connections still open | 3 | 0 |
| RSS | 601 MB | 235 MB |

How fast the Hume connection closes after the failure (one 23.9 MB recording, limit 8 s; "before" here is d82c64a):

| Hume behaviour | d82c64a | e8e2775 |
|---|---|---|
| trickle | still open | closed 1 ms before the client was told |
| hang | still open | closed 1 ms before the client was told |
| polling | went on polling | no poll after the failure |

With small recordings the Hume request was cancelled before it reached the stub. In every case the sockets were not closed.

Success path, limit 8 s. The table gives when the client was told after the stop:

| Case | d82c64a | e8e2775 |
|---|---|---|
| prosody completes at once | complete + prosody, 1.02 s | complete + prosody, 1.12 s |
| prosody completes about 1 s after the transcription (done at 1.2 s, seen at the 2 s poll) | complete + prosody, 2.04 s | complete + prosody, 2.03 s |
| prosody slow but inside the limit (5.5 s) | complete + prosody, 6.05 s | complete + prosody, 6.04 s |
| the same at 23.9 MB | complete + prosody, 2.43 s | complete + prosody, 2.20 s |
| prosody past the limit | complete without prosody, 8.06 s | complete without prosody, 8.03 s |

When the new `finally` runs: `Promise.all` settles only after both requests have settled. So on success the `finally` runs after prosody is done, and its abort does nothing. Measured: in every success case, the stub's COMPLETED answer and the predictions fetch both came 5-20 ms before the client was told. Prosody is never cut off early.

## 2. Mutants

121 voice tests (the same 10 files) on e8e2775:

| Mutant | Result |
|---|---|
| fixed window from the first frame | killed |
| fixed window on minute boundaries | killed |
| 59 s window | killed |
| the timer no longer aborts prosody | killed |
| new: the `finally` no longer aborts prosody | killed |
| new: `lostSent` not checked | killed |
| new: `lostSent` never pushed | killed |
| new: `lostSent` cap removed | killed |
| new: unknown ids pushed into `known` again (finding 8 back) | killed |
| new: `isVoiceEndReason` without `typeof` | killed |
| new: `in` operator instead of own-key check | killed |
| new: `voiceEndedNotice` unguarded | killed |
| new: `transcriptionFromStatus` accepts any reason | killed |
| the `failed` guard removed | killed |

No survivor on the changed lines.

Three results from the first batch were void: the disk filled up during that run (not my files), so those test files failed to load. I re-ran those mutants once space was free; the table shows the re-run results.

## 3. Finding 8 reverted
I ran the same unit script as before against e2088b0's output. The output is identical, apart from the removed free function:
- no `lost` for the ended recording after 40 unknown ids;
- both lists capped (33 entries in total).

## 4. Hostile values
`transcriptionFromStatus` gives null for each of: `toString`, `constructor`, `__proto__`, `hasOwnProperty`, `valueOf`, `isPrototypeOf`, numbers, `true`, `null`, `undefined`, `["idle"]`, `{toString(){return "idle"}}`, `"IDLE"`, `"idle "`, `""` and unknown strings. `voiceEndedNotice` gives null for the prototype keys. The output is identical to e2088b0's, and the 7 sentences are unchanged.

## 5. Docs
- CONFIGURATION.md is true and matches the constants:
  - 5 refused frames tolerated (`VOICE_REFUSED_FRAMES_TOLERATED` = 5);
  - start and a non-open stop count against the general 120 a minute, while audio and the open stop do not (ws.ts);
  - 24 MB per open recording, with no cap on connections.
- **Small inaccuracy, UPGRADE.md "Prosody that hangs":** it says that before, the recording "ended as failed and the words were thrown away". That was true only of this branch's own earlier commits.
  - On main, which is what people upgrade from, there was no provider limit and no race. A hung Hume held the dictation until Node's own fetch timeout, or indefinitely if it trickled (read from main's ws.ts; not run).
  - Suggest: "If Hume is still working when the 300 seconds are up, the words are posted without prosody."

## 6. Build, tests, hygiene
- `npm run check` and `npm run build`: pass.
- Full `npx vitest run --maxWorkers=2` (load 8-10): 304 files, 4,981 passed, 2 skipped, 0 failed.
- All 7 commits have author and committer `Bash <339706802+weldbuilder@users.noreply.github.com>`, a subject only, no body or trailers, and no names or emails in the diff.

## 7. Merge notes
- **socket-hardening already contains e8e2775** (merge 48d4936 by the Bash identity). It has the new `finally` abort and `lostSent`, and no `voiceTuning`, `namesOpenRecording` or shared dictation import. A trial merge is a no-op. I did not re-verify that branch beyond this grep.
- **phone-step2 (41209f2, unchanged):**
  - Same 6 conflicting files and the same hunk counts.
  - ws.ts hunk 3 now also contains the new `finally`; take the tip's side.
  - Its voice-recording.ts still has `lostSent`, so finding 8 no longer conflicts there.
  - Its HEAD test block "the frame allowance is sliding, not a fixed window from the first frame" duplicates the restored test. Drop one.
  - The stale references are the same 5 as before: `namesOpenRecording` at voice-recording.ts:195 (was 194), `voiceTuning` in ws.ts:1060 and in ws-voice-dictation-abort.test.ts, and the shared dictation helpers in ws-voice-dictation.test.ts.
  - `tsc` was not re-run after this merge: the disk filled during `npm ci`, and I removed that worktree. The list comes from grep.
  - Phone-step2's dictation path has no prosody call, so B1 does not apply there. Its own `Promise.race` is still the same question as before.

## Not verified in the re-check
- `tsc` on the new phone-step2 merge (disk full).
- The browser flow (finding 1 is untouched by these commits).
- Socket-hardening's own merge beyond a grep.

I removed all re-check worktrees (`vc-voice-tip2`, `-mut2`, `-base2`, `-sh2`, `-p22`). Nothing was committed or pushed.
