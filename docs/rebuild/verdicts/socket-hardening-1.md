# Verify bash/socket-hardening (264e298) - attempt 1

STATUS: COMPLETE.

## VERDICT: DO NOT SHIP

C1 (reply throttle), C3 (1 MiB frames), D (recorder through a reply) and the rooms 1013 backoff hold up live and in tests. C2's probe does not: it ends healthy windows (B1, B2), and the accept-pause-refuse design swallows a queued message (B3). The cap must never hurt the owner; these three do.

Evidence: /home/user/sanctum/.review/sh1/ (logs/, shots/, scripts). Worktrees /home/user/sanctum-wt/sh1-t (tip 264e298), /home/user/sanctum-wt/sh1-c (control e2088b0), /home/user/sanctum-wt/sh1-m (mutants). Everything ran inside a loopback-only user+net+mount namespace (sh1/ns-up.sh, guard.sh, nsx.sh; launch-sh1.sh refuses to start outside it or with a route). Model: local stub :27503 (slow stream, 400 ms a word). Groq: local TLS stub with my own CA (hosts file bound in the namespace). Other provider hosts: 503 stub. Claude Code CLI ran with HOME=sh1/home (no real credentials), IS_SANDBOX=1, ANTHROPIC_BASE_URL at the stub.

## BLOCKERS

**B1. The probe terminates HEALTHY sockets that answer a ping in more than ~1.5 s.** ws.ts:192-210 probe() pings every socket without a recording and, after SOCKET_PROBE_MS, reapGhosts() (ws.ts:181) terminates whoever has not ponged; reapGhosts also reaps any socket the 30 s heartbeat pinged >= 1.4 s ago and that has not answered yet. 12 open sockets through a delaying TCP proxy (sh1/lagproxy.mjs, same delay each way), a 13th arrives directly (logs/c2-latency.txt):

| RTT | the 13th | the 12 healthy sockets |
|---|---|---|
| 0 / 0.4 / 1.0 / 1.4 s | refused 1013 at 3,005-3,007 ms | untouched |
| 2 / 3 / 6 s | admitted at 1,504-1,505 ms | ALL 12 terminated (client sees 1006) |

Repro: `EXTRA_ENV="PROXY=<proxy port> PCTL=<proxy ctl>" sh1/nsx.sh node sh1/c2raw.mjs <port> latency 2000`. Pongs are answered by the network stack, so this is about link latency (congested mobile, satellite, bufferbloat), not background tabs. What a killed tab shows: "disconnected", then reconnect and sync; a streaming reply resumed after reconnect in my drop test (logs/d-drop-idle-2.txt, 98 tokens after reconnect); a recording in that tab is not affected by B1 (sockets with voice.open are skipped), but one in a tab dropped for any other reason ends with "The connection dropped during that recording, so it was lost."

**B2. Probe x heartbeat race terminates every healthy socket on an ordinary link.** probe() sets `ws.isAlive = false` (ws.ts:202); if the 30 s heartbeat (ws.ts:797 `if (!extWs.isAlive) { release; terminate }`) ticks before the pongs come back, it ends them all. 12 healthy sockets via the proxy, a client that retries 1 s after each refusal (the phone's real schedule, 2i):

| RTT | run | result |
|---|---|---|
| 600 ms | 300 s, newcomer looping | all 12 terminated (1006) at t=113 s (logs/c2-phoneloop-300ms.txt) |
| 1 s | 150 s, newcomer looping | all 12 terminated at t=37 s (logs/c2-phoneloop-1000ms.txt) |
| 1 s | 150 s, NO newcomer (control) | 0 terminated (logs/c2-idle12-control.txt) |

Exposure per heartbeat ~ (probe rounds per refusal cycle x RTT) / cycle length; a rooms 13th window (retries 10/20/30/60 s) hits it too, rarer per hour. After the drop all 13 race back; the window the person was using can be the refused one (then 10-60 s back-off, and see B3). Inferred mechanism (only two terminate paths exist; RTT < 1.4 s rules out reapGhosts); effect measured.

**B3. A message typed in a refused window is lost silently.** Rooms queues a send while disconnected (chat.ts sendRaw: pendingMessages, textarea cleared, console "Message queued") and onopen flushes the queue (chat.ts:983) before the server's `connected`; the server has paused that socket and refuses it 3 s later, discarding the buffered frames; the queue is already empty. Repro sh1/q13b.mjs (logs/q13b-tip.txt): page connected through the proxy; its socket killed; a 12th device takes the place; page refused at 5.4 s; typed "Sam: typed while refused" + Enter -> queued, textarea empty, banner shows only the 1013 sentence (the error outranks "1 message queued"); flushed at 15.4 s into the socket refused at 18.4 s; place freed; page connected at 38.4 s; delivered to the server: 0, shown: 0, textarea: empty. Control: no refusal, so delivered. The phone (phone-step2 aerie/socket.ts onopen ~856-870) flushes pendingMessages the same way. A brand-new 13th window (no thread yet) does not lose text: Enter does nothing, the text stays (logs/q13-tip.txt). Fix direction: flush the queue on `connected`, not `open` (both clients), or have the server refuse before the handshake completes.

## Non-blocking findings

- N1. A new 13th window first looks connected for 3 s (no banner), then shows the sentence (logs/tabs-thirteen.jsonl: banner "" 6.33-9.11 s). On later retries the sentence stays during the 3 s wait.
- N2. Rooms log always says "attempt 1" (onopen resets reconnectAttempt before the refusal). Cosmetic.
- N3. Paused newcomers are unbounded: 1,000 simultaneous connects at the cap hold 1,000 fds for 3.2 s (37 -> 1,038), RSS +5 MB, CPU 330 ms, all refused 1013, the 12 untouched, health p50 2 ms max 35 ms (logs/c2-storm.txt). Signed-in clients only.
- N4. Every refused frame is still JSON-parsed before the rate check (the peek parse); 100,000 x 11 KB frames cost ~2.35 s CPU on tip and control alike. Not a regression.
- N5. Docs: CONFIGURATION.md "the other 12 are untouched" is false under B1/B2, and it does not say a healthy connection slower than 1.5 s is ended; UPGRADE.md "the phone ... retries every second or two": measured against a full house the cycle is ~4 s (1 s + 3 s wait). True: "about 3 seconds" (3,005-3,007 ms), "about 1.5 seconds" (1,503-1,505 ms), "1009 over 1 MiB", "Nothing the apps send is larger than 512 KB", "10, 20, 30 and 60" (seen 10, 20 in tabs-thirteen; full run below).
- N6. Test gaps (surviving mutants, below): reap ignoring `voice.open`, the probe pinging recording sockets, and the second probe round have no test.
- N7. The idle notice for a recording the server ends during a reply does show (composer VoiceEndedNotice, not the hidden recorder): "The recording stopped because no sound was arriving..." at 59.9 s, reply kept streaming (logs/d-drop-idle-2.txt). Mic-track release was not checked (no hook on getUserMedia tracks).
- N8. Merge (files only): new docs-only conflicts with origin/bash/phone-step2 (UPGRADE.md, docs/CONFIGURATION.md); ws.ts, ws-voice.test.ts auto-merge. origin/bash/hardening (UPGRADE.md) and bash/phone-layout = origin/bash/phone-layout 2eff063 (UPGRADE.md, packages/shared/src/index.ts) conflict on the base already; notice-spacing clean.

## Pre-existing

- P1. Pasting a 15 KB message in rooms: textarea cleared, server answers message_too_large, banner "Message exceeds 10KB limit" for 10 s, the text is gone (no bubble, not restored). Identical on control (logs/paste15k-tip.txt, paste15k-ctl.txt; sh1/paste.mjs). Phone: no client-side length check in phone-step2 (read only, not run).
- P2. The rooms and phone clients do not tie `error` replies to a pending send; they only show lastError for 10 s (chat.ts:787, phone socket.ts:746). So throttling cannot leave a spinner waiting: nothing waits on these codes.

## Per section

### 1. C1 (live, one raw socket, 100,000 frames)

| mode | tip replies (per code, max/s) | control replies | tip CPU / control CPU | health-lag max tip / ctl |
|---|---|---|---|---|
| over-limit valid | 120 pong + 1 rate_limited | 120 pong + 99,880 rate_limited | 270 / 380 ms | 223 / 304 ms |
| junk (not JSON) | 1 invalid_message + 1 rate_limited | 100,000 invalid_message (57,631 in one s) | 760 / 2,060 ms | 581 / 1,954 ms |
| 11 KB frames | 1 message_too_large + 3 rate_limited (max 1/s) | 120 + 99,880 | 2,350 / 2,660 ms | 255 / 180 ms |
| mix | 60 pong + 1 + 1 + 1 | 100,000 | 910 / 1,530 ms | 369 / 96 ms |

(logs/c1-tip.txt, c1-ctl.txt; lag = a parallel /api/health every 100 ms, one sample per run, noisy.) Throttle state is a Map on the socket object, gone with it. Junk counts toward 120/min: neither client ever sends non-JSON (both JSON.stringify every frame), so an honest client cannot lock itself out this way. Per-code suppression only affects the same socket's own replies; no other socket can burn them.

### 2. C2

- (a) 12 real Chromium tabs + a 13th (390x844 dpr2): 12 connected; the 13th refused at 3.0 s with the sentence; retries at +10 s, +20 s; one tab closed at 31.2 s; the 13th connected at its next retry, 42.15 s (11 s later) and the sentence cleared at 42.27 s; the 11 others never saw a banner or a reconnect (logs/tabs-thirteen.jsonl). Banner shot: shots/banner-1013-390.png.
- (b) 10 minutes against a full house (12 raw sockets + one rooms window, logs/tabs-tenmin.out): attempts per minute 3,1,1,1,1,1,1,1,1,1 (12 in all, at 0.1, 13.1, 36.1, 69.1, 132.1 ... 573.2 s); delays 10, 20, 30, then 60 s every time; 44 pings per held socket in 10 min (heartbeat + 2 probe rounds per attempt); sentence shown throughout; the 12 stayed open. No tight loop.
- (c) storms with half-open old sockets (proxy blackholes the old one, no FIN/RST): every 200 ms / 1 s / 5 s for 60 s: 0 refusals; connect p50 2-3 ms, max 479-497 ms; longest stretch with nothing admitted 1.7 / 2.5 / 5.0 s (logs/c2-halfopen.txt). Laptop sleep: 12 tabs, every Chromium process SIGSTOPped 90 s: the server's heartbeat dropped them at ~60 s; on SIGCONT all 12 back in 1.19-1.62 s, none refused, no banner (logs/tabs-freeze.jsonl).
- (d) probe vs healthy slow sockets: B1, B2.
- (e) recordings: sockets with voice.open are never pinged by the probe (code) and not reaped (code + killed combined mutant). 12 ghosts each holding an open recording: newcomer locked out 56.1 s (8 tries), then admitted: bounded by the 60 s idle end (logs/c2-recghosts.txt).
- (f) 1,000 simultaneous at the cap: N3. 30,000 attempts with a bad origin: all 403, 5.2 s, CPU 1,070 ms, afterwards the 12th admitted at once and the 13th refused normally (logs/c2-unauth.txt): never reached the counter.
- (g) tenancy: NOT booted. Code: registryLocal = tenantLocal(...) (ws.ts:311); onConnection runs under runInTenant (ws.ts:483); probe()/hasRoom() run from that ALS context; `probing` is per registry (ws.ts:192). So the cap is per tenant and per companion in household mode; one tenant cannot take another's places. The origin-removed mutant is killed only by tenancy/ws-tenant.test.ts.
- (h) survey: only packages/frontend/src/store/chat.ts:946 (rooms) and phone-step2 packages/phone/src/aerie/socket.ts:808 open sockets in product code. scripts/ws-smoke.mjs, organ-test.mjs, cadence-probe.mjs are manual dev scripts: one socket, on close they print "closed before stream_end" and exit (no loop). No bridge in plugins/, tools/, deploy/, examples/, companion-home/ opens one. No finding.
- (i) phone (phone-step2 socket.ts): onopen sets 'connected', clears lastError and resets reconnectAttempt to 0; onclose ignores the code; next delay = delays[1] = 1,000 ms (foreground cap 2 s). So against a full house: connected 3 s -> disconnected -> reconnecting, every ~4 s, about 15 attempts a minute, no sentence, the state flapping, and any queued message flushed into the doomed socket (B3). Each attempt runs up to two probe rounds: ~30 pings a minute to each of the other 12 sockets; server CPU 570 ms over 300 s (logs/c2-phoneloop-300ms.txt). The CPU and ping cost are acceptable; what is not is that every probe round opens the B2 window, so an unfixed phone multiplies B2. The phone branch should treat 1013 like rooms (10/20/30/60 s and a sentence) and flush on `connected`.

Lock-out durations (measured):

| situation | how long the person waits |
|---|---|
| 13th with 12 live | refused at 3.0 s; admitted at the next retry after a place frees (11 s measured; up to 63 s after 4+ refusals, by schedule) |
| 12 ghosts, no recording | 1.5 s |
| 12 ghosts with open recordings | 56.1 s (60 s idle bound) |
| half-open storm 200 ms / 1 s / 5 s | longest gap 1.7 / 2.5 / 5.0 s, never refused |
| 90 s freeze of 12 tabs | back in <= 1.62 s, none refused |

### 3. C3 (logs/c3.txt)

| frame | tip | control |
|---|---|---|
| voice 511 KB | transcription_status lost (no recording) | same |
| voice 513 KB | message_too_large, socket stays | same |
| voice 1 MiB - 1 | message_too_large, stays | same |
| voice 1 MiB + 1 | close 1009 in 10 ms, RSS +0.1 MB | message_too_large |
| text 15 KB | message_too_large | same |
| text 1 MiB + 1 | 1009 in 5 ms | message_too_large |
| binary 50 MB | 1009 in 154 ms, RSS +0 | invalid_message, RSS +142 MB |
| 32 x 64 KB fragments (2 MiB) | 1009 in 8 ms | message_too_large |

An observer socket stayed open through all. permessage-deflate is not negotiated when offered (server default off), so no inflate bomb. Survey: rooms sends voice chunks from MediaRecorder start(250) (VoiceRecorder.tsx:122), phone start(1000) (phone-step2 voice-recorder.ts:611): opus chunks of ~13-22 KB base64 (the Groq stub received recordings of 12-109 KB in total); no legitimate frame near 512 KB.

### 4. D (Chromium, fake mic, slow model stub; logs/d-tip.jsonl, d-drop-idle-2.txt)

- Record with an empty box, a second client starts a reply in the same thread: no voice_stop, audio frames kept flowing (8 -> 15 in 2 s), timer 0:04 -> 0:06, the composer shows exactly ["Stop recording", "Stop generation (Esc)"]. Tapping the stop square: 1 voice_stop, 1 Groq call, "Echo dictation" posted by the server once, no stop_generation, reply kept streaming, Stop stayed.
- Tapping Stop: 1 stop_generation, generation_stopped, no voice_stop, audio kept flowing, still recording; the mic is not offered afterwards because it is recording; stopping it then: 1 voice_stop, 1 Groq call.
- Escape: stops the reply only (1 stop_generation, 0 voice_stop). Focus order with both: Stop recording -> Stop generation (Esc); after the reply ended: Attach file -> Stop recording -> Send message.
- Both, 150 ms apart, either order: 1 stop_generation + 1 voice_stop + 1 Groq call. After Stop the recorder's square moves 11 px left (1,283 -> 1,272) and Send appears near where Stop was (1,351 vs 1,363): a double tap on Stop lands on Send (empty box: no effect seen). A same-instant double click via Promise.all sent no stop_generation once (harness artefact likely; not reproduced sequentially).
- Reply ends while recording: still recording, Send shown, then 1 voice_stop.
- Reply streaming, nothing recording: no mic, no .vr-wrap (as before).
- With text in the box: Steer button + recorder; dictation posted by the server, the draft stays in the box. With an attachment waiting: chip stays, dictation posted, nothing else sent.
- Idle during a reply: notice at 59.9 s, recorder released, reply still streaming. Drop during both: recording ended with "The connection dropped during that recording, so it was lost...", reply resumed after reconnect.
- Control reproduced: voice_stop sent 12 ms after stream_start, transcribed and posted.
- Accessible names: "Stop recording" and "Stop generation (Esc)" (title of the recorder is just "Stop").
- Layout, all SEVEN skins (ember, cloister, hedgewitch, library, salon, conservatory, celestial) x 1440/390/320, recording + reply (logs/shots7-tip.jsonl): no overlaps, nothing outside the bar, no wrap, timer not clipped, no horizontal scroll; recorder 33.8 px (1440) / 38.3 px (390, 320), Stop 30 / 34 px; gap between the two squares' boxes 45.9 px (1440), 48.6-48.7 px (390/320), 52.1 px hedgewitch 390/320.
- At rest and with a reply streaming but no recording: tip vs control PIXEL-IDENTICAL in all 7 skins at 1440 and 390 (28 pairs, composer clip, dpr 2).
- Screenshots: shots/tip/<skin>-<w>-{rest,replyOnly,recReply}.png (+ -recReply-page.png at 390), control shots/ctl/, contact sheet shots/contact-recReply-390.png, banner shots/banner-1013-390.png.

### 5. Tests

- npm run check: tip exit 0, control exit 0. npm run build: both exit 0.
- Full vitest: tip 307 files, 5,027 passed, 2 skipped (152 s); control 303 files, 4,991 passed, 2 skipped (142 s). Frontend `--no-isolate`: 49 files, 549 passed.
- New/changed files (ws-limits, ws-socket-cap, ws-voice, chat.socketRefused, Composer.recorderMounted, VoiceRecorder): 30/30 runs unloaded and 10/10 under 6 busy loops on 4 cores, 68 tests each, no failure. Median runtime: ws-socket-cap 28.6 s (max 29.0), ws-voice 6.9 s, ws-limits 2.9 s, Composer.recorderMounted 0.47 s, chat.socketRefused 0.12 s, VoiceRecorder 0.10 s.
- Mutants (logs/mutants.txt, mutants-survivors-all.txt; sh1/mutants.py). KILLED: throttle removed (all, and each of rate_limited / message_too_large / invalid_message), throttle shared across codes, invalid JSON not counted, cap 13, slot not released on close, probe terminates recording sockets (ping + reap), no probe at all, maxPayload removed, maxPayload 100 MiB, 1013 backoff ignored, refusal counter reset on open, notice cleared on open, hidden always draws nothing, hidden ignored, recorder unmounted in stop mode, origin check removed (only by tenancy/ws-tenant.test.ts). SURVIVED (even against all 7 backend files that build the socket server): reap ignores voice.open; probe pings sockets with a recording; second probe round removed; first probe round removed; slot not released on error; slot not released on heartbeat terminate (these two are equivalent: ws always emits 'close' after error/terminate, and release on close is killed).

### 6. Branch

- 7 commits, author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, one subject line, no body or trailers. No email address in the diff (grep); the only names I saw reading it are Echo and Sam (no exhaustive name scan).
- Files: UPGRADE.md, docs/CONFIGURATION.md, ws.ts, ws-limits.test.ts, ws-socket-cap.test.ts, ws-voice.test.ts (1 assertion), Composer.tsx, VoiceRecorder.tsx (+test), Composer.recorderMounted.test.tsx, chat.ts, chat.socketRefused.test.ts. No CSS, nothing under theme/ or public/skins. voice-recording.ts and packages/shared untouched (0-line diff); routes untouched (POST /tts unchanged, api.ts:2316).

## NOT verified

- Tenant/household mode was not booted (code reading only, 2g).
- A real flaky network (only my proxy: fixed delay, blackhole, kill).
- Mic-track release after the idle end (notice and button state checked, tracks not).
- Phone client not run (code reading + a raw simulation of its schedule).
- Memory with 12 sockets beyond RSS snapshots (server ~470-505 MB RSS throughout, embeddings loaded).
- The builder's model-stub.mjs was not reused; my own stub streams the same way.

## Stubs and network

netcheck-start.txt / netcheck-end.txt: only `lo`, no routes, example.com unresolvable. Stub counts (stub-stats-end.json): model 482 requests (317 streaming), Groq 47 (all local TLS stub), "api.anthropic.com" 24 + other 24: early CLI requests that resolved to my own loopback TLS stub (503) before I removed that name from the namespace hosts file; nothing left the namespace.

## Cleanup

Stopped my own PIDs only (servers from their pid files, the namespace holder by its recorded pid; the stub, proxy and CPU burners found by their unique command lines under .review/sh1, i.e. my own processes). Removed my worktrees /home/user/sanctum-wt/sh1-t, sh1-c, sh1-m with `git worktree remove --force` on those paths (with their sanctum.yaml, data/, prompts/wakes), my CA/leaf private keys and the scratch CLI home. Builder's worktree and node_modules untouched; no other worktree touched; nothing committed or pushed; main checkout clean apart from untracked .review.
