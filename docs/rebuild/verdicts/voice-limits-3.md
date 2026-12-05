# Verify bash/voice-server-limits (6d856df), round 3

## VERDICT: SHIP (no blocker; B2 is dead)

B2 is dead in the live server. 200 connect/record/close cycles against a provider that never answers kept 3 transcriptions in flight and 72.6 MB external after GC (peak RSS 440 MB). Main and 4abb88b reach 2.1 GB after 20 cycles. The 180 s timeout fired, the provider sockets closed, and the ledger went back to 0/0 with external at 3.9 MB.

The ledger did not leak in 20 failure paths × 100 runs. The streamed multipart upload is byte-identical to main's on a real fetch over TLS and HTTP. Dictation is posted once in a real browser.

The non-blocking findings below are mostly test gaps, one availability trade-off and one sizing sentence.

## BLOCKERS
None.

## Non-blocking findings

**P3-A. One signed-in client can deny dictation to the whole household.** It is better than main, where the same client crashes the app.
- **Code.** The caps are shared by every user: `voice-recording.ts:76-85` `VoiceLedger.admit`, with the refusal at `:175`.
- **Slow or hung provider.** 3 slow recordings hold every slot for up to 180 s each, and the client can renew them indefinitely. Measured (`vl3/recon.log`): with the 3 slots held, 200 of 200 other recordings were refused `busy`, until the timeout.
- **Fast provider** (`vl3/avail.log`; honest client making 20 small dictations, one every 3 s):

  | provider delay | attacker sockets | honest dictations refused |
  |---|---|---|
  | 2 s | 1 | 0 of 20 |
  | 2 s | 2 | 3 of 20 |
  | 2 s | 4 | 5 of 20 |
  | 500 ms | 8 | 6 of 20 |

- **What the refused person gets.** Their audio is dropped, and they are told "Your earlier recordings are still being turned into text" (`voiceSession.ts:188`). That sentence is untrue for someone with no earlier recordings.
- **Main, same attacker:** 20 cycles take it to 2.1 GB RSS (1.38 GB external after GC), with nothing bounding it. Chat dies too. The tip keeps chat alive and memory flat.
- **Suggestion:** a per-user or per-socket share of the 3 slots, and a neutral sentence for a process-wide refusal.

**P3-B. One refused frame now drops the whole recording (`too_fast`).**
- **Code:** `ws.ts:464` → `voice-recording.ts:185`.
- **Measured** (`vl3/sec4.log`, `vl3/reg.log`):
  - A 10 chunks/s recorder is ended at 59.3 s (chunk 601), and all of its audio is dropped.
  - A 9.95 chunks/s recorder on a loaded host (load average 11-13) lost 15.7 min of audio at chunk 9,376 (942 s) after a single refused frame. In pass 2 the same rate, unloaded, had 0 refusals.
  - On 4abb88b the same 3 min at 10/s lost about 30 chunks and still transcribed the rest.
- **Is dropping the kinder choice?** It is truthful (a sentence instead of a misleading idle end 60 s later), and the mic is released. But a partial with gaps used to be posted; now nothing is.
- No shipping client sends faster than 4/s (rooms 250 ms, phone 1,000 ms), so this is not a blocker.

**P3-C. The 180 s sizing sentence is off.** `voice-recording.ts:69-72` and `CONFIGURATION.md:1033` both say "a full 24 MB upload at 1 Mbit/s takes about 190 s ... 180 s covers that". But 24,000,000 B × 8 / 1 Mbit/s = 192 s, which is more than 180 s. On the slowest line it says it is sized for, a full recording always ends `failed`. Either raise the timeout to about 210 s or change the sentence.

**P3-D. Mutants that survived** (`vl3/mutants.log`; 35 mutants, 26 killed):
- **LG8:** the budget compared with `>=` instead of `>`, so exactly 72,000,000 B is refused.
- **LG9:** a recording queued behind its own socket's job is also refused when 3 are running.
- **TO3:** ws.ts does not pass the AbortSignal to `transcribe` (`ws.ts:1051`).
  - The race still releases the ledger, so every test passes.
  - In production, though, the upload would keep running after the timeout, and its audio would stay referenced until the provider answered. The process-wide memory bound would break silently.
  - This is the most important gap.
- **TO4:** the timeout raised to 30 min.
- **SB4 / SB5:** the body joined into a second buffer, or the audio copied. The "one copy" claim is pinned by nothing.
- **DS2:** `setTimeout(submit, 120)` passes, because the Composer test is a source regex (`ws-voice-double-send.test.ts:176` matches `submit\(`). The Composer is still never mounted in a test; my browser runs (section 3) cover it.
- **DS5:** equivalent mutant (a send the helper is never given).
- **Killed:** all 5 of pass 2's survivors (C11, X1, H5, H6, H7), and every other ledger, stream, double-send, `too_fast` and stop-exemption mutant (26 in all).

**P3-E. Process memory is still not bounded by the number of open sockets.** 20 sockets each holding an open 23.99 MB recording: 477.6 MB external after GC (about 23.7 MB per socket), peak RSS 854 MB. The docs now say this plainly ("not a promise about total memory", `CONFIGURATION.md:1033`). Pre-existing and documented.

**P3-F. A stop can still be refused by the general 120-a-minute limit** (`ws.ts:478`). The recording is then left open and ends `idle` 60 s later. Reaching this takes more than 120 non-audio frames a minute.

**P3-G. A refused audio frame gets two replies**, a `too_fast` status and a `rate_limited` error (`vl3/sec4.log`). This is trivial.

**P3-H. The words flash in the box.** During a dictation the box shows the words for about 120-126 ms, then goes back to what it held. The screenshot `vl3/shots/tip-landing-try1.png` caught it mid-landing. It is a visible flicker, by design.

## Pre-existing (same on main)
- **Redirects.** A 307/308 from the provider fails with "fetch failed" on the tip (a stream body cannot be replayed) and on main (detached ArrayBuffer under Node 22.23.5). So it is not a regression.
- **Error bodies.** `voice.ts:140` reads a non-2xx error body of any size. On the tip it is now under the 180 s timeout.
- **Shuffled order.** The whole-suite shuffled runs fail the same tests on main and on the tip: 57 with seed 101 and 51 with seed 202, mostly in tenancy. The failure lists are identical (`vl3/run/shufdiff-*.txt` are empty).
- **Composer on main.** After Home → Chat, main posts each dictation twice (8 dictations: 16 stored, 7 `stop_generation`). After a direct load, main leaves the transcript in the box and throws away the draft that was typed there. And main sends a waiting attachment along with the duplicate post.

## What I ran, with numbers

**Setup.**
- A loopback-only namespace (`unshare -Urnm`, lo up, `/etc/hosts` bind-mounted).
- `vl3/guard.sh` refuses unless the namespace is mine with no route. `launch.sh` refuses outside it and outside my `vl3-*` worktrees. `nsx.sh` enters with a clean environment, with no proxy and no `ANTHROPIC_*` variables.
- Servers ran under the entry file `packages/backend/vl3srv-boot.mjs` with `--unhandled-rejections=strict` and an inspector. The shim exposed `voiceLedger` (the same module instance the server uses) with no source change.
- Stubs (`vl3/vl3stubs.mjs`):
  - Groq over TLS on 443 with a throwaway CA, and the same Groq stub over plain HTTP on 23819. It parses strictly with busboy and supports status, destroy, redirect and slow-read modes.
  - The model URL is a 503 stub on 23817.
  - Revien, updates, orchestrator and handoff were off.
- Netcheck at start (00:56Z) and end (02:25Z): 1.1.1.1 "Network is unreachable", example.com does not resolve, 0 routes, lo only (`vl3/netcheck-*.txt`).
- Stub counts since the last reset (`vl3/stub-final.txt`): groq 4, api.anthropic.com 59 (all 503), model 43 (all 503), every one local. Counters were reset per probe; every Groq and model call in the session went to the stubs.
- No unhandled rejection or uncaught exception in any server log.

**1. B2 live** (`vl3/recon.log`, `par.log`, `leak.log`, `avail.log`)

Reconnect loop, raw ws client, one socket at a time doing connect, one 23,999,976 B recording, stop, close (Groq delay 600 s unless noted):

| server | cycles | in flight | peak RSS | external after GC |
|---|---|---|---|---|
| tip | 40 | 3 (37 `busy`) | 438 MB | 72.6 MB |
| tip | +200 | 3 (200 `busy`) | 440 MB | 72.6 MB |
| tip, after the 180 s timeout | — | 0 | RSS 226 MB | 3.9 MB, ledger 0/0 |
| main (Groq 120 s) | 20 | 20 | 2,108 MB | 1,378 MB |
| 4abb88b (Groq 120 s) | 20 | 20 | 2,125 MB | 1,377 MB |

Memory per in-flight transcription:

| in flight | build | external after GC | peak RSS |
|---|---|---|---|
| 1 | tip | +22.9 MB (one copy) | +80 MB |
| 3 | tip | +68.7 MB | +201 MB |
| 1 | 4abb88b | +68.7 MB (three copies) | — |

"Bounded for the whole process": transcription is bounded at about 73 MB external after GC and 440 MB peak RSS, demonstrated. Open recordings add about 24 MB per open socket (P3-E).

Parallel sockets: 20 sockets each stopping a full recording in the same tick gave 3 `processing` and 17 `busy`, with the ledger at 71,999,928 B and 3 running. Stop-then-close keeps its job counted until it ends. Close without stop admits nothing.

Leak hunt on a probe build (the tip's dist with only the timeout changed to 1.5 s). 20 scenarios × 100 runs each, and every one ended with the ledger exactly {held 0, running 0}:
- the timeout, alone and on a closed socket;
- provider 401, 413, 429 and 500;
- the provider closing mid-upload, or after the upload with no response;
- a non-JSON answer; a TypeError in the job (`{"text":5}`); an empty transcript;
- a successful dictation with the agent turn getting 503;
- the socket destroyed right after stop; a ws protocol error after stop and mid-upload;
- a queued recording then close; a third refused `busy`, then the queue running; both queued recordings timing out;
- the server ending the open recording while another is queued.

No provider text in any client frame.

**2. Real fetch, multipart**
- **Live, tip vs main through the TLS stub with busboy** (`vl3/sec2-multipart.log`):
  - The parts are identical: `file` (filename `recording.webm`, `audio/webm`), `model=whisper-large-v3-turbo`, `language=en`.
  - The audio md5 matches at 10,240 B, 1,048,576 B and 23,560,000 B.
  - Content-Length is exact: 10,679, 1,049,015 and 23,560,439. There is no `transfer-encoding`.
  - The raw 10 KB bodies are byte-identical once the boundary is normalised.
- **Standalone `VoiceService.transcribe` on Node 22.23.5's own fetch**, with `--unhandled-rejections=strict`, over HTTPS and HTTP (`vl3/sec2-svc.log`):
  - 401, 413, 429 and 500 each throw an Error that carries the body. The client gets only `reason: 'failed'` (P3 leak runs; in the browser, on 4abb88b, the frame carried the SECRET string, and on the tip it does not).
  - 307 and 308: "fetch failed", the same as main.
  - The provider closing mid-upload: EPIPE or ECONNRESET.
  - No response: UND_ERR_SOCKET.
  - Abort mid-upload: AbortError, and the stub saw the socket close at 4.6 MB.
  - Abort while waiting for the answer: AbortError, and the stub saw the client give up.
  - A slow reader completes 2 MB in 23-31 s.
  - `duplex: 'half'` works. No unhandled rejection.
- **Live, the 180 s timeout:** 3 times, "Transcription timed out" in the server log, the stub's connections closed, memory freed.

**3. Browser** (Chromium 1243 with a fake mic; `vl3/browser.log`, `vl3/shots/`)

8 dictations each (Groq 300 ms, model 503):

| server / path | stored user messages | client `message` frames | `stop_generation` | agent turns (stream_start) |
|---|---|---|---|---|
| tip, direct /chat | 8 | 0 | 0 | 8 |
| tip, Home → Chat | 8 | 0 | 0 | 8 |
| 4abb88b, direct | 8 | 0 | 0 | 8 (box left holding the transcript) |
| 4abb88b, Home → Chat | 16 | 8 | 7 | 16 |
| main, direct | 8 | 0 | 0 | 8 (box left holding the transcript) |
| main, Home → Chat | 16 | 8 | 7 | 16 |

- **Typed draft.** With "draft words" in the box, the words show for 126 ms and the box returns to "draft words". 1 message stored. On 4abb88b the box is cleared and the words are sent twice. On main the draft is replaced by the transcript.
- **Waiting attachment.** The chip stays in the box and 1 message is stored. On 4abb88b and main the chip is sent with a duplicate.
- **Typing during the pause.** Typing " typed" during the 120 ms pause gives "pre typed", as `boxAfterDictation` designs.
- **Composer at rest.** 0 differing pixels against main in 7 rooms at 390 and 1440 wide (`vl3/pixels.log`).
- **Byte-identical, as claimed.** `Composer.tsx` and `dictation-box.ts` show no diff against origin/bash/phone-step2, both its earlier head 5e0a753 and its current head 6818019. Against a289709 the only difference is the import of `@sanctum/shared` instead of `./dictationBox`.

**4. `too_fast`, `failed`, and stops**
- **3 min at 10 chunks/s** (±30 ms jitter): `too_fast` at 59.3 s (chunk 601). The partial audio is dropped (P3-B). The 1,216 frames after that got 10 replies, no `lost`. On 4abb88b: 30 refused and the rest transcribed.
- **In the browser, a `too_fast` status for the current id:** the notice shows "That recording was arriving faster than it could be taken in, so it was stopped. Tap the mic to try again.", the mic is released (0 live tracks), and the button is usable.
- **Provider 500 with a secret-looking body:** the notice "That recording could not be turned into text. Tap the mic to try again." No provider text appears in any received frame on the tip. On 4abb88b the frame carried it.
- **The 601st voice frame:** `too_fast` and `rate_limited`.
- **Allowance exactly spent** (start plus 599 audio), then stop: transcribed (599,439 B). On 4abb88b the stop was refused.
- **40,000 stops on one socket:** 1 reply per frame (120 `lost`, 39,880 `rate_limited`), 0.19 s of server CPU, RSS flat. 4abb88b behaves the same. No amplification.

**5. Tests**
- Full suite on the tip, default order: 302 files, 4,979 passed, 2 skipped. The builder's totals are reproduced. Main: 294 files, 4,860 passed.
- Shuffled order, seeds 101 and 202: the same failure sets on the tip and main (Pre-existing).
- Frontend with `--no-isolate`, default order and seeds 7, 44 and 1234: 46 files, 535 of 535 each. Pass 2's N-F is fixed.
- The 8 new or changed voice test files: 30 of 30 pass unloaded, and 10 of 10 with 6 busy loops on 4 CPUs (`vl3/flaky.log`).
- Mutants: P3-D.

**6. Regressions, live on the tip** (`vl3/reg.log`)

| check | result |
|---|---|
| 45 s at 4 chunks/s (181 chunks, 4.0 MB) | complete, md5 match, 0 refused |
| 5 min (1,200 chunks, 20.4 MB) | md5 match, 0 refused |
| 25 min at 4 chunks/s (6,000 chunks, 22.8 MB) | complete, md5 match, 0 refused |
| idle | ended `idle` after 60,002 ms; a late chunk and stop got no reply |
| byte cap | `too_long`, 0 Groq calls |
| duration cap | `too_long` on the chunk at 1,801.4 s |
| flood: 100,000 × 20 KB | RSS 528 → 528 MB; 1 `too_fast`, the rest `rate_limited` |
| ids | an unknown id gets one `lost`; okA transcribed with exactly its 3,000 B |
| closed socket | its transcription is posted after close; another socket saw "after close 1" |

The chunk cap was not re-proven live:
- At 9.95 chunks/s on the loaded host the recording was ended `too_fast` first (P3-B).
- At 8 chunks/s my run stopped at 8,800 chunks (1,100 s), with 0 refused.
- The code is unchanged since pass 2, which proved the chunk cap live.

In the browser:
- **Server-side cut mid-recording:** within 300 ms, the `lost` sentence, the mic released, 0 voice frames after the cut. Reconnected after 2.8 s; the next dictation completed and the notice cleared.
- **Two dictations with a 5 s transcription:** both stored, in order, and the mic was usable again 6.5 s after each stop.

**7. Whole branch**
- **Scope.** The diff 4abb88b..6d856df touches 20 files, all as claimed. No CSS, theme or skins. `routes/api.ts` is unchanged against 4abb88b and against main, so POST /tts has no new gate.
- **Build.** `npm run check` exit 0; `npm run build` exit 0.
- **Hygiene.**
  - All 8 commits have author and committer `Bash <339706802+weldbuilder@users.noreply.github.com>`.
  - Each has one subject line and no body, and there are no "cherry picked" or Co-Authored-By lines.
  - No email addresses in the added lines, and no names other than Echo and Sam.
- **Docs**, checked sentence by sentence:
  - True: the stop exemption and the general limit, `too_fast`, "a waiting recording is dropped on close", 3 transcriptions and 72 MB, `failed` after 180 s, "posted after close", the 32-id memory, "posted once".
  - "About 94 MB extra, now about 24 MB" is the builder's standalone figure. Live I measured 68.7 MB → 22.9 MB external after GC per in-flight transcription.
  - The 190 s / 180 s arithmetic: P3-C.
- **Merge sanity** (files only):
  - origin/bash/phone-step2 (6818019), origin/bash/hardening (f89b89a), origin/bash/notice-spacing (158f814) and origin/main: clean.
  - bash/phone-layout (2eff063): conflicts in `UPGRADE.md` and `packages/shared/src/index.ts`. Both are trivial: each side adds a line in the same place, here `export * from './dictation-box.js'` against `export * from './ui.js'`.

## Measured versus inferred
- Measured: everything above.
- Inferred:
  - The production effect of TO3 (an un-aborted upload keeps its audio alive). I read it from the code; the standalone abort tests show the signal is what closes the socket.
  - That realistic Groq latency is "fast". The availability figures used delays of 0.5-2 s.

## Not verified
- Real Groq latency and HTTP/2 behaviour.
- Hume prosody together with the timeout (no Hume key).
- Safari or mp4 recorders.
- A live chunk-cap hit this round.
- A heap snapshot naming each buffer.
- Aerie phone mode.

## Cleanup
- Killed only my own PIDs: servers 31275, 31277 and 31279, stubs 27935, my proxy, the namespace holder 29990, my shuffle and vitest children, and the busy loops (by the script that started them).
- Removed worktrees vl3-t, vl3-p, vl3-m, vl3-x, vl3-mt and vl3-mu, with their sanctum.yaml, data, prompts/wakes and boot shim.
- Deleted the throwaway CA key, leaf key and serial.
- Nothing committed or pushed. The main checkout is unchanged apart from `.review`.
- Evidence: `.review/vl3/` (3.5 MB: logs, probes, harness, shots).
