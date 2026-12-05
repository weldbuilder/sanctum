VERDICT: SHIP (no blocker; one new non-blocking finding on item 3 is worth a small follow-up, see F1)

# Verify bash/socket-hardening, round 3 (tip 8d94e69): delta 6cb4c42..8d94e69

Target: tip 8d94e69 (dc5b9b1 code, 00fc866 tests, 8d94e69 docs). Control: 6cb4c42 (pass 2 SHIP). Base: e2088b0.
Evidence: /home/user/sanctum/.review/sh3/ (scripts, logs/, run/, shots/). Main new scripts: sh3a.mjs (item 3 attacks, churn, storms, races), sh3b.mjs (items 1 and 2), sh3c.mjs (Chromium first frames), sh3sd.sh + sh3sd.mjs (graceful shutdown), sh3diag.cjs (read-only server preload: live upgraded sockets, their listener counts, active resources, and a 2 ms open-socket sampler), mutants3.py. Pass 2's scripts were copied from sh2/ (originals untouched) and renamed to sh3.

Everything (7 servers, link simulators, stubs, probes, Chromium, build, check, vitest, mutants) ran inside a loopback-only user+net+mount namespace (sh3/ns-up.sh, guard.sh, nsx.sh; the launcher refuses to start outside it). Worktrees: /home/user/sanctum-wt/sh3-t, sh3-t2 (tip), sh3-c, sh3-c2 (control), sh3-b (base), sh3-m (mutants), sh3-m2 (mutants run live); all removed at the end.

## Blockers

None.

The risky item (3) does not eat data after admission. All the first frames were answered in every one of these runs:

| a newcomer that had to wait, then admitted, sends 5 frames in the same tick as open | tip | control |
|---|---|---|
| Node ws client, RTT 0, 1,000 trials | 1,000 / 1,000 all 5 answered | 1,000 / 1,000 |
| raw client writing frames in the same callback that reads the 101, RTT 0, 1,000 trials | 1,000 / 1,000 | 1,000 / 1,000 |
| Node ws client through the link simulator (RTT 120 ms), 1,000 trials | 1,000 / 1,000 (wait p50 244 ms) | 1,000 / 1,000 |
| raw client through the link simulator, 1,000 trials | 1,000 / 1,000 | not finished (run hit its time limit) |
| Chromium, frames sent inside onopen, RTT 0, 300 trials | 300 / 300 | not run |
| Chromium through the link simulator (RTT 120 ms), 200 trials | 200 / 200 | not run |

In every trial the newcomer really waited: the 12th socket was a no-pong "door" that closed when the probe pinged it, which freed the place mid-probe. Logs: logs/first.jsonl, logs/browser-first.jsonl.

## Findings (none blocking)

- **F1. While it waits, the server now reads and discards whatever the newcomer sends, at full line rate. `socket.resume()` is not needed for the hang-up detection it was added for.** A compliant client sends nothing before the 101, so this only matters for a signed-in client that misbehaves. Raw clients flooding junk during an 8 s wait (12 ghosts held; logs/flood.jsonl):

  | | bytes the server took during the wait | server CPU | RSS | /api/health max |
  |---|---|---|---|---|
  | tip, 1 waiter | 2.0 GB | 2,790 ms | 181 -> 244 MB peak | 13 ms |
  | tip, 4 waiters | 18.7 GB in 9 s | 10,550 ms | 234 -> 249 peak, 204 after 20 s | 18 ms |
  | control, 1 waiter | 4 MB (TCP backpressure) | 120 ms | +2 MB | 4 ms |
  | control, 4 waiters | 15.7 MB | 260 ms | +13 MB | 3 ms |

  - Memory does not grow and the event loop stays responsive. The cost is CPU only: more than one core for up to 8 s for each round of 4 waiters. Only a signed-in client can do it, and it needs a full house whose sockets are slow or dead. An admitted socket can already make the server parse floods (C1), so this is not a new class of exposure.
  - A build with `socket.resume()` removed (mutant D6, run live in sh3-m2 on Node 22.23.5) behaves the same as the tip for hang-ups. FIN and RST waiters both freed their places at once, and the 5th and 6th newcomers waited and got in at 8.0 s (logs/hangup-mutants.jsonl). The same build took only 3.9 MB / 100 ms CPU under the flood (logs/flood-mutants.jsonl). On this Node version the code comment ("a client that hangs up would go unnoticed") is not borne out.
  - Suggested follow-up: drop `resume()`, or replace it with a `data` handler that destroys the socket, since bytes before the 101 are a protocol violation.
- **F2. Bytes sent before the 101 by a waiting newcomer are lost (non-compliant clients only).** Raw client, one frame written 100 ms after the upgrade request while waiting (logs/early.jsonl):

  | | tip, waited | control, waited | tip or control, not waited (fast path) |
  |---|---|---|---|
  | whole early frame | dropped (1 of 2 pings answered) | kept (2 of 2) | kept (2 of 2) |
  | frame split across the 101 | connection closed 1002 | kept (2 of 2) | kept |
  | 80 bytes dripped before the 101 | discarded, socket works | 1002 after admission | |

  RFC 6455 4.1 forbids sending before the 101. Browsers and the ws library never do, as the 4,000 + 500 trials above show. This becomes moot if F1 is fixed by destroying such sockets.
- **F3. Item 2 lets the same person's misbehaving client delay a 13th for longer than on control, but always for a bounded time.** Logs: logs/cap.jsonl.

  | scenario | tip | control |
  |---|---|---|
  | 12 sockets never pong but send one frame per ping they get; a 13th retries 1 s after each refusal | admitted at 27.6 s (28 attempts) | admitted at 8.0 s (1 attempt) |
  | 12 dead sockets whose last frames reach the server 3 s late (during the probe) | admitted at 11.5 s (attempt 2; the first was refused at 2.5 s) | 8.0 s |

  - Upper bound: the heartbeat's next ping plus 8 s, so at most about 38 s. A socket that never pongs is ended by the heartbeat-waited reap once a ping is 8 s old.
  - An honest client always pongs, so this costs an honest user nothing.
  - Refused frames count as life but bypass nothing. During a probe, a non-ponging socket sent 20,000 junk frames and 20,000 counted pings and got exactly 1 invalid_message and 1 rate_limited reply. It was kept, and the newcomer was refused at 234 ms. A 1 MiB + 1 frame during a probe closed that socket with 1009, and the newcomer got its place at 106 ms (control: 108 ms).
- **F4. A socket admitted after a wait keeps one extra `end` listener (destroy on FIN) for its whole life.** Shapes from the diag preload (logs/shape.jsonl):

  | | `end` listeners | `close` listeners |
  |---|---|---|
  | tip, admitted after a wait | 3 | 3 |
  | tip, admitted at once | 2 | 2 |
  | control, admitted after a wait | 2 | 3 |

  No data is read or eaten by it (no extra `data` listener; ws's is the only one). Measured effect: none. A client that sends 20 pings and then FIN got 20 of 20 pongs, both waited and fast, on tip and on control.
- **F5. Some new invariants have no test.** Mutants on dc5b9b1's lines that survive every backend test file that builds the socket server (93 tests) or the whole frontend suite (557 tests); logs/mutants3.txt, mutants3-all.txt:
  - **D14, the waiter's `close` handler removed.** This one does real work: live, the 4 RST waiters kept their waiting places, and the 5th and 6th were refused 1013 at 1.0 s instead of waiting and getting in at 8.0 s (logs/hangup-mutants.jsonl). The new test only hangs up with FIN.
  - **D12, the `released` flag removed.** The waiting counter is then decremented twice for an aborted waiter, so it can go negative and the 4-waiter bound loosens.
  - **D6, `resume()` removed.** Live-equivalent (see F1).
  - **D3, no re-check after the heartbeat-waited reap.** It only costs an extra probe round trip.
  - **D10 and D11.** Each covers the other.
  - **D13, the abort listener never removed.** Harmless (per-socket controller).
  - **P2, `_admitted` not cleared on close.** Equivalent, because connect() clears it too. The combined "never cleared on close or connect" mutant is now killed.
- **F6 (consistent with the docs).** At the cap, the first step ends a socket that is still sending frames if its heartbeat ping has gone unanswered for 8 s. Test: downstream stalled from 1 s before a tick, the socket sending a frame every 500 ms, a 13th arriving at tick + 8.5 s. The socket was ended at once and the 13th admitted in 2 ms; control did the same. The docs cover this: "or the usual heartbeat has already been waiting on them that long".
- F7 (unchanged from pass 2 F6). At RTT 7.9 s the 13th was refused after 174 ms, on an earlier pong (logs/rtt.jsonl).

## 1. Item 1: nothing ended below the cap

3 sockets; one goes through the link simulator and stalls; a newcomer connects and leaves every 2 s throughout (logs/below.jsonl). Time at which the stalled socket was ended, from the start of the stall:

| stall | tip | base e2088b0 | control 6cb4c42 |
|---|---|---|---|
| 20 s, starts 1 s after a heartbeat tick | kept | kept | kept |
| 60 s, starts 1 s after a tick | 59,001 ms | 59,002 ms | 38,429 ms |
| 20 s, starts 5 s before a tick (ping unanswered 15 s) | kept | kept | ended 14,168 ms |
| 60 s, starts 5 s before a tick | 34,977 ms | 34,979 ms | 14,163 ms |

Tip matches base to the millisecond; pass 2's F2 is fixed. 28 to 32 newcomers were admitted in each run.

At the cap (11 direct + socket A through the link; a 13th arrives relative to a heartbeat tick; logs/cap.jsonl):

| A | 13th arrives | tip | control |
|---|---|---|---|
| RTT 7.5 s, heartbeat pong in flight | tick + 7.0 s | refused 501 ms, A kept | refused 507 ms, A kept |
| RTT 7.9 s | tick + 7.8 s | refused 99 ms, A kept | refused 102 ms |
| silent (stalled from tick - 1 s) | tick + 8.5 s | A reaped at once, 13th in at 3 ms | same, 6 ms |
| silent | tick + 7.0 s | probe: A ended at tick + 15.0 s, 13th in at 8,012 ms | same |
| holds a recording, silent | tick + 8.5 s | refused 4 ms, A kept | refused 5 ms, A kept |

No healthy socket was ended in any run.

Pass 2 RTT table, rerun on the tip (12 sockets through the link, then a 13th; logs/rtt.jsonl):

| RTT | 13th | decided | ended |
|---|---|---|---|
| 0 | refused | 5 ms | 0 |
| 1 s | refused | 1,005 ms | 0 |
| 3 s | refused | 3,007 ms | 0 |
| 6 s | refused | 6,011 ms | 0 |
| 7.9 s | refused | 174 ms (F7) | 0 |
| 8.1 s | admitted | 8,008 ms | all 12 (1006) |
| 12 ghosts, paused / blackholed | admitted | 8,006 / 8,006 ms | 12 |

Phone loop, 5 minutes at RTT 1 s: 150 attempts, 150 refused, decision p50 1,004 ms and max 1,008 ms, 32 pings per held socket per minute, 0 ended, server CPU 290 ms.

Cap after churn (400 random rounds: opens, closes, terminates, paused ghosts, no-pong sockets, raw waiters hanging up with FIN, RST or destroy at random, and handshakes aborted). The server sampled its own open sockets every 2 ms (logs/churn.jsonl):

| run | samples | max open | after: 12 connect | 13th |
|---|---|---|---|---|
| tip 1 | 33,726 | 12 | 12 | 1013 |
| tip 2 | 35,293 | 12 | 12 | 1013 |
| tip 3 | 33,909 | 12 | 12 | 1013 |
| control | 34,027 | 12 | 12 | 1013 |

## 2. Item 3: the waiter that hangs up

12 ghosts; 4 raw waiters hang up at 0.5 s; a 5th and 6th arrive at 1 s (logs/hangup.jsonl):

| hang-up | tip | control |
|---|---|---|
| FIN | 5th and 6th wait and get in at 8,005 / 8,006 ms; fds 25 -> 28 -> 26 after close; server conns 0 at the end | 5th and 6th refused 1013 at 1.0 s |
| RST | same, 8,007 / 8,008 ms | refused at 1.0 s |

Hang-up exactly as the probe resolves: the door closes on the probe ping and the waiter hangs up -3 to +3 ms around it, 300 trials each (logs/cap.jsonl, "race"):

| | got 101 | got `connected` | server count ever off | fds start / end | 13th afterwards |
|---|---|---|---|---|---|
| tip FIN | 120 | 120 | 0 | 37 / 38 | correct |
| tip RST | 111 | 92 | 0 | 37 / 38 | correct |
| control FIN | 125 | 125 | 0 | 37 / 38 | correct |
| control RST | 97 | 90 | 0 | 37 / 38 | correct |

The 13th afterwards was refused while 12 were held, and admitted at 8.0 s once they were dead.

10,000 newcomers that connect and hang up. 12 healthy sockets at RTT 2 s, 200 at a time, each hanging up after 0 to 2.5 s by FIN, RST or destroy in rotation (logs/cap.jsonl, "abortstorm"):

| | took | refused 1013 | admitted | fds before / after | RSS | CPU | resources after | sockets' listener shapes after |
|---|---|---|---|---|---|---|---|---|
| tip | 64.5 s | 9,870 | 0 | 37 / 39 | 210 -> 230 MB | 4,710 ms | same as before, except the 2 PipeWrap + 1 ProcessWrap that control also shows | 12 sockets, all identical to before |
| control | 63.6 s | 9,900 | 0 | 37 / 39 | 206 -> 225 MB | 4,190 ms | same | same |

Afterwards, freeing one place admitted exactly one newcomer, and the next was refused.

Graceful shutdown (SIGTERM; time to process exit; logs/shutdown.jsonl, shutdown-holder.jsonl):

| scene | tip | control |
|---|---|---|
| idle | 55 ms | 57 ms |
| 12 healthy | 55 ms (clients got 1005) | 54 ms |
| 12 ghosts held | 2,070 ms | 2,071 ms |
| 12 ghosts + 4 waiters mid-probe | 2,125 ms | 2,177 ms |
| 12 ghosts + 4 waiters that half-closed | 2,086 ms (waiters closed at once) | 2,134 ms |
| mid-probe at RTT 6 s + 4 waiters | 2,113 ms | 2,118 ms |

No hang in any scene. Every test process also exited cleanly (section 5).

## 3. Regression (tip2 vs control2, live)

| check | tip | control |
|---|---|---|
| B3: message typed in a refused window | banner "Too many Sanctum windows are open. Close one and this one will reconnect. · 1 message queued", not shown while refused, delivered once, shown once | same |
| Reply throttle: 100,000 counted frames | 120 pong + 1 rate_limited | same |
| Reply throttle: 100,000 junk frames | 1 invalid_message + 1 rate_limited | same |
| Frame size | 511 KB voice processed; 513 KB and 1 MiB - 1 get message_too_large and the socket stays; 1 MiB + 1 gives 1009 in 5 to 6 ms; 50 MB gives 1009 in 150 ms; 2 MiB of fragments gives 1009 in 10 ms; deflate not negotiated | same |
| Recorder through a reply | recording kept (audio frames 8 -> 15); "Stop recording" and "Stop generation (Esc)" shown; tap gives 1 voice_stop, 1 Groq stub call, the dictation shown once, no stop_generation | same |
| Rooms at rest, ember and library x 1440 and 390, fresh data, dpr 2, page and composer | 8 pairs, 0 differing pixels (logs/rest2-diff.json, shots/rest/) | |

The delta's file list has no CSS, theme or skin file: UPGRADE.md, docs/CONFIGURATION.md, ws.ts, ws-socket-cap.test.ts and chat.socketRefused.test.ts only.

Logs: logs/q13b-*.txt, c1c3.txt, c3-*.txt, d-tip2.jsonl, d-ctl2.jsonl.

## 4. Docs

Checked against the measurements; true:

- Nothing is ended below 12; a stall there is left to the 30 s heartbeat (section 1).
- At the cap, the heartbeat-waited reap comes first, then the probe.
- Any pong, frame or close counts as life.
- A slow link with data queued can look dead.
- Up to 8 s; about one round trip; 4 waiting; a newcomer that gives up frees its place at once (FIN and RST).
- The phone's `CONNECT_TIMEOUT_MS = 8_000` (origin/bash/phone-step2 packages/phone/src/aerie/socket.ts:49).
- 1.6 to 2 s phone cycle (pass 2's measurement, consistent with 30 attempts/min at RTT 1 s here).

Not mentioned, but not false: F1 and F2 (bytes before the 101 are discarded during the wait), and F3's bounded delay.

## 5. Tests and hygiene

- `npm run check` on the tip: exit 0. `npm run build`: tip, control and base all exit 0 (logs/check-t.txt, build-*.txt).
- Full vitest on the tip (prompts/wakes moved aside, $HOME/Documents/companion-home absent): 307 files, 5,052 passed, 2 skipped, 133 s, exit 0 (logs/vitest-full-t.txt). That is pass 2's 5,042 plus the 10 new tests.
- Repeated runs, one process each, 300 s hang guard (logs/flaky-unloaded.txt, flaky-loaded.txt). All 80 runs exited 0 and passed; none hung.

  | file | unloaded, 20 runs | under 6 busy loops on 4 cores, 20 runs |
  |---|---|---|
  | ws-socket-cap.test.ts (30 tests) | 26.2 to 26.9 s | 31.7 to 33.7 s |
  | chat.socketRefused.test.ts (13 tests) | 0.9 to 1.2 s | 3.0 to 3.9 s |

- Mutants: 14 on dc5b9b1's own lines, plus 9 of pass 2's survivors rerun against the new tests.
  - Killed: D1, D2, D4, D5, D7, D8, D9, plus pass 2's guard removed, reap patience off, probe ignores close, probe listeners never removed, reconnectAttempt not reset, queued line always singular, queued line always plural, and `_admitted` never cleared.
  - Survived: see F5.
- The three commits:
  - Author and committer are exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`.
  - Subject line only: no body, no trailers.
  - No email address in the diff. Capitalised words in the added lines include no personal names.
  - No route touched; POST /api/tts is untouched.

## Not verified

- The control run "raw client through the link simulator" (1,000 trials) was cut off by the background time limit after 6 of control's 8 runs. The tip side of all four first-frame variants is complete.
- Chromium first frames were run on the tip only.
- Other Node versions: D6's equivalence (no `resume()` needed) was measured on Node 22.23.5 only.
- Tenant and household mode; the real phone app; real radio links (simulator only).

## Network and stubs

- Start and end (sh3/netcheck-start.txt, netcheck-end.txt): only `lo`, 0 routes, example.com and api.anthropic.com unresolvable, 1.1.1.1 unreachable. Clean env (no proxy, no ANTHROPIC_* from the session).
- Servers used placeholder keys, with ANTHROPIC_BASE_URL at the local stub (127.0.0.1:27603).
- Stub counts at the end (sh3/stub-stats-end.json): model stub 66 requests (44 streaming), Groq TLS stub 2, other hosts 0. No real model or speech call was made.

## Cleanup

- Stopped only my own processes:
  - the 7 servers, by pid file (tip, ctl, base, tip2, ctl2, m2, and the shutdown-test instances, which exited on SIGTERM);
  - the stubs and link simulators, by their sh3 command lines;
  - the CPU burners, by recorded pid;
  - my own watcher loops;
  - the namespace holder.
- Removed worktrees sh3-t, sh3-c, sh3-b, sh3-m, sh3-t2, sh3-c2 and sh3-m2 with `git worktree remove --force`. Also removed the throwaway CA and leaf private keys, the scratch server HOME, and the moved-aside prompts/wakes copy.
- No other worktree was touched and no prune was run. Nothing was committed or pushed. The main checkout is untouched apart from .review/.
