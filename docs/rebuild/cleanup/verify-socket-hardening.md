VERDICT: SHIP (no blocker; F1 and F2 are small follow-ups, F1 corrects a claim in the builder's report)

# Verify the cleanup of bash/socket-hardening (tip 8115d1a; compared with 48d4936, the merge before the cuts)

Everything that ran the app or the tests ran inside a loopback-only user+net+mount namespace (only `lo`, no routes, external connect "Network is unreachable", DNS fails; checked at start and end). The servers used placeholder keys and a local model stub; at the end the stub counted 30 model requests (20 streaming), 2 Groq requests to the loopback TLS stub, 0 requests to any other host. Worktrees vc-sock-t (8115d1a) and vc-sock-o (48d4936) were built (`npm run build`, both exit 0) and removed at the end. Scripts and logs: /tmp/claude-0/s/894422419477/scratchpad/vc-sock/ (vcsock-a.mjs scenarios, vcsock-s10.mjs, vcsock-throw.mjs, vcsock-b.mjs browser, vcsock-mutants.py, logs/). The servers had a read-only diag port: open sockets (from the upgraded sockets' readyState, sampled every 2 ms), `registry.getCount()`, `isUserConnected()`, upgrades still waiting, memory.

## Blockers

None. No place leaked and the cap was never exceeded in any run (sampled max open = 12, max waiting = 4, every run ended with "12 admitted, 13th 1013, free one, next admitted in about 10 ms").

## Findings (not blocking)

**F1. `getCount()` / `isUserConnected()` can lag 30 s, not 5 to 8 ms.** On the error path (a frame over 1 MiB, a bad opcode) ws sends its close frame and then waits for the peer; a peer that never answers and never sends FIN keeps the socket CLOSING until ws's 30 s close timeout. Before the cut, the `error` handler freed it at once. The place itself is free at once in both versions (the cap counts only OPEN sockets).

| measured (logs/a2-*.jsonl, s10-*.json) | tip 8115d1a | old 48d4936 |
|---|---|---|
| 12 open, one errors (1009 or 1002), peer silent: next newcomer | admitted in 1 to 2 ms; a 13th then gets 1013 | same |
| `registry.getCount()` (also `/api/health` `connections`) during the next 30 s | 13 while 12 are open, until 30.1 s | 12 |
| the person's only socket errors, peer silent: `isUserConnected()` | true for 29.1 s with 0 open sockets | false at once |
| 600 sockets that error and go silent | registry holds 600, 0 open, for 30 s, then 0; RSS the same as old | registry 0 |

Readers of the stale count:
- `push.sendIfOffline` (`push.ts:81`, called from `agent.ts:1556`): no push is sent during that window. This is the one wrong decision.
- `getUserPresenceState` (orchestrator pulse and triggers): says `idle` instead of `offline` during that window. It decides nothing beyond the `active` check, which is unaffected.
- `/api/health` and the `request_status` reply: they over-count.
- The outlook poller's idle clock and the hooks "is connected" line: they start up to 30 s late.
- Broadcasts, `getConnectionsForUser` and voice mode all filter OPEN, so they are unaffected.

It takes a protocol error from the person's own client, followed by that client going silent, so it is rare. Fix: one line, either `registry.remove(extWs.userId, extWs)` back in the `error` handler, or `isUserConnected`/`getCount` counting OPEN only. On the terminate path (heartbeat, probe, reap) the lag is one tick, as the builder said.

**F2. The back-off is longer after an ordinary drop (finding 10's intended trade-off). The docs no longer describe the usual path.** Real Chromium, with the house filled by raw sockets (logs/b-*.jsonl):

| sequence | tip | old |
|---|---|---|
| fresh page against a full house | 1013, then 10 / 20 / 30 / 60 s | same |
| connected, then a normal (4000) drop, then the house is full | 1 s, then 1013 and **20** / 30 / 60 s | 1 s, then 1013 and 10 / 20 / 30 / 60 s |
| after `connected` again, then the same drop | 1 s, then 1013 and 20 s (the count was reset) | 1 s, then 1013 and 10 s |

The usual way to meet a refusal is a window that drops and comes back to a full house, and on the tip that path never waits 10 s. After a long outage (several failed attempts) the first refusal waits 60 s at once. UPGRADE.md and docs/CONFIGURATION.md still say "10, 20, 30 and then 60 seconds". Either accept it and reword the docs ("10 s on a first attempt, longer after other failed attempts"), or count refusals from the drop.

**F3. Mutant survivors** (25 mutants, logs/mutants.jsonl; backend: ws-socket-cap, ws-voice and ws-voice-double-send tests; frontend: chat.socketRefused, ConnectionStatus, Composer.dictation and the store folder):
- *Reap patience halved* (`< probeMs / 2` in `reapGhosts`): survives. No test pins how long the heartbeat must have waited before the reap ends a socket at the cap.
- *Probe `finish` without the `voice.open` check*: survives (confirmed). It cannot be reached through the protocol. A recording starts only with a `voice_start` frame, `handleVoiceStart` sets `open` synchronously, and that same frame fires the probe's `message` listener, which removes the socket from `pending` first. No black-box test can close it. The minimal options are to delete the line, or to keep it as a guard that only matters if the `message` listener is removed. A test would have to open the recording without a frame (calling `ws.voice.start()` on the server side during a probe), which the harness cannot reach.
- *1 MiB raised to 2 MiB* and *patience 8 s changed to 4 s*: killed, but only by the constant-pinning tests ("the payload cap is 1 MiB", "the real patience is eight seconds"). Finding 11 had proposed deleting those, and the builder rightly kept them. If they are ever deleted these limits are unguarded.
- Killed:
  - cap 13;
  - waiter limit 5;
  - probe patience x2 and /2;
  - recording socket pinged by the probe;
  - recording socket ended by the reap;
  - waiter that sends a byte admitted;
  - waiter RST not handled;
  - waiting count released twice;
  - refusal reply every time;
  - close handler not freeing the place (48 tests fail);
  - cap counting CLOSING sockets;
  - second cap check removed;
  - refusal code 1000;
  - reap removed from `admit`;
  - queue flushed on open;
  - back-off constant;
  - back-off off by one;
  - `connected` not resetting the attempt count;
  - `connected` not clearing the banner;
  - refusal using the ordinary back-off.
- I did not have the builder's mutant table, so these are my own mutants.

**F4. phone-step2 conflicts.** `git merge-tree 8115d1a origin/bash/phone-step2` conflicts in UPGRADE.md, docs/CONFIGURATION.md, voice-recording.test.ts, ws.ts (3 blocks), shared/index.ts and shared/protocol.ts. The same six files conflict against the cleaned voice-server-limits tip 9d97703 alone. phone-step2 contains the uncleaned voice tip e2088b0 and neither 9d97703 nor any socket-hardening commit. The conflicts come from the voice cleanup (`VoiceEndReason` against `TranscriptionReason`, the import line, the cancel handling, the prosody `finally`). Socket-hardening adds no conflicting file (inferred from the identical file list).

## Item 1, the main risk: the place is freed by the close event alone (live, raw sockets, tip and old side by side)

| scenario | tip | old |
|---|---|---|
| 12 live; 50 refused sockets that never answer the close and never FIN | zombies counted 0 (12 open, 50 CLOSING), registry 12; freeing one live socket let a newcomer in at 6 ms; zombies ended at 25 s (heartbeat; at most the 30 s close timeout) | same, 27 s |
| error (1009 / 1002) with no close for 40 s | see F1 | |
| half-open: 12 sockets in a child process, then SIGSTOP (no FIN, no RST) | 13th admitted at 8,002 ms; afterwards 1 open, registry 1 | 8,003 ms, same |
| RST mid-frame at the cap | place free at once, newcomer in at 1 ms | same |
| RST mid-frame during a probe (12 paused ghosts) | waiter admitted at 8,002 ms, registry 1 | 8,003 ms |
| 3,000 cycles in 6 s: FIN, RST, clean close, close before the 101, half a frame then RST, error then destroy | open 0, registry 0, active resources 5 to 5, RSS 232 to 266 MB; legit check passes | open 0, registry 0, 5 to 5, 234 to 267 MB; passes |
| 12 dead + 300 newcomers at once | 296 1013 within ms, 4 waited and were admitted at 8,035 ms; sampled max waiting 4, max open 12 | 296 / 4 at 8,028 to 8,032 ms; 4; 12 |
| waiter hangs up -2 to +2 ms around its admission (11 live + a door that RSTs on the probe ping), 200 trials FIN/RST | 98 connected, 102 never got the 101; trials with the count off: 0; afterwards 6 newcomers vs 12 ghosts: 4 admitted at 8.0 s, 2 refused at once (no waiting-count leak) | 104 / 96; 0; same |
| 12 silent sockets each holding a recording | 13th refused in 1 ms, 0 pings sent to them, 0 ended | same |
| 11 recording + 1 silent plain | 13th admitted at 8,009 ms, 0 recording sockets ended, the plain one ended | 8,002 ms, same |
| Chromium against 12 dead raw sockets | connected at 8.4 s, no banner | 8.4 s |

Throws (item 2, logs/throw.json; ws 8.22 server sockets, Node 22.23.5). None of these threw and there were 0 uncaught exceptions:
- `ping`, `terminate` and `close(1013)` in OPEN, in CLOSING (after `terminate` and after `close`) and in CLOSED;
- the same three on a socket whose stream was destroyed in the same tick (readyState still OPEN);
- `ping` and `terminate` after a peer RST, in the same tick and 5 ms later;
- `ping` and `terminate` after a receiver error;
- `terminate` called twice;
- 2,000 pings to a peer that stopped reading.

Both live servers stayed up through every run with no uncaught error in their logs. `reapGhosts` iterating the live Set is safe: `terminate()` closes asynchronously (`socket.destroy()`, the close comes a tick later), so nothing is deleted during the loop. A deletion would be safe in a JS Set anyway.

## Item 2, the same behaviour otherwise (tip against old)

| check | tip | old |
|---|---|---|
| 13th against 12 live | 1013 "Too many windows are open" in 3 ms | 1013, same reason, 5 ms |
| 286,600 junk frames in 2.5 s | 1 invalid_message, 3 rate_limited (at 2, 27, 1,027, 2,027 ms) | 1 + 3 (3, 6, 1,004, 2,004 ms) |
| 5 text frames of 20 KB | 1 message_too_large | same |
| 1 MiB + 1 | 1009 in 1 ms | 1009 in 0 ms |
| just under 1 MiB | socket stays, 1 reply | same |

## Item 3, the rooms app in Chromium

- **Banner while refused:** "Too many Sanctum windows are open. Close one and this one will reconnect. · 1 message queued". Identical on tip and old.
- **The queued message:** sent exactly once, in the same tick as `connected`, and stored once. Same on old.
- **After `connected`:** the banner is cleared.
- **The reset:** confirmed (the count starts again after `connected`). The delays are in F2.
- **Recorder during a streaming reply:** "Stop recording" and "Stop generation (Esc)" both present, audio frames kept flowing (9 on tip, 8 on old), no `voice_stop` sent.

## Item 5, the merges and the docs

- **48d4936:** five of the files both sides touched equal git's automatic merge byte for byte. In ws.ts, the lines the merge added on top of 89f56ae are exactly the voice side's changes, and the conflict was resolved by keeping this branch's constants and dropping the voice re-export (which the voice side had removed).
- **Voice files at the tip:** voice-recording.ts, voice-transcribe.ts and voice-end.ts are identical to 9d97703.
- **The base's fixes are present:** the prosody `finally` (`clearTimeout` plus `prosodyAbort.abort()`), and the two lists ("started" and "answered as lost").
- **The diff 9d97703..8115d1a in ws.ts** removes only this branch's own lines.
- **The docs:** every limit appears once, and the numbers match the constants (60 s, 24 MB, 10,000, 30 min, 600 a minute, 48 MB, 3, 72 MB, 300 s, 5, 12, 4, 8 s, 1 MiB, 1013, 1009, 120 a minute, once a second).
- **"Not capped" is gone.** "A person may hold at most 12 open connections" is true per registry: per companion in household mode, per tenant in tenant mode, and CLOSING sockets do not count.
- **The "not a promise about total memory" line** still holds: 12 x 24 MB of open recordings is 288 MB per registry, beyond the 72 MB process cap. It states no number, so nothing in it is wrong.
- **The only inaccuracy** is the back-off sentence (F2).
- **The to-do list for the phone app that was removed from UPGRADE.md**, quoted so it is not lost:
  > What the phone app needs (it is on its own branch and is not changed here). Against a full house it still reconnects about every 1.6 to 2 seconds (measured), shows no sentence, and sends its queued messages on open. It needs: (1) send the queue when the server's `connected` message arrives, not in `onopen`; (2) read the close code in `onclose`, and on 1013 back off 10, 20, 30 then 60 seconds (do not reset the attempt count in `onopen`) and show one plain sentence, with the queued count beside it; (3) its own connect timeout (`CONNECT_TIMEOUT_MS`, 8 seconds) abandons an attempt at the very moment the server would admit a waiting newcomer after clearing 12 dead connections, so either wait longer than the server's patience (10 seconds is suggested) or expect to get in on the next attempt.

## Item 6, tests on the tip (in the namespace, prompts/wakes moved aside and put back)

- **`npm run check`:** exit 0.
- **`npm run build`:** exit 0.
- **Full `npx vitest run --maxWorkers=2`:** 306 files, 5,046 passed and 2 skipped, exit 0, 232 s. The load average was 3.75 before and 7.94 after.
- **Socket and voice files, 10 runs:** ws-socket-cap, ws-voice, ws-voice-double-send, voice-recording, voice-transcribe, chat.socketRefused, Composer.dictation and VoiceRecorder. 157 tests per run, 10 of 10 passed, 36 to 39 s per run, load 2.7 to 6.0.

## Item 8, hygiene

- **The 32 commits in 89f56ae..8115d1a:** author and committer are all exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, the messages are subject only, and there are no trailers.
- **The diff 89f56ae..8115d1a:** no email address in the added lines, and no personal names among its capitalised words (Hume is the provider).

## Item 9, lean (one line each)

- Nothing was added that should not exist. `refuseSocket` (one line) replaces two copies, and `SOCKET_REFUSED_CODE` lives in shared.
- The five "every order" tests are new but each guards the close-only freeing (the "close handler does not free the place" mutant fails 48 tests).
- Optional: the unreachable `voice.open` check in the probe's `finish` (F3) could go.

## Not verified

- Tenant and household mode; the real phone app; real radio links.
- Other Node or ws versions.
- My mutants were run on the tip only, not on 48d4936. I did not have the builder's mutant table.
- No skin, theme or CSS file is in the diff, so no screenshots of skins were taken. Two functional screenshots are in vc-sock/shots.
