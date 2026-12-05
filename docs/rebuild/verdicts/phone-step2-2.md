# Verification of bash/phone-step2 (tip ed57c78), pass 2

STATUS: COMPLETE except where "NOT verified" says so. Evidence: /home/user/sanctum/.review/ps2/ (launcher, stubs, probes, logs, shots).
Control: bash/phone-layout 2eff063 (ps2-c); pass-1 tip 5272b34 (ps2-p, not needed in the end); mutant worktree ps2-m.

## Verdict: DO NOT SHIP (one blocker-class finding, see B-new-1; owner may downgrade it)

Pass 1's two blockers are fixed:
- B1 fixed: the full 12-cell table matches the spec lean (only an explicit `voice.enabled: false` turns the phone mic off; unset follows the Groq key; the server stays ungated; POST /api/tts has no consent check).
- B2 mostly fixed: every mic-lets-go trigger, the offline handler, the server-ended release, the cancel-before-limiters, the shared-helper source alias, the private-use strip, limitForSpeech in the route and the Composer wiring are now killed by tests. 14 of 57 new round-2 mutants survive (list below), so "each fix has a test that goes red" is still not met for some fixes.

## BLOCKERS

**B-new-1. The new 4-second liveness check throws away healthy dictations.** It is frequent on a slow but alive line, and it is certain when the browser reports offline on a working local connection.
- **Code:** `packages/phone/src/components/DictationMic.tsx:67-76`, together with `aerie/socket.ts:893-899` (proveAliveOrReconnect: a 3 s pong deadline, then `connectionState: 'reconnecting'`).
- **What happens:** every 4 s, a recording either ends at once if `navigator.onLine === false`, or must get a pong within 3 s. If it misses, the mic is released and the words are thrown away with "The connection dropped, so this recording was not kept."
- **Measured on the real server** (Chromium, my TCP proxy adds delay per direction; ps2/f1.log):
  - Round trip 3.0 s or 6.0 s: every recording killed at the first check (4.55 s after the trigger, about 7 s into the recording).
  - Round trip 2.4 s with 5% 1-second spikes (a stand-in for loss): killed at 20.6 s.
  - Round trip 1.5 s and 2.0 s with spikes: survived 30 s.
  - Uplink at 32 or 64 kbit/s: killed at 4.6 s and 8.7 s. Below the audio rate, so the line could not carry it anyway.
  - Uplink at 200 or 320 kbit/s: survived 40 s. The phone records opus at about 125 kbit/s, about 167 kbit/s on the wire.
  - A browser whose `navigator.onLine` is false while the socket is fine (a browser on a machine with only loopback, as in my namespace): every recording killed at 4 s (shots/f1-onLine-false-kills.png). Before round 2 the same setup recorded 5 s and 40 s fine (pass 1).
  - Busy main thread (3.5 s blocks every 5 s; 1.5 s every 2 s; CPU throttle 20x): no false kill in 40 s.
  - A 30 s main-thread stall: no false kill.
  - A 20-minute recording on a healthy line: not killed, and the words landed (ps2/long20.log).
- **Why it is blocker-class:** the brief's rule is that a frequent false "connection dropped" which throws dictation away is a blocker. On a phone on poor cellular or a relayed Tailscale path, a 3 s round trip happens. The previous detector (the 30 s heartbeat) allowed 5 s.
- **On a normal home network it does not trigger**, so the owner may grade this a non-blocking finding.
- **Suggested fix:** treat `navigator.onLine === false` as a reason to probe, not to kill, and make the deadline at least the heartbeat's 5 s, or require two missed probes.

## Non-blocking findings

1. **Read aloud on the phone speaks code when a code block crosses character 20,000.**
   - **Cause:** `lib/read-aloud-player.ts:50` cuts the RAW text at `MAX_SENT_FOR_SPEECH`. The server's cleaner then sees an unclosed fence and keeps its contents.
   - **Measured:** a seeded message ("Here is the file:" + a 55 KB fenced block + a summary). The ElevenLabs stub received "Here is the file:\njs\nconst secretValue0 = computeSomething(0);…" from the phone. Rooms sent "Here is the file:\nAnd that is the summary you asked for." (ps2/p1d-tip.txt row ra-cap; ps2/fuzz/cap.mjs).
   - Violates the spec's "Code blocks are not read".
   - Rooms has no such cap and only cuts at 100,000 with the fence rule.
   - A long prose message is not affected, because the server speaks at most 5,000 cleaned characters anyway.
2. **A survivor that matters for the finding-1 fix:** removing `setState({connectionState:'reconnecting'})` from proveAliveOrReconnect's 3 s timeout (`socket.ts:896`) passes all tests.
   - In practice, the next 4 s tick calls `connect()` on the CLOSING socket, which sets 'disconnected'. So release would come about 4 s later, not never (inferred from the code, not run).
3. **Mutant survivors (round 2 code; ps2/mutants.log):**
   - The float-reserve wiring:
     - App.tsx `paddingBottom` var.
     - ErrorToast set and clear of the 'toast' reserve.
     - DictationMic's 'voice' reserve, max-height and lineRoom.
   - `safeAudioUrl` with `/c/[^/]{1,64}`: an encoded companion segment would be accepted.
   - The posted (rooms) path reading the mime at turn time (`ws.ts`, non-dictation transcribe).
   - MessageBubble no longer using `readMessage`. The textToSend fix's only call site is unpinned.
   - Both CSS mutants of the recording dot (fade restored; scale to 0):
     - `lib/rec-dot.test.ts:6` has a regex that captures only the first keyframe ("0%, 100% { transform: scale(1); "). The 50% step it is meant to guard is never read.
     - It is a text match that misses its own target.
   - The setup-status `voice` item semantics (`value !== false`): the "voice item rooms read is unchanged" claim has no pin.
   - The bubble's `watchResize` call. The builder admitted this one.
   - An equivalent survivor: the leftover `&& msgType !== 'voice_cancel'` in the frame-limiter condition is dead code, because cancel returns earlier.
4. **safeAudioUrl accepts sibling routes and trailing-dot ids:**
   - `/api/files/recent`, `/api/files/places`, `/api/files/browse`, `/api/files/raw` and `/api/files/<uuid>.`.
   - Measured: a stored voice note with url `/api/files/recent` drew an `<audio>` and the browser fetched `GET /api/files/recent` as media on draw (ps2/p5vn.log).
   - Same-origin, read-only, and the response is not readable by the page, so the impact is low. But it is not "only this house's own stored files". A UUID-shaped id would close it.
   - Refused, as they should be (fuzz/audiourl.mjs, p5vn.log): `%2e%2e`, unicode and fullwidth dots and slashes, `/x/../y`, upper case, `?`/`#`, CR/LF, `%00`, 5,000-character ids, `//host`, `https:`, `javascript:`, `data:`, backslashes, and `/c/../`.
   - Every URL shape the server produces plays: `/api/files/<uuid>` and `/c/<tenant>/api/files/<uuid>` (`services/files.ts:107,170`, `tenancy/house.ts:102`, tenant id `^[a-z0-9][a-z0-9-]{0,31}$`). A real voice note played: paused=false at 1.14 s of 2 s.
5. **Voice switch in Settings is slow to reach the phone.** It takes effect on the phone only after a server restart AND a phone reload.
   - `PUT /api/preferences` writes the yaml, but setup-status keeps answering from the boot-time config (measured: toggled on, then off, and voice_typing stayed 'unset' until restart).
   - After the restart it is 'off' (explicit). So after an on-then-off toggle, 'unset' is NOT distinguishable, which is by design.
   - The phone reads setup-status once per sign-in (`lib/voice-status.ts:62-75`).
   - The off sentence says "Switch it on in Sanctum's Settings, on the Channels tab". It does not say to restart, and that toggle's hint is "Voice notes and read-aloud. Spends text-to-speech credit."
   - A Settings save that carries `voice.enabled:false` while it is unset writes nothing ("Nothing to save"), so an unrelated save does not switch voice typing off. Measured.
6. **Docs and comments that are not true:**
   - `docs/CONFIGURATION.md:1046` (Groq row: "`voice.enabled: true`, then `GROQ_API_KEY`") and :1055-1058 ("setting `voice.enabled: true` turns the feature on") contradict :1071 and UPGRADE.md:381 ("the speech key alone turns on voice typing").
   - `services/setup-status.ts:40` says the switch can be set by ".env". `voice.enabled` has no env mapping (`settings/registry.ts:142`).
   - `lib/voice-status.ts:1` still says it reads "its `voice` item"; it now reads `voice_typing`.
   - CONFIGURATION.md's setup-status section (:775-777) still documents only `{ items }`.
   - CONFIGURATION.md's reason list omits `too_fast` (from the merged branch).
7. **Licence on phone `lib/tts.ts`.** A token diff against Aerie's file (d33f56d) finds no rule kept.
   - About 147 of 908 Aerie tokens survive in runs of 8 or more. Nearly all are generic `out = out.replace(` / `.replace(/[ \t]+/g, ' ')` chains and the `cleanForTTS(text: string` signature.
   - One expression is identical: the placeholder restore `out.replace(/(\d+)/g, (` (Aerie :91, Sanctum :156), which is the "technique" the header credits.
   - Honest reading: a rewrite. NOTICE credits the name and technique, which honours Aerie's NOTICE request in spirit.
   - But Aerie's first line says "Porting code from here? Keep this line", and one line of expression is carried. The conservative choice is to keep Aerie's line with "Rewritten for Sanctum". This is the owner's call; low risk either way.
   - carried.json: 198 carried + sanctumOnly cover every file under src/ (no unlisted, no missing). The 111 that can be checked against my Aerie copy (d33f56d) match. The other 87 are hashed against cef48de, which is not in the local Aerie clone (1 commit), so those cannot be checked here. Round 2 changed none of them (diff: only lib/tts.ts removed from carried).
8. **Server keeps transcribing after a stop even if the phone leaves.**
   - Back or hide while "Turning your words into text" is up: the words are correctly dropped (box empty, measured twice).
   - But the server still sends the audio to the speech service and returns the words. A cancel after stop, or for a recording waiting its turn, is ignored by design (ps2/p4cancel.log).
   - The spec's "nothing reaches the speech service" is about leaving while recording, which passes. Reported for the owner.
9. **Read-aloud phone vs rooms, residual differences:**
   - 528 of 300,000 random strings (0.18%) differ. All come from the phone trimming a leading CR or trailing blank before sending: a bullet marker or stray "#" spoken or not.
   - Matches in substance. Was 27,453 of 400,000 in pass 1.

## Pre-existing issues (report only)

- **Raw agent errors are shown to the person.**
  - A failed agent turn is stored and shown as a companion message "[Agent error: Claude Code process exited with code 1]".
  - It appears in the phone and in rooms (builder shots 08, 09, 10; my rooms screenshots).
  - It is the server's normal failure path (any CLI exit), so a person sees it in normal failures, not only on this stubbed server. It is not introduced by this branch: it is in step-1 control's database rendering too.
- **The custom theme with no custom colours** draws the whole composer black on black (icons, timer and dot invisible: shots/dot-custom-dark.png). A theme state, not the dot.
- From pass 1, not re-run: the nested-list crash, prompts-system hard-link failures, and the shuffled-order failure sets.

## Spec lines not met
- "Each fix has a test that goes red when the fix is removed": not met for the survivors in finding 3 (and the rec-dot test is a text match that misses).
- "Code blocks are not read": not met on the phone for blocks crossing 20,000 (finding 1).
- "Connection dropped" is now also shown for connections that did not drop (B-new-1).
- Docs truthful: CONFIGURATION.md contradicts itself (finding 6).

## Per section: what I ran

**Setup and safety.**
- A loopback-only user+net+mount namespace (`unshare -Urnm`, lo only, /etc/hosts sending the provider hosts to 127.0.0.1, a throwaway CA).
- Every server was launched through `ps2/launch.sh` via `ps2/ns`. Both refuse to run outside the namespace, with a route, or outside `/home/user/sanctum-wt/ps2-*`.
- The server wrapper is named `ps2-srv-wrap.mjs`.
- Netcheck at start (ps2/netcheck-start.txt) and end: no route, 1.1.1.1 and example.com unreachable.
- Builds asserted `pwd` (ps2/build.sh).

**1. Privacy, real server, real browser.**
- 8 triggers on tip: 8/8 pass. Each gave one voice_cancel, 0 audio or stop after, tracks ended, box empty, 0 Groq, 0 stored.
- Broken build (all four let-go hooks removed): 0/8. Audio frames were sent after the trigger in every case; the tracks ended only because the 4 s onLine check killed them in my namespace.
- Finding-1 cases, mic released after the trigger (sentence "The connection dropped…", 0 Groq, 4 audio frames into the dead socket):

| Case | Released after |
|---|---|
| (a) silent iptables DROP after a reconnect | 4.56 s |
| (b) silent DROP, fresh page | 4.56 s |
| (c) CDP offline (event fired, offlineEvents=1) | 0.013 s |
| (d) pongs swallowed | 4.56 s |
| (e) server SIGSTOP | 4.56 s |
| proxy black hole | 4.56 s |

- (f) Page frozen: CDP `Page.setWebLifecycleState frozen` does NOT freeze a visible page (a timer kept running: 30 ticks in 3 s). A hidden page triggers the visibility let-go instead.
- As a substitute, a 30 s main-thread stall: the recording survived and was visible afterwards.
- No case left the mic live over 10 s without a control or sentence.
- False-kill results are in B-new-1.
- Rooms: no frontend voice code changed in round 2's own commits (`git diff 3ad2caa..HEAD -- packages/frontend` is empty). The rooms behaviour checks are in section 5.

**2. B1 table** (ps2/b1.log, shots/b1-*.png). For the 12 cells (switch off/unset/on × Groq key × ElevenLabs key):

| Setup | voice_typing | Phone | Rooms | Server |
|---|---|---|---|---|
| Switch off, any keys | `{switch:'off'}` | marker + "Voice is switched off…", no recording | records | dictation transcribes with a Groq key; not_configured without |
| Unset or on, Groq key present | `{switch:'unset' or 'on', speechKey:true}` | records, words land | records | transcribes |
| Unset or on, Groq key absent | `{switch:'unset' or 'on', speechKey:false}` | marker + "Voice typing needs a speech key. Add GROQ_API_KEY…" | records (server answers not_configured) | not_configured |

- POST /api/tts: 200 whenever the ElevenLabs key is present, including switch off and unset; 503 without the key. No consent check.
- The `voice` item is unchanged (e.g. unset with keys: "off: Voice has its keys but is switched off").
- Signed out: only `GET /api/auth/check`, 0 socket frames.
- Voice off after sign-in without a reload: "Voice typing (switched off)" with marker (ps2/p1f-auth.log).
- Readers of setup-status: rooms `store/setupStatus.ts` reads `items` only; the phone reads `voice_typing`; no script reads it. The new field breaks no consumer.
- Where GROQ_API_KEY goes:
  - The app reads it from the environment (`voice.ts:34`, `setup-status.ts:202,231`).
  - Docker: `.env` next to the compose file (env_file) or `/data/config/.env`, which is linked as /app/.env (`docker-entrypoint.sh:28`).
  - The installer and wizard do not ask for it (no GROQ in scripts/setup*). Settings has no field for it.
  - So ".env and restart" is true for every install type.
- Tenancy: the phone is refused for households, so tenancy does not change the answer (not booted).

**3. Mutants.**
- Pass 1's list: 70 entries. 61 killed, 1 equivalent survivor. 8 no longer apply because the code they patched was replaced; round-2 mutants cover them.
- 57 new round-2 mutants: 43 killed, 14 survived (finding 3).
- Phone mutants ran against the whole phone package (417 tests); server and frontend mutants against 13 voice test files (195 tests).
- Hook runtime: it runs real hooks over the real store and recorder, refuses to click disabled controls, and runs cleanups on unmount. It treats useLayoutEffect as useEffect (no ordering) and has no StrictMode double mount.
- main.tsx wraps the app in StrictMode. That has no effect in the production build.
- Under a dev double mount, the let-go effect's cleanup runs `cancelVoiceRecording()` with nothing recording, and voice-status `start()` re-subscribes without refetching. Harmless, inferred by reading; the dev build was not run.
- `vitest --no-isolate packages/phone` on tip: 71 files, 417 passed. The 'react' mock does not leak there.
- Repo-wide `--no-isolate` and shuffled seeds: see section 6.

**4. Findings 2-9 by attack.** safeAudioUrl, cancel, mime, read aloud and licence are covered above.
- Cancel flood: 20,000 cancels gave 0 replies, health check max 41 ms (median 3), and the real cancel afterwards was honoured.
- After hitting the general 120/min limit (23 rate_limited replies), the cancel was still honoured.
- Another socket's cancel: ignored, the owner's words arrived, 0 replies to the other socket.
- Cancel then stop: 0 Groq. Stop then cancel: transcribed.
- Mime queue: an mp4 recording waiting behind a webm one, while an ogg one started, was sent as recording.m4a / audio/mp4.
- Posted path with provider 500: "Transcription failed", no provider text.
- Read-aloud differential: 300,000 strings, phone cleaner equal to server cleaner on every one.
- Float reserve (ps2/fr.log, 26 placements):
  - A bottomed list stayed bottomed (gap 0) in every non-short case.
  - The reserve was 40 px for the pop-up and 97 px with the voice line, and was removed when the pop-up went (it stayed at 57 px while the voice line stayed).
  - At 390x430 the pop-up overlapped the last message under the header, which the spec allows.
  - "Scrolled-up reader does not jump" was NOT validly measured: my scroll-up was undone before measuring.
  - Stop generating states were not reached; see section 7.
- Recording dot (ps2/dot.log):
  - 88 combinations measured from pixels at the frozen smallest scale (0.74 after easing, about 5.9 CSS px), device scale 3: the dot's centre pixel against the worst pixel 5 px around it.
  - The legacy ids migrate, so 54 distinct applied themes.
  - Minimum 7.27:1 (pal-rosepine light). All 3:1 or better except "custom" dark with no colours, which is pre-existing.

**5. Regression, real server.**
- Dictation 5 s and 40 s: words in the box, 1 Groq call each, 0 stored, 0 model calls, `mode:dictation`. Sending stores 1 user message (plus the agent-error row).
- Cancel: no frames in for 70 s, 0 Groq, and the next tap records.
- Server-ended (right sentence, tracks ended, next tap records):
  - Idle: 60.3 s.
  - Busy: real, with 3 transcriptions in flight in the process.
  - Failed: provider 500, no provider text on the page.
  - no_speech.
  - too_fast: injected, 0 voice frames after.
  - Socket closed.
  - too_long: NOT re-run (pass 1 measured it; its code is unchanged).
- Read aloud: the 17 spec lines are identical, phone vs rooms, at the speech stub; the cap case differs (finding 1).
- Voice note plays.
- Rooms double-send, direct /chat and via Home then Chat: 1 user message per dictation in all 4 cases; typed text came back; typing during the pause survived; the attachment chip stayed.
- Message box height, tip vs step 1: textarea 48 / wrap 116 at 390x844 and 48 / 120 at 1440. Unchanged.
- Rooms pixel diff:
  - Setup: 7 skins × Chat/Home/Settings × 1440x900 and 390x844, one database copied from tip to control, frozen clock (ps2/pxcmp*.log).
  - Tip vs control: 15 of 42 pairs differ. Settings 1440: worktree path text only ("ps2-t" vs "ps2-c", re-wrapped; shots/crop-*-ember-settings.png).
  - Hedgewitch 1440 Chat: 52-58 px at x=40-42, in the menu's wood texture column. Control vs control also differs there (6 px); 6x zoom looks identical (shots/hw-menu-zoom-tip-vs-ctl.png); no theme, skin, CSS or asset file differs from step 1.
  - The rest equals the tip-vs-tip and control-vs-control noise.
  - No skin moved.

**6. Suites and hygiene.**
- Full `npx vitest run` on tip (prompts/wakes moved aside): **402 files passed, 5,654 tests passed, 2 skipped, 208 s**. No worker RPC timeout, no prompts-system failures. This matches the builder's totals.
- New test files in that run: DictationMic 266 ms, socket-voice 55 ms, ErrorToast 24 ms, reaction-cell 8 ms, message-tray 4 ms, resize-watch 3 ms, tts 864 ms, tts-text 138 ms, ws-voice-dictation 2.4 s, float-reserve 2 ms, rec-dot 7 ms, VoiceNotePlayer 222 ms, setup-status-voice-typing 2.0 s.
- `--no-isolate`, repo-wide, on tip: 338 of 402 files failed (535 tests). The repo suite as a whole does not run without isolation, so it says nothing about the 'react' mock specifically.
  - The phone package alone under `--no-isolate`: 71/71 files, 417/417 tests.
  - The control `--no-isolate` and both shuffled seeds on tip and control were NOT completed: at 03:35Z every worktree under /home/user/sanctum-wt (mine, the builder's phone-step2, other agents') was deleted and pruned by something outside my control mid-run (ps2/incidents.txt). An `npx` in the vanished control dir then tried registry.npmjs.org, which fails to the local stub inside my namespace, so nothing left.
- `npm run check` was NOT run (lost with the worktrees). `npm run build` passed on tip and on step 1 (ps2/build-t.log, build-c.log), and on the broken mutant build.
- New files 20x and under CPU load: NOT run.
- Commits: 14 own commits plus the merge 3ad2caa (15 counting it). All 23 commits since 5272b34 have author = committer = `Bash <339706802+weldbuilder@users.noreply.github.com>`, one subject line, no body.
- The merge contains only conflict resolutions (`git show --remerge-diff`): voice-recording.ts and its test, ws.ts, shared index.ts and protocol.ts, each a union of both sides.
- No emails in the diff; names are Echo and Sam only.
- No package.json or lockfile change.

**7. Screenshots.**
- I tried to make a real generating state for shot 08:
  - My stub got a well-formed slow SSE answer and a 200 on "/".
  - But the Claude Code CLI exits with code 1 before it calls /v1/messages (only "/" was hit).
  - So shot 08 was NOT retaken, and Stop-generating tappability under the pop-up was not re-measured (pass 1: 3/3).
- Builder screenshots: Echo and Sam only.

## Zero real calls
- Every server and browser ran in the loopback namespace. The model URL went to the local stub. Orchestrator, handoff, revien, updates and discord were off.
- Stub totals up to the stub restart (ps2/stub-counts-1.txt):
  - api.groq.com 33 (34 including my one TLS test).
  - api.elevenlabs.io 42.
  - api.anthropic.com 108: the CLI's event_logging, eval and mcp-registry calls, all answered 503 locally.
  - Model URL 85 (`/` and `/v1/messages?beta=true`, all 503).
  - Totals after the stub restart (ps2/stub-counts-2.txt): groq 8, elevenlabs 1, api.anthropic.com 45, model URL 35. Every one was answered locally.
- Grand totals: Groq 41, ElevenLabs 43, api.anthropic.com 153, model URL 120 (`/` and `/v1/messages?beta=true`).
- Netcheck at the end: no route; 1.1.1.1 and example.com unreachable.
- huggingface.co (embeddings) was blocked by DNS (EAI_AGAIN in the server log).

## NOT verified
- A real phone, or a real lock button.
- A page truly frozen while visible (Chromium will not freeze a visible page).
- too_long re-run.
- A real generating state, Stop generating under the pop-up, and shot 08.
- A scrolled-up reader not jumping (invalid measurement).
- Failed-send-row combinations (the builder's shot 11 only).
- Dev-build StrictMode behaviour in a browser.
- New test files 20x and under CPU load.
- The 87 carried hashes against cef48de.
- Household mode.

## Screenshots
- /home/user/sanctum/.review/ps2/shots/f1-onLine-false-kills.png
- /home/user/sanctum/.review/ps2/shots/f1-*.png (finding-1 scenarios)
- /home/user/sanctum/.review/ps2/shots/b1-*.png (12 B1 cells)
- /home/user/sanctum/.review/ps2/shots/05-voice-note-playing.png
- /home/user/sanctum/.review/ps2/shots/dot-*.png
- /home/user/sanctum/.review/ps2/shots/crop-*.png
- /home/user/sanctum/.review/ps2/shots/hw-menu-zoom-tip-vs-ctl.png
- /home/user/sanctum/.review/ps2/shots/pxdiff-*.png
- /home/user/sanctum/.review/ps2/shots/fr-*.png

## Incidents
- I killed my own processes only, by PID (my first try used a name and was refused; I then used the PID).
- 03:35Z: every worktree under /home/user/sanctum-wt was deleted and pruned by something outside my control, including the builder's phone-step2. Only socket-hardening was left. I stopped my suite script (pid 19844) and its shuffled run (pid 978, cwd checked first).

## Cleanup
- Stopped: all my servers, the lag proxy, the stubs (pid 18973) and the namespace holder (pid 31941).
- Removed the throwaway CA and leaf keys, the leftover /home/user/sanctum-wt/ps2-t directory (it held only a .vite cache from the failed npx), and the raw pixel-diff screenshots. Evidence is now 12 MB.
- The iptables rules lived only in the namespace, which is gone.
- My worktrees ps2-t, ps2-m, ps2-c, ps2-p and ps2-b, with their sanctum.yaml, data and prompts/wakes, were already gone (incident). `git worktree list` shows none of them.
- The main checkout's `git status` is clean. Nothing was committed or pushed. I did not touch the builder's worktree.
