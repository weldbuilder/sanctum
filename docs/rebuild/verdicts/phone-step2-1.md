# Verification of bash/phone-step2 (tip 5272b34), pass 1

## Verdict: DO NOT SHIP

The mic does let go: the privacy behaviour passes on the real server. The rooms double-send is fixed in a real rooms page. No skin moved.

There are two blockers:
1. The phone treats an unset voice switch as "off".
2. The spec says each fix needs a test that goes red when the fix is removed, and that is not met for several fixes. The worst case is the mic-lets-go fix itself.

Short status file: /home/user/sanctum/.review/verify-phone-step2-1.md. Evidence: /home/user/sanctum/.review/ps1/

## BLOCKERS

**B1. The phone refuses voice typing whenever `voice.enabled` is unset, though the server and rooms do it.**
- **Cause:** `packages/phone/src/lib/voice-status.ts:15-23` takes setup-status's `voice` item as the switch. That item (`packages/backend/src/services/setup-status.ts:84-88`, 221-222) reports `off` whenever `voice.enabled !== true`. Its key check looks only at the ElevenLabs key; the Groq (speech-to-text) key is not looked at.
- **What was measured** (real server; raw dictation over the socket, then the phone and rooms mic):

| Setup | Server | Phone | Rooms |
|---|---|---|---|
| Groq key only, switch unset | transcribes | "Voice is switched off…", mic never opens | records |
| Both keys, switch unset | transcribes | "switched off" | records |
| No keys | (no key) | "switched off" instead of a missing-key sentence | records, server says not_configured |
| Switch explicitly false | transcribes | "switched off" | records |
| Switch true (Groq key, with or without ElevenLabs) | transcribes | records | records |

- **What she gets with only the speech key:**
  - In rooms, the mic works.
  - On the phone, the mic is marked, and a tap says "Voice is switched off. Switch it on in Sanctum's Settings, on the Channels tab". That toggle's own hint says it is for "Voice notes and read-aloud. Spends text-to-speech credit."
  - Read aloud on the phone is not gated, so it works.
- **Why it blocks:**
  - It goes against the spec's lean: if the switch is made real, only an explicit "off" means off.
  - The phone hides something on its own.
  - The UPGRADE.md and CONFIGURATION.md sentence "the speech key alone turns on voice typing" is false for the phone.
- **Server:** correct. Nothing is gated on `voice.enabled`, and POST /api/tts has no `voice_out` check: it returned 200 with the switch unset and with it false.
- Voice off is honoured straight after sign-in without a reload: the label read "(switched off)".
- Signed out, the page made only `GET /api/auth/check`: no setup-status call and no socket frames.

**B2. Fixes with no test that goes red.**
- **Method:** each mutant was run against the 17 new test files plus the whole phone package (522 tests). 86 mutants were applied.
- **Survivors:**
  - All four mic-lets-go triggers in `components/DictationMic.tsx:42-53`: the `active` effect, visibilitychange, pagehide, and the unmount let-go.
  - The connection-lost release (`DictationMic.tsx:56`).
  - The server-ended release in `aerie/socket.ts:703`.
  - `voice_cancel` being exempt from the frame allowance (`ws.ts:461`).
  - The rooms Composer double-send wiring (`Composer.tsx:590-598`): putting back the old fill-and-submit code still passes.
  - The pop-up (toast): its float measurement, `pointer-events:none`, and the `aria-live` wrapper.
  - The reaction ellipsis classes on `MessageBubble.tsx:1218` and the resize `flushSync` (`:122`).
  - The phone's private-use strip.
  - POST /api/tts calling `limitForSpeech` (`api.ts:2368`).
- **Also:** the shared double-send helper is tested only through the built `@sanctum/shared` package. The mutant survived until I rebuilt that package, then 3 tests went red. A stale build can hide a regression.
- **Killed:** all others. That covers every cleaner rule on both copies, every limit rule, the server dictation, mode, cancel, mime and provider-text checks, the stale-id check, offline, the permission-prompt step, the safe-link checks, the toast clamps, and sign-out discard.

## Non-blocking findings (spec lines not met marked SPEC)

1. **SPEC (lost/offline):** going offline mid-recording after the socket has reconnected once leaves the mic live with "Stop recording" up for 90 s or more, with no sentence (3/3 runs).
   - The heartbeat timed out and called `ws.close()`. The socket sat in CLOSING, and `connectionState` stayed `connected`, which is all that `connectionLostWhileRecording` watches.
   - From a fresh page, the same test released the mic in 0.5 s.
   - Files: `aerie/socket.ts:173-180`, `DictationMic.tsx:56`.
2. **Unsafe voice-note link let through.** `safeAudioUrl` (`lib/audio-safe.ts:15`) accepts `/api/files/%2e%2e/%2e%2e/api/setup-status`. The browser fetched `/api/setup-status` as media.
   - Any same-origin path is accepted, not only `/api/files`.
   - Outside `https://` links are fetched when the message is drawn (`preload="metadata"`), by design.
   - Refused, as they should be: `javascript:` (any case), `data:`, `http:`, `//host`, `/../`, backslashes.
3. **Provider error text reaches the client in rooms (no-mode) recordings.** The client received `error: "Groq Whisper API error 500: {…PROVIDER-SECRET-TEXT…}"` (`ws.ts` `reportVoiceError`). This was there before step 2.
   - Dictation correctly says `Transcription failed` with reason `failed`.
4. **Flood of `voice_cancel`.** 20,000 cancels drew 19,892 `rate_limited` replies, one per frame, and kept the server busy 30 s.
   - Cancel is still counted in the general 120-a-minute limit, so a cancel can be dropped, despite the code comment.
   - Replies to other sockets: none. Dictation words were not sent to the same user's second socket.
5. **`mimeType` is read when a recording's turn comes, not when it was recorded.**
   - A queued mp4 recording was sent to the transcriber as `recording.ogg` after an ogg recording started (`ws.ts:981` vs `1048`/`1067`).
   - Injection attempts were all reduced to safe values: CRLF, long strings, a path, `name="x.php"`, a number.
6. **The phone cleans read-aloud text twice:** `speakableText` on the phone, then `cleanForSpeech` on the server.
   - Real differences from rooms: "`__init__`" is read as "init", "`*args`" as "args", "`[text](url)`" as "text", "`ls *.txt`" as "ls .txt".
   - 27,453 of 400,000 random strings differ from what rooms sends.
   - The 17 spec lines all matched rooms exactly.
7. **Pop-up and voice line placement.**
   - At 390x430 the voice line itself climbs 9 px into the header.
   - The pop-up's scroll window can't be scrolled (`pointer-events:none`).
   - The pop-up covers a message's action tray (shot 09).
   - The voice-off line covers a date chip (shot 06).
   - On the very short screen the pop-up overlaps Stop generating and the voice line, which the spec allows.
8. **Recording dot (inferred, not measured):** the pulse goes down to 0.45 opacity. On light themes the trough is about 1.7:1.
9. **Licence wording on `lib/tts.ts`.** It keeps Aerie's line plus "Modified for Sanctum: same rules as the server", but nothing but that copyright line survives from Aerie's file (242 changed lines). Its body is byte-identical to the Sanctum-only `services/speech-text.ts`.
   - What came from Aerie is the function name and signature and the `\uE000` placeholder technique.
   - Keeping Aerie's line errs toward credit, but it attributes Sanctum's code to Aerie and is inconsistent with the server copy.
   - Better: "Rewritten for Sanctum; replaces Aerie's lib/tts.ts".
10. The `:dropped` placeholder is not implemented; a real `voice_cancel` is used instead (admitted). No late notice came in 70 s after a cancel.

## Pre-existing issues

- **Nested list crash:** a message of 1,000 nested `"* "` markers.
  - Tip: the page crashes ("Page crashed") on load.
  - Control: the page hangs (no UNLOCK after 30 s).
  - The thread is unusable on both sides; not made materially better or worse by this branch.
- `routes/prompts-system.test.ts`: 3 failures on both tip and control (hard link and symlink cases, likely this container).
- **Shuffled order:** seed 101 gives 61 failures and seed 202 gives 54, with identical failure sets on tip and control (tenancy, own-files-net, files-shared, among others). Nothing is new on the tip.
- **Worker RPC timeout** ("Timeout calling onTaskUpdate"):
  - Tip: 1 of 2 plain runs. The failing run took 304 s, with collect 255 s. The rerun took 150 s and was clean apart from prompts-system.
  - Control: 0 of 3 runs.
  - Inferred cause: container load. The new test files take at most about 10 s each (speech-text 9.1 s), and the slowest files were existing ones (surface-decor 87 s on that run).

## Per section, what I ran (all measured on the real server unless noted)

**Setup.**
- User, network and mount namespace with lo only; /etc/hosts sends the provider hosts to 127.0.0.1. Speech services and the model URL were local TLS/HTTP stubs.
- The launcher (`ps1/launch.sh`) refuses to run outside that namespace, with a default route, or outside my worktrees.
- Revien, updates, orchestrator, handoff, discord and local_recall were off.

**1a Dictation.**
- 5 s and 40 s recordings: the words landed in the box, 1 Groq call each, 0 stored, 0 model calls, `mode:dictation`.
- Send stored 1 user message, plus the agent-error row from the fake agent.
- Cancel: 0 Groq, no frames in for 70 s, the next tap records.

**1b The mic lets go: 8/8 pass.**
- Triggers: Back button, browser back, edge swipe, Back then the real Lock control, hidden page, pagehide, leaving to the drawer then Games, leaving while getUserMedia was still pending and resolving it 4 s later.
- After each: one `voice_cancel`, 0 `voice_audio` or `voice_stop` after the trigger, tracks `ended`, box empty, 0 Groq calls, 0 stored.
- Broken build (cancel-on-leave removed): 0/8 pass, with 2–4 audio frames after the trigger and the track still live.
- A real (not auto-accepted) permission prompt cannot be shown in headless Chromium; the delayed getUserMedia above stood in for it.

**1c Server-ended recordings.**
- Idle drop at 60.2 s; too_long at 13.4 s on my own build patched to 200 KB. Right sentence, mic released, 0 audio frames after, the next tap records.
- busy (injected frame) and a socket closed mid-recording: right sentences, mic released.
- Offline: the mic does not open, the line shows, it clears when the connection is back, and a tap at that moment records. See finding 1 for going offline after a reconnect.

**1d Read aloud.** 17 shapes. The phone text equals the rooms text equals the spec list (emphasis, stage directions, 2\*3\*4, 5 \* 3 = 15, labels, bullets, "- 5", "+1", a divider, links including two-line link text, code blocks dropped). One message at a time, Stop works, a failure shows one plain sentence. Rooms has no speaker button on messages of 5 characters or fewer.

**1e Voice notes.** A real voice note made by `/api/internal/tts` plays: paused=false at 1.14 s of 2 s. Unsafe links as in finding 2.

**1f Not set up / voice off.** See B1.

**1g Pop-up placement.**
- 42 placements across 390x844, 360x640 and 390x430; dock and drawer; plain, voice line, reply bar, waiting attachment, Stop generating, Jump to latest, and combinations.
- Never over the header or Back.
- Stop generating was hittable, and a click sent `stop_generation`, in 3 of 3 cases where it showed.
- `aria-live="polite"` was present.
- Overlaps happened only on the 430-tall screen.

**1h Step 1 leftovers.**
- A long reaction name ends in an ellipsis (scrollWidth 594, width 296).
- 159 frames recorded across a live resize: the reaction row never reached the next message. Overlap with the date line was not measured separately.
- NOTICE's Byte-Light line matches Aerie's NOTICE (X-Ray panel, slash-command UI, CSRF protection, PM2 memory, WebSocket stability); only the slash-command UI is claimed.

**1i Message box height.** Identical on control and tip: textarea 48 px and composer 116 px at 390x844; 48 px and 120 px at 1440.

**1j Phone at 1440.** Sanity check only: recording works (shot 10).

**2 Rooms.**
- Tip: 1 user message per dictation in all 4 cases (plain; text typed before comes back; typing during the wait survives; a waiting attachment stays).
- Control: 2 user messages in the attachment case. In the plain cases on control the words were left unsent in the box, because the agent turn had already started.
- Pixel diff: 7 skins × Chat/Home/Settings × 1440 and 390, one seeded database, frozen client clock, plus a tip-vs-tip noise run.
  - The only real differences are the worktree path text in Settings ("ps1-t" vs "ps1-c").
  - The rest is noise of at most 191 px, the same size as tip vs tip.
  - No skin moved.

**3 Server.**
- Dictation is never stored or sent, and its words go only to the recording socket.
- An unknown mode is treated as no mode, and the message is stored.
- One at a time: with 3 queued, the third gets `busy`, and Groq ran one at a time.
- Cancel:
  - Right id: discarded, silent.
  - Wrong, malformed or 65-character id, or a number: ignored, and the recording is transcribed.
  - No id: cancels the open recording.
- Reasons are present on every error: no_audio, no_speech, failed, busy, lost, not_configured.

**4 Read-aloud cleaner.**
- Every regex was read. Each is anchored or a character class; the arithmetic look-behind starts at the star. No quantifier is on a group.
- 31 shapes at 1 MB through cleanForSpeech, limitForSpeech, speakableText, stripMarkdownImages and stripFileBlocks: no RangeError, roughly linear scaling. Worst: speakableText at 405 ms.
- Server and phone cleaners agree on 400,000 strings.
- Around the 100,000 cut: 6,000 cases, 0 words lost, 0 code spoken.
- Live POST /api/tts with 9 MB shapes: 53–200 ms, and a parallel GET took 3–30 ms.
- `speakableText` runs once per bubble (`useMemo`), and a throw means only "no read aloud" for that message (that mutant was killed).

**5 Licence.**
- The 5 newly carried files keep Aerie's first line, and their hashes match Aerie at d33f56d.
- mic-hold, turn-silence and vad-worklet are identical to Aerie; voice-recorder is marked modified.
- The 10 Sanctum-only files have no counterpart in Aerie.
- See finding 9 on lib/tts.ts. The headers test passes.

**6 Tests and suites.**
- `npm run check` and `npm run build` pass on both sides.
- Full suites: tip 3 failed out of 5,568 (prompts-system only), control the same.
- New test files: 20 runs, 20 passed.
- Timing tests under 6 CPU burners: 5 runs, 5 passed.

**7 Hygiene.**
- The branch's 18 own commits, including the 2 merges: author and committer exactly `Bash <339706802+weldbuilder@…>`, one subject line, no body.
- No emails or personal names in the diff; screenshots show Echo and Sam only.
- No package changes against step 1. The test helper is used only in tests.
- The docs are untrue only where B1 says.

**8 Screenshots.** Looked at each; problems are listed in finding 7. Shot 09's toast sits above the reply bar but covers the companion message's tray.

**Zero real calls.**
- Netcheck at start and end: no route, 1.1.1.1 unreachable.
- Stub totals:
  - Groq: 53.
  - ElevenLabs: 80.
  - Model URL: 234 calls, all 503. They came from the Claude Code CLI on each send (`/v1/messages`), plus `/` probes.
  - api.anthropic.com stub: 291 (the CLI's event_logging, eval and mcp-registry calls), all local 503.
  - huggingface.co (embeddings): blocked by DNS.
- Nothing left the namespace.

## Not verified

- A real phone, and a real Lock button pressed while recording (Lock exists only on Home, so leaving Messages cancels first).
- The failed-send row, and indicator contrast across the themes.
- The bubble showing "2\*3\*4" in italics.
- Cross-tenant dictation (tenancy not booted).
- Reaction overlap against the date line.
- The 1440 phone layout beyond recording.

## Incidents

- My first build ran in the main checkout by mistake: my namespace wrapper dropped the working directory, so npm found main's package.json. It rebuilt main's untracked `dist/` and `frontend/build` from main's own source (b35834a). No tracked file changed and `git status` is clean. Fixed before any other step.
- Something outside my control sent SIGTERM to every `boot.mjs` server in the container, mine and other agents', three times. I relaunched mine through a wrapper with a different name (`ps1-run.mjs`).
- The first mutant run hit its time limit. I reset the patched file and ran the rest separately.

## Screenshots

- /home/user/sanctum/.review/ps1/shots/01-mic-idle.png
- /home/user/sanctum/.review/ps1/shots/02-recording.png
- /home/user/sanctum/.review/ps1/shots/03-words-in-box.png
- /home/user/sanctum/.review/ps1/shots/04-read-aloud-playing.png
- /home/user/sanctum/.review/ps1/shots/05-voice-note-playing.png
- /home/user/sanctum/.review/ps1/shots/06-not-set-up-voice-off.png (key set, switch unset)
- /home/user/sanctum/.review/ps1/shots/07-offline-line.png
- /home/user/sanctum/.review/ps1/shots/08-popup-above-stop-generating.png
- /home/user/sanctum/.review/ps1/shots/09-popup-above-reply-bar.png
- /home/user/sanctum/.review/ps1/shots/10-recording-1440.png
- Contact sheet: /home/user/sanctum/.review/ps1/shots/contact-sheet.png

## Cleanup

- All my servers, stubs, burners and the namespace holder are stopped.
- Worktrees ps1-t, ps1-c and ps1-m are removed, with their sanctum.yaml, data and prompts/wakes; scratch data deleted.
- The main checkout's `git status` is clean apart from `.review` (main's untracked build output was regenerated by the incident above).
- Nothing was committed or pushed. Evidence trimmed to 13 MB.
