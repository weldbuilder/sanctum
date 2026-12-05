VERDICT: SHIP (no blocker found; four non-blocking findings worth a follow-up, listed below)

# Verify bash/socket-hardening, round 2 (tip 6cb4c42), pass 2

Target: tip 6cb4c42 (b4f0086, db15878, 6cb4c42). Control: 264e298 (pass 1's tip). Base: e2088b0 (origin/bash/voice-server-limits).
Evidence: /home/user/sanctum/.review/sh2/ (scripts, logs/, shots/). Everything (servers, link simulator, probes, Chromium, build, check, vitest, mutants) ran inside a loopback-only user+net+mount namespace (sh2/ns-up.sh, guard.sh, nsx.sh; sh2-launch.sh refuses to start outside it). Worktrees used: /home/user/sanctum-wt/sh2-t, sh2-t2, sh2-t3 (tip), sh2-c (control), sh2-b (base), sh2-m (mutants and an instrumented build), sh2-mg (merges); all removed at the end.

## Blockers

None. Pass 1's three blockers are fixed, and repeated with the original scripts:

| pass 1 blocker | pass 1 on 264e298 | now on 6cb4c42 | log |
|---|---|---|---|
| B1: 12 sockets at RTT 2 / 3 / 6 s, a 13th arrives | all 12 terminated, 13th admitted at 1.5 s | 13th refused at 2,011 / 3,007 / 6,015 ms, 0 terminated | logs/b1-repro-tip.txt |
| B2: phone loop, 1 s RTT, 150 s | all 12 terminated at 37 s | 76 attempts, 76 refused, 0 terminated | logs/b2-repro-1000ms-150s.txt |
| B2: phone loop, 600 ms RTT, 300 s | all 12 terminated at 113 s | 187 attempts, 0 terminated | logs/b2-repro-600ms-300s.txt |
| B3: message typed in a refused window | lost (delivered 0, shown 0) | delivered once, shown once, banner said "1 message queued" while refused | logs/q13b-tip.txt |

## Non-blocking findings

- **F1. The 8 s limit applies to the whole trip of a ping, queued data included, not to the link's round trip.** 11 sockets through a link with a 200 ms round trip and a downstream cap. Another device posts two 9 KB messages (each is sent to all sockets), then a 13th arrives (logs/bw.jsonl; `EXTRA_ENV="PROXY=3615 PCTL=3625 TAG=tip" sh2/nsx.sh node sh2/c2x.mjs 3601 bw 2000 2`):

  | downstream | queued | 13th | live sockets ended |
  |---|---|---|---|
  | 2,000 B/s (16 kbit/s) | 2 x 9 KB | admitted at 8,005 ms | all 11 |
  | 8,000 B/s (64 kbit/s) | 2 x 9 KB | refused at 1,643 ms | 0 |
  | 16,000 B/s | 4 x 9 KB | refused at 2,040 ms | 0 |

  Only a very slow link (around GPRS speed) with traffic queued is affected. The rooms client already gives up on its own ping after 5 s. Neither doc says the 8 s counts queued data.
- **F2. Below the cap, a socket stalled for more than 8 s is ended whenever any other socket connects.** `hasRoom()` runs `reapGhosts()` on every upgrade, not only at the cap. Test: 3 sockets. One stalls 15 s across a heartbeat ping, and 9 s after that ping a 4th socket connects (logs/stallbelow*.jsonl; `c2x.mjs <port> stallbelow 15000`):

  | build | stalled socket |
  |---|---|
  | tip | ended at 9.04 s (1006) |
  | control 264e298 | ended at 9.03 s |
  | base e2088b0 | kept (the 30 s heartbeat tolerates it) |

  CONFIGURATION.md says sockets are ended "to make room", so it does not describe this case. A mobile stall of 8 to 30 s (a lift, a tunnel) while another window or the phone reconnects costs that window a reconnect and a sync. No recording is affected, because sockets holding a recording are skipped.
- **F3. The phone gives up just before the server lets it in.** The phone's own connect timeout (phone-step2 socket.ts, `CONNECT_TIMEOUT_MS = 8_000`) equals SOCKET_PROBE_MS. With 12 dead sockets, the server completes the waiting newcomer's handshake at about 8.0 s plus the round trip, and the phone abandons the attempt at 8.0 s. Its next attempt, 1 s later, gets in at once because the dead sockets are gone by then. Measured with a simulated phone (logs/phone-connect-timeout.jsonl; `sh2/phonect.mjs 3604 3616 3626 <rtt>`):

  | RTT | first attempt | admitted at |
  |---|---|---|
  | 0 | abandoned at 8,002 ms | 9,006 ms |
  | 300 ms | abandoned | 9,307 ms |
  | 1 s | abandoned | 10,006 ms |

  The cost is 1 to 2 s, not a lock-out, but every phone reconnect in the dead-socket case wastes an attempt. A 7 s probe, or a note in UPGRADE.md's phone section, would fix it. The ws.ts comment cites the phone's 8 s liveness patience but not this 8 s connect timeout.
- **F4. Some new invariants have no test.** These mutants survive every backend test file that builds the socket server (7 files, 86 tests) or the whole frontend suite (49 files, 554 tests); logs/mutants2-all.txt:
  - The race guard in onConnection removed. It does real work (the 3 SH2OVERCAP lines in sh2/run/inst.log come from this guard-removed build, not from the tip): on a build with the guard removed (instrumented sh2-m), 10 newcomers against 11 live sockets and 1 dead one left 15 open sockets. With the guard, there were 12. Logs: logs/guard-removed-live.jsonl and logs/c2y-inst.jsonl.
  - reapGhosts without the patience check, which would end every socket the heartbeat has just pinged.
  - The probe ignoring `close`.
  - Probe listeners never removed.
  - The aborted-waiter `gone` check removed.
  - Client `_admitted` never cleared (on close, or on close and connect), which is the B3 path on a later socket.
  - `reconnectAttempt` not reset on `connected` (N2).
  - "1 messages queued" (the singular and plural forms are not tested).
- F5. An aborted waiter keeps its waiting place until the probe ends (up to 8 s). Test: 12 dead sockets, 4 newcomers wait and abort at 1 s, and a 5th arrives at 1.0 s. The 5th is refused at once with 1013 (logs/c2y.jsonl, "abort"). It costs the 5th one retry; nothing leaks (fds 41 during, 27 after, 26 after close).
- F6. The probe accepts any pong, including one answering an earlier heartbeat or probe ping. Because of that, a refusal can come sooner than one round trip: at 4 s RTT, newcomers were refused at 1,319 / 316 / 2,003 ms (logs/c2y.jsonl, "overlap"). This only errs towards refusing, never towards ending a socket.
- F7. Docs, stale or incomplete:
  - UPGRADE.md says the phone "still reconnects about every 4 seconds (1 second delay plus the wait)". Against a full house the wait is now about one round trip. Measured: 37.5 attempts/min at 600 ms RTT and 30/min at 1 s, a cycle of about 1.6 to 2 s.
  - CONFIGURATION.md says "If every one answers, however slowly". The next sentences give the 8 s limit, but nothing mentions F1 or F2.
  - Everything else checked is true: about one round trip, up to 8 s, 4 waiting, only those 4 get in, CONNECTING while waiting, the 10/20/30/60 s retries, and the queued line.
- F8. Starvation by the same person's own misbehaving client (as designed, documented here only). With 4 clients reconnecting in a tight loop and a legitimate one trying every 2 s for 40 s, the legitimate one never got in (logs/c2y.jsonl, "starve"):
  - With 12 healthy sockets and one place freed at 20 s, the loopers took the place.
  - With 12 dead sockets, the loopers took all 12 places after 8 s.

  Only signed-in clients count, so this needs a buggy client of the same person, for example a phone with no backoff. It is not reachable by an outsider: bad origin and missing auth are rejected before the counter.

## Pre-existing

- P1. **The error banner's ink is about 2:1 in Library and Hedgewitch.**
  - Library: dark-red ink rgb(133,43,32) on the oxblood wood or painting, median 2.08:1.
  - Hedgewitch: rgb(143,54,38) on dark olive, median 1.9:1.
  - Base e2088b0 is the same: an ordinary "Message exceeds 10KB limit" error measured 2.08 and 1.91 (shots/base-error-banner-*.png).

  The 1013 sentence (round 1) and the new queued line inherit it. Every other skin is 7 to 11:1 (median). In Celestial at 390 the text crosses the painted moon. Not caused by round 2.
- P2. While disconnected or reconnecting with nothing refused, the banner says only "disconnected" or "reconnecting…". The queued count shows only beside an error or while connected. Unchanged.
- P3. Queued messages live in memory. Closing or reloading a refused window loses them. Unchanged, and now the more likely case, since the sentence says "Close one".
- P4. Logout does not close open sockets, so a newcomer waiting through a logout is admitted. In household mode, a companion parked (closeAll) while a newcomer waits would admit that newcomer afterwards. Code reading only; this window existed on control too.
- P5. A misbehaving client that never answers the close frame of a refusal holds an fd until the heartbeat (at most 30 s). Measured with 1,000 raw refusals: tip released them at 15 s, control at 34 s.

## 1. Slow, jittery and stalled links (12 sockets held, a 13th arrives)

Link simulator sh2/sh2lag.mjs: one-way delay per direction, order-preserving jitter, bandwidth cap, stall-then-deliver, blackhole.

| link | 13th | decided | ended |
|---|---|---|---|
| RTT 0 / 0.4 / 1 / 1.4 / 2 / 3 / 6 s (pass 1 script) | refused | 7 / 411 / 1,007 / 1,409 / 2,011 / 3,007 / 6,015 ms | 0 |
| RTT 7 s | refused | 7,011 ms | 0 |
| RTT 7.9 s | refused | 7,909 ms | 0 |
| RTT 8.1 s | admitted | 8,005 ms | all 12 (1006) |
| RTT 10 s | admitted | 8,008 ms | all 12 |
| RTT 4 s, jitter 0 to 3.9 s | refused | 6,477 ms | 0 |
| RTT 1 s, jitter 0 to 2 s | refused | 2,587 ms | 0 |
| RTT 6 s, jitter 0 to 4 s (some pings > 8 s) | admitted | 8,005 ms | 7 of 12 (those whose ping took > 8 s) |
| upstream only 7 s / downstream only 7 s | refused | 7,008 / 7,011 ms | 0 |
| upstream only 10 s / downstream only 10 s | admitted | 8,008 / 8,006 ms | all 12 |
| stall 7 s (both directions), 13th at 0.5 s | refused | 6,555 ms | 0 |
| stall 15 s, 13th at 1 s (both / upstream only / downstream only) | admitted | 8,009 to 8,013 ms | all 12, at 9.0 s from stall start |
| stall 15 s, 13th at 7.5 s | refused when the link recovered | 7,558 ms | 0 |

Above 8 s: any socket whose ping is not answered within 8 s of the probe's ping (or whose heartbeat ping is 8 s old) and that holds no recording is terminated (1006 at the client). The newcomer is then admitted, and only that one newcomer (or up to 4 waiting newcomers), so a stall over 8 s at the cap costs every slow window a reconnect. That is the documented trade-off, and it holds exactly at 8.0 s. (logs/lat.jsonl, stall.jsonl)

Phone-style loop: retry 1 s after each refusal, 12 healthy sockets through the link, 10 minutes each (logs/phone10.jsonl):

| RTT | attempts | refused | decision p50 / max | pings per held socket per min | ended |
|---|---|---|---|---|---|
| 600 ms | 375 | 375 | 604 / 616 ms | 39.5 | 0 |
| 1 s | 300 | 300 | 1,005 / 1,012 ms | 32.0 | 0 |
| 3 s | 290 | 290 | 976 / 3,009 ms | 31.0 | 0 |

8 concurrent retrying newcomers, 120 s (logs/crowd.jsonl):

| RTT | attempts | refused | decision p50 / max | pings per socket per min | ended |
|---|---|---|---|---|---|
| 1 s | 632 | 632 | 997 / 1,012 ms | 43 | 0 |
| 6 s | 580 | 580 | 2 / 3,945 ms | 21.5 | 0 |
| 7.8 s | 532 | 532 | 2 / 7,813 ms | 20 | 0 |

Server CPU for a 10 minute phone loop: 550 to 750 ms.

## 2. The pre-handshake decision

| test | result | log |
|---|---|---|
| new window, 12 dead sockets held | banner "disconnected" for 8 s (socket CONNECTING; no false "connected"), onopen at 8.99 s, `connected` at 9.07 s | logs/n1-newwindow-ghosts.json |
| 10 newcomers at once, 12 dead | 4 admitted at 8,005 to 8,008 ms, 6 refused 1013 in 5 to 6 ms | c2y.jsonl waitbound |
| 11 live + 1 dead, 10 at once | 1 admitted, 9 refused, server at 12 | c2y-inst.jsonl |
| 11 live, 20 at once (fast path) | 1 admitted, server at 12 | c2y-inst.jsonl |
| waiter aborts | see F5; no fd leak | c2y.jsonl abort |
| waiter half-closes (FIN) | no response, nothing registered; the next newcomer gets in | c2y.jsonl halfcloseWait |
| 1,000 at once, 12 healthy | all refused 1013, p50 190 ms, max 1,023 ms; fds 37 -> 1,036 -> 38; RSS 184 -> 197 MB; CPU 370 ms; /api/health p50 2 ms, max 122 ms | storm.jsonl |
| 1,000 at once, 12 dead | 4 admitted at 8.1 s, 996 refused (p50 156 ms); CPU 630 ms | storm.jsonl |
| 10,000 at once, 12 healthy | all refused, p50 147 ms, p99 321 ms; all decided in 1.96 s; RSS +52 MB; CPU 1,350 ms; health max 142 ms | storm.jsonl |
| 10,000 at once, 12 dead | 4 admitted, 9,996 refused; CPU 1,080 ms | storm.jsonl |
| after every storm | exactly 12 admitted, the 13th refused 1013 | storm.jsonl |
| 1,000 raw upgrades that never answer the close | all get 101 then close; fds held until the heartbeat (tip 15 s, control 34 s) | c2y.jsonl rawstorm |
| churn: 2 x 400 random rounds on an instrumented tip (opens, closes, terminates, aborted upgrades, dead sockets) | no admission ever saw more than 12 open sockets (328 admissions, 0 over the cap) | sh2/run/inst.log (SH2ADMIT lines), c2y-inst.jsonl |
| after churn | exactly 12 admitted, the 13th refused (3 runs) | c2y.jsonl, c2y-inst.jsonl |

Further notes:

- "serverConns" from /api/health can read 13 or 14 for up to 30 s. It counts sockets still closing; the cap counts only open sockets.
- Bad origin and missing or expired auth are checked before the counter (code: ws.ts handleUpgrade); pass 1's 30,000-bad-origin result stands.
- The session is not re-checked after the up-to-8 s wait (P4).
- Proxy timeouts (documented only): the upgrade is held at most 8 s plus the round trip. That is well under nginx's 60 s proxy_read_timeout and Cloudflare's 100 s. The only timeout in the path that matters is the phone's own 8 s connect timeout (F3).

## 3. Dead sockets, recordings, probe interactions

| test | result | log |
|---|---|---|
| 12 dead (client stops reading) | admitted at 8,010 ms, 12 ended | ghosts.jsonl |
| 12 dead (link blackholed, no FIN) | admitted at 8,005 ms | ghosts.jsonl |
| 6 dead + 6 live | admitted at 8,005 ms; 6 ended; 0 live ended | ghosts.jsonl |
| 1 dead + 11 live | admitted at 8,004 ms; 0 live ended | ghosts.jsonl |
| 12 dead, each holding a recording | locked out 45.2 s (10 tries), bounded by the 60 s idle end | recghosts-tip.txt |
| a silent socket starts a recording 3 s into the probe | not ended; 13th refused at 8,008 ms | c2y.jsonl recDuringProbe |
| a live socket closes 1 s into a probe (one socket at RTT 6 s) | 13th admitted at 6,007 ms (when the slow one answered); the slow one kept | c2y.jsonl closeDuringProbe |
| three newcomers 1 s apart, RTT 4 s | one probe at a time; 2 pings per held socket for the three; see F6 | c2y.jsonl overlap |
| probe overlapping the heartbeat | 30 minutes of phone loops at 0.6 / 1 / 3 s RTT crossed about 60 heartbeat ticks: 0 ended | phone10.jsonl |

Ping volume per held socket: 31 to 40 a minute under one 1 s retry loop, 43 under eight. No ping storm: one probe at a time per registry, and newcomers share it.

## 4. Rooms client in Chromium against the built server

| scenario | tip | control |
|---|---|---|
| window refused; types 2 messages plus 1 with an attachment | banner "Too many Sanctum windows are open. Close one and this one will reconnect. · 3 messages queued"; box cleared, not disabled; no bubble while refused. Place freed at 32 s: all 3 sent in order right after `connected`, each stored once, attachment kept (1), each bubble shown once | sentence only, no queued line; all 3 sent into a refused socket and lost (stored 0) |
| server restart with a message queued | delivered once after reconnect (attempt 3, at 8 s) | not run |
| a message typed between open and `connected` on a reconnect (held 3 s by a route) | "1 message queued" in the gap; sent 3 ms after `connected`; stored once | not run |
| socket dropped between open and `connected` | sent once on the next socket after its `connected`; stored once | not run |
| `connected` delivered twice | sent once; stored once | not run |
| fresh load, typing before the first `connected` | Enter does nothing (no thread yet), the text stays in the box; same as control | |

Logs: logs/b3x.jsonl, q13b-tip.txt, restart via sh2/sh2-restarter.sh.

Frames that are not chat messages (visibility, sync, read, ping, typing, voice frames, canvas, commands, settings) are not gated. They are sent on open exactly as on control; only `type: 'message'` waits. The only socket send in the frontend is sendRaw (grep).

First load, 10 alternating loads each (logs/firstload.jsonl):

| link | tip `connected` p50 | control `connected` p50 | textarea p50 tip / control | typed-to-sent |
|---|---|---|---|---|
| direct | 270 ms | 262 ms | 322 / 292 ms | immediate on both |
| RTT 300 ms | 1,415 ms | 1,420 ms | 1,095 / 1,103 ms | immediate on both |

No measurable slowdown.

## 5. Banner screenshots (dpr 2, fallback fonts)

The queued banner was captured in 7 skins at 1440, 390 and 320 (shots/banner/tip/<skin>-<w>-{page,banner}.png). Contact sheets: shots/contact-queued-banner-390.png (whole pages) and shots/contact-queued-banner-390-crops.png (banner crops). Geometry (logs/banner7-tip.jsonl):

- Height: 28.4 px at 1440 (one line), 52.4 px at 390 (two lines), 72.8 px at 320 (three lines).
- No overlaps, no child outside the banner, no text overflow, no horizontal page scroll at any width.
- Contrast: see P1. The new line uses the existing error ink.

At rest (no refusal), tip (fresh data) vs control (fresh data), 7 skins x 1440 and 390, whole viewport and composer clip: 28 pairs, all pixel-identical, 0 differing pixels (logs/rest7-diff.json, shots/rest/).

## 6. What held in pass 1 (live, tip)

- C1 (logs/c1-tip.txt): 100,000 over-limit frames got 120 pong + 1 rate_limited. 100,000 junk frames got 1 invalid_message + 1 rate_limited.
- C3 (logs/c3-tip.txt):
  - 511 KB voice frame: processed.
  - 513 KB and 1 MiB - 1: message_too_large, the socket stays.
  - 1 MiB + 1 (voice or text): 1009 in 5 to 7 ms.
  - 50 MB binary: 1009 in 206 ms.
  - 2 MiB of fragments: 1009 in 9 ms.
  - The observer socket stayed open; deflate is not negotiated.
- D (logs/d-tip.jsonl): recording kept through a reply (audio frames 8 -> 15). Composer shows "Stop recording" and "Stop generation (Esc)". Tapping stop gave 1 voice_stop, 1 Groq stub call, the dictation posted once, and no stop_generation.

## 7. Tests

- `npm run check`: exit 0 (logs/check-t.txt). `npm run build`: tip, control and base exit 0 (logs/build-*.txt).
- Full vitest on tip: 307 files, 5,042 passed, 2 skipped, 147 s, exit 0 (logs/vitest-full-t.txt). prompts/wakes was moved aside first, and $HOME/Documents/companion-home is absent. This matches the builder's numbers.
- New and changed test files (ws-socket-cap, chat.socketRefused, chat.updatePause; 42 tests): 20/20 unloaded (23.6 to 24.3 s) and 20/20 under 6 busy loops on 4 cores (30.6 to 32.5 s). No failure (logs/flaky-unloaded.txt, flaky-loaded.txt).
- Mutants (sh2/mutants2.py; logs/mutants2.txt, mutants2-all.txt). Note: the first file's "killed" flag is wrong for 6 lines whose test output contains the word "failed" on a passing run; mutants2-all.txt reruns those with the fixed parser.

  KILLED:
  - the probe touching isAlive/pingedAt
  - the reap patience compare inverted
  - the waiting bound off by one, removed, or 40
  - a waiting place never released
  - a refused upgrade admitted with the guard also removed
  - the probe resolving on the first pong
  - the probe ending a socket whose recording started meanwhile
  - the probe pinging recording sockets
  - reap ignoring voice.open
  - the probe never timing out
  - the patience read from the constant
  - SOCKET_PROBE_MS 1500
  - client gate removed, alone and with flush on open restored
  - no flush on `connected`
  - `_admitted` never set
  - reconnectAttempt reset on open again
  - the queued line removed

  SURVIVED all related tests: see F4. Also "refused upgrade admitted, guard kept" and "flush on open, gate kept", which are equivalent mutants: the guard or the gate absorbs them.

## 8. Hygiene

- All 37 commits main..6cb4c42 have author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, a subject line only, no body and no trailers.
- No email address in the diff. A scan of capitalised words in the added lines shows no personal names; the only names are Echo and Sam.
- No CSS, theme or skin file changed. The diff touches no route: POST /api/tts is unchanged, no consent check was added, and nothing is gated on voice.enabled.
- Trial merges (throwaway worktree, nothing committed):

  | branch | conflicts | same on control 264e298 |
  |---|---|---|
  | origin/bash/phone-step2 (b3dee5e) | UPGRADE.md, docs/CONFIGURATION.md | yes |
  | origin/bash/hardening (30d0dc7) | UPGRADE.md | yes |
  | origin/bash/notice-spacing (158f814) | clean | yes |

  The code (ws.ts, chat.ts) auto-merges.

## Not verified

- Tenant and household mode were not booted. The park-during-wait race (P4) is from code reading only.
- The real phone app (phone-step2) was not run. Its schedule and its 8 s connect timeout were simulated with raw sockets.
- Real radio links: only my simulator (delay, jitter, bandwidth, stall, blackhole).
- A real session expiring during the 8 s wait (the server ran with AUTH_DEV_OPEN; the code does not re-check after the wait).
- Contrast was measured from screenshots against the banner's own pixels (median and 1st percentile), not with materials.ts texturedPairs.

## Network and stubs

- Start and end (sh2/netcheck-start.txt, netcheck-end.txt): only `lo`, 0 routes, example.com unresolvable, 1.1.1.1 unreachable, api.anthropic.com unresolvable.
- Stub counts at the end (sh2/stub-stats-end.json): model stub 144 requests (96 streaming), Groq TLS stub 1, other hosts 0.
- The servers' only outbound attempts were 42 huggingface.co lookups (the embedding model), all failing with EAI_AGAIN inside the namespace.
- No real model or speech call was made, and no real key was present: placeholder keys only, and ANTHROPIC_BASE_URL pointed at the local stub.

## Cleanup

- Stopped only my own processes: the 5 servers by their pid files; the stubs and link simulators by their command lines under .review/sh2; the CPU burners by recorded pid; and the namespace holder. Some pass-1-style lagproxy copies on ports 3611-3614 had already exited on their own.
- Removed my worktrees sh2-t, sh2-t2, sh2-t3, sh2-c, sh2-b, sh2-m and sh2-mg with `git worktree remove --force`, along with the throwaway CA and leaf private keys, the scratch CLI home, and the moved-aside prompts/wakes copy.
- Nothing committed or pushed. No other worktree touched; the main checkout is untouched apart from .review.
