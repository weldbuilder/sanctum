# Review: origin/bash/socket-hardening

Base: this branch sits on top of `origin/bash/voice-server-limits` (e2088b0, 27 commits of its own above main b35834a). Only the 15 commits
`e2088b0..89f56ae` are reviewed here (4107ce0 to 89f56ae). Load assumed: one household, a handful of windows and phones per person, so
the per-person cap of 12 is rarely reached; the code paths that matter most are the ones a phone hits after a network drop.

What this change does: The server now answers refused frames at most once a second, caps one frame at 1 MiB, and lets one person hold at
most 12 open sockets. At the cap it ends sockets that show no sign of life (an 8 s probe, or the heartbeat already waiting 8 s), keeps up
to 4 newcomers waiting before their handshake, and refuses the rest with close code 1013. The rooms app backs off 10/20/30/60 s on 1013,
says why in the banner, sends queued messages only after the server's `connected`, and keeps the voice recorder mounted while a reply streams.

## Should fix

1. **A second "free my place" path that the close handler already covers** (`packages/backend/src/services/ws.ts:132-133, 191-193, 224-226, 587, 851, 856, 866`)
   - **What this is:** Each socket carries `release()`, called from close, error and the heartbeat, and `reapGhosts`/`probe` also delete the socket from the set by hand right after `terminate()`.
   - **Problem:** The cap only counts sockets whose `readyState` is OPEN (`countOpen`, :178). `terminate()` sets CLOSING at once (ws 8.22 `websocket.js:514`), and an `'error'` always moves the socket to CLOSING before it is emitted and is always followed by `'close'` (`receiverOnError` :1227, `socketOnError` :1418). So the place is already free the moment any of these calls run, and the close handler removes the socket from the set. The field only exists because the first design (5f5b633) needed it; the `?.` at :866 is there only for refused sockets that never got one.
   - **Fix:** Drop the `release` field and its doc, put `registry.remove(extWs.userId, extWs)` back in the close handler, and delete the calls at :856 and :866 and the two `this.connections.get(userId)?.delete(ws)` lines. Tests that read `getCount()` straight after a terminate already use `waitUntil`; check the one at `ws-socket-cap.test.ts:136`.
   - **If we skip it:** Two ways to free a place stay in sync by hand; the next change to one is easy to miss in the other. About -7 lines.

2. **`admitted()` is a leftover wrapper from the first design** (`packages/backend/src/services/ws.ts:589-599, 858`)
   - **What this is:** `onConnection` refuses the socket at the cap, then calls `admitted(); return;` and declares `function admitted()` around the rest of the handler, unindented.
   - **Problem:** The wrapper made sense when a socket could wait inside `onConnection` (5f5b633: `if (hasRoom()) { admitted(); return; }`). Now the place is decided at the upgrade and the refusal already returns early, so the wrapper only adds an odd hoisted function with a body at the wrong indent level.
   - **Fix:** Delete `admitted(); return;`, `function admitted(): void {` and its closing `}` at :858. While there, move the cap check to the top of `onConnection` (before `bindVoiceRecording` and the other setup a refused socket never uses), and write it as `if (!registry.hasRoom(extWs.userId))` so it reads like the upgrade check.
   - **If we skip it:** The next reader has to work out why a function is declared after a `return`. About -4 lines.

3. **The 1013 refusal is written twice, with a dead try/catch** (`packages/backend/src/services/ws.ts:534-537, 591-594`)
   - **What this is:** `proceed(false)` and the cap check in `onConnection` both do `on('error', () => {}); try { close(1013, reason) } catch { terminate() }`.
   - **Problem:** `close()` on a freshly upgraded OPEN socket with a valid code and a 25-byte reason cannot throw (ws throws only for an invalid code or a reason over 123 bytes), so the catch never runs. The two copies must change together.
   - **Fix:** One helper next to `refuseFrame`: `const refuseSocket = (ws: WebSocket) => { ws.on('error', () => {}); ws.close(SOCKET_REFUSED_CODE, SOCKET_REFUSED_REASON); };` and call it in both places.
   - **If we skip it:** A change to the refusal (reason text, logging) lands in one place only. About -4 lines.

4. **Two new test files each build their own copy of the same loopback server** (`packages/backend/src/services/ws-limits.test.ts:1-73`, `ws-socket-cap.test.ts:1-87`)
   - **What this is:** Both files mock config with the same block, start an http server plus `createWebSocketServer`, and define a `dial()` with `until`/`gone` polling helpers. `ws-voice.test.ts` and `ws-voice-double-send.test.ts` already had two more copies; this branch adds the third and fourth.
   - **Problem:** The config mock and the client helper must change together whenever the config shape or the handshake changes (this branch already had to touch `ws-voice.test.ts`). `ws-limits.test.ts` never reaches the cap, so it does not need its own server.
   - **Fix:** Move the two `describe` blocks of `ws-limits.test.ts` into `ws-socket-cap.test.ts` (add `raw`, `settle` and `errors` to its `Sock`; `connect()` is `join()` plus a `connected` check). Delete `ws-limits.test.ts`.
   - **If we skip it:** Four copies of the harness drift apart. About -55 lines.

5. **Backend cap tests that repeat each other** (`packages/backend/src/services/ws-socket-cap.test.ts:140-148, 164-173, 270-280`)
   - **What this is:** Per-finding tests from the three redesign rounds.
   - **Problem:** :140 (12 live, 13th refused, all 12 untouched) is fully covered by :252, which checks the same and also timing and the heartbeat flag. :270 is :252 again with a 1000 ms lag and 3 s patience; no code path differs. :164 (12 recording sockets, 13th refused) is covered by :315 plus :150 (a recording socket is never pinged or ended).
   - **Fix:** Delete those three tests.
   - **If we skip it:** About 4 s more test time with real timers, and three more tests to update on the next change. About -30 lines.

6. **Frontend refusal tests that repeat each other, and one Composer test that copies another file's setup** (`packages/frontend/src/store/chat.socketRefused.test.ts:89-94, 116-122, 136-142`; `packages/frontend/src/components/Composer.recorderMounted.test.tsx:1-31, 59-67`)
   - **What this is:** Tests added one per review finding.
   - **Problem:** :89 (banner shows the sentence) is contained in :144 (sentence plus queued count). :136 (attempt count is 2 after two refusals) is the first half of :169. :116 (open but not accepted, message queued) is the middle of :154. In `Composer.recorderMounted.test.tsx` the 25-line react/zustand mock block is a copy of `Composer.dictation.test.tsx:7-26`; `useChatStore` is imported only to be `void`ed at :67; and the third test (:59) repeats the first test's middle step.
   - **Fix:** Delete chat.socketRefused :89, :116 and :136. Move the first two Composer tests into `Composer.dictation.test.tsx` (add one `VoiceRecorder` import) and delete the new file.
   - **If we skip it:** A third copy of the mock setup to keep in step, and three tests that fail together for one cause. About -50 lines.

7. **The 1013 close code is defined on both sides** (`packages/backend/src/services/ws.ts:101`, `packages/frontend/src/store/chat.ts:99`)
   - **What this is:** `SOCKET_REFUSED_CODE` on the server and `SOCKET_REFUSED_CLOSE_CODE` in the rooms app, both 1013.
   - **Problem:** It is part of the protocol between the two, and `packages/shared/src/protocol.ts` exists for exactly that. If one changes, the app silently falls back to the fast retry pace.
   - **Fix:** Export one `SOCKET_REFUSED_CODE = 1013` from `packages/shared/src/protocol.ts` and import it in both places.
   - **If we skip it:** A drift the tests would not catch (each side tests its own constant). About -1 line.

## Nice to have

8. **Registry leftovers nobody calls** (`packages/backend/src/services/ws.ts:188-196, 253, 256, 262, 370-372, 403, 555`)
   - **What this is:** Small pieces that each redesign left behind.
   - **Problem:** The facade's `countOpen`, `reapGhosts` and `probe` have no caller outside the registry (after fix 2, `countOpen` is internal too). `reapGhosts` returns a count no one reads and takes a `now` no one passes. `refuseFrame` is exported and takes `now`, but no test imports it. In `admit`, the first `hasRoom` line repeats the check its only caller made one line earlier (:542), `abort` is optional though the only caller always passes one, and both `abort?.aborted` checks repeat what the caller checks; the caller's `!gone.signal.aborted` is itself implied by `!socket.destroyed` (abort only follows a destroy or a close).
   - **Fix:** Delete those facade methods, the return value and `now` parameters, the export, the first `hasRoom` line and the two `aborted` checks; make `abort` required.
   - **If we skip it:** Readers assume each guard catches a real case. About -10 lines.

9. **Guards for throws that cannot happen in `probe`** (`packages/backend/src/services/ws.ts:193, 226, 238, 240-241`)
   - **What this is:** `try { ws.ping() } catch { pending.delete(ws) }`, `setTimeout(finish, pending.size === 0 ? 0 : …)` with a comment explaining why, and `try { ws.terminate() } catch`.
   - **Problem:** Every socket in `pending` is OPEN; ws `ping()` throws only while CONNECTING and `terminate()` never throws. So `pending` cannot be empty at the timer line.
   - **Fix:** Call `ws.ping()` and `ws.terminate()` plainly and use `setTimeout(finish, socketTuning.probeMs)`; drop the comment.
   - **If we skip it:** A comment and a branch that explain a case that does not exist. About -2 lines.

10. **A second refusal counter beside `reconnectAttempt`** (`packages/frontend/src/store/chat.ts:102-105, 206-207, 371, 1001, 1023, 1027`)
    - **What this is:** `_refusals` counts 1013 closes and is reset on `connected`, exactly like `reconnectAttempt`, which now also counts up across refusals.
    - **Problem:** The two differ only when ordinary drops and refusals mix, where the attempt count gives a slightly longer back-off, which is fine for this purpose. `Math.max(refusals, 1)` guards a 0 that cannot reach it. `onopen` keeps the notice with a conditional spread, then `connected` clears it; clearing `lastError` only on `connected` does the same with no condition.
    - **Fix:** `getRefusedDelay(attempt)` with `delays[Math.min(n, delays.length) - 1]`, delete `_refusals`; in `onopen` drop `lastError` from the `set`, and in `connected` use `set({ reconnectAttempt: 0, lastError: null })`.
    - **If we skip it:** Two counters to keep in step. About -6 lines.

11. **Tests that pin a constant instead of behaviour** (`ws-limits.test.ts:76, 141-143`; `ws-socket-cap.test.ts:97, 250, 357`; `chat.socketRefused.test.ts:48`)
    - **What this is:** `expect(RATE_LIMITED_REPLY_MS).toBe(1000)`, `expect(WS_MAX_PAYLOAD_BYTES).toBe(1024 * 1024)`, `expect(SOCKET_PROBE_MS).toBe(8000)`, `expect(MAX_WAITING_NEWCOMERS).toBe(4)`, `toBe(1013)` right after `toBe(SOCKET_REFUSED_CODE)`, and the notice sentence typed out a second time.
    - **Problem:** They repeat the source line; the behaviour tests around them already use the real values (the 1009 test sends `WS_MAX_PAYLOAD_BYTES + 1`, the once-a-second test waits `RATE_LIMITED_REPLY_MS`).
    - **Fix:** Delete them.
    - **If we skip it:** Every tuning change means editing the number twice. About -6 lines.

12. **`reapGhosts` is a fast path the probe already covers** (`packages/backend/src/services/ws.ts:184-197, 254-255, 869`; tests `ws-socket-cap.test.ts:329-347, 376-397`)
    - **What this is:** At the cap, sockets the 30 s heartbeat has already waited on for 8 s are ended at once, before the probe. It needs `pingedAt` on every socket.
    - **Problem:** The probe that runs next pings the same sockets and ends them if they stay silent, so the only gain is that the newcomer gets in up to 8 s sooner in the rare case "cap full and the heartbeat already found a dead one". This is not a limit; the cap, the 4-waiter limit and the probe stay. The trade-off is real for the phone: its 8 s connect timeout matches the probe (UPGRADE.md:354), so without the fast path the phone would more often need a second attempt.
    - **Fix (only if that extra wait is acceptable):** Delete `reapGhosts`, `pingedAt` (field, init, heartbeat line), the reap lines in `admit`, the three tests that set `pingedAt` by hand, and the sentence in docs/CONFIGURATION.md.
    - **If we skip it:** Two paths that both end dead sockets at the cap. About -55 lines.

13. **Long comments and docs that say the same thing twice** (`packages/backend/src/services/ws.ts:76-82, 86-90, 93-98, 103-110, 130`; `packages/frontend/src/store/chat.ts:94-98`; `VoiceRecorder.tsx:20-24`; `UPGRADE.md:353-354`)
    - **What this is:** 5 to 8 line doc blocks on single constants, telling the history of each redesign (measured reply counts, chunk sizes, phone timeouts).
    - **Problem:** The ws.ts block above `pingedAt` says "(or a probe)", which stopped being true in b4f0086: the probe no longer sets it. UPGRADE.md:353 repeats the whole CONFIGURATION.md section, and :354 is a to-do list for the phone branch, not upgrade notes.
    - **Fix:** One line of "why" per constant; fix the `pingedAt` comment; cut UPGRADE.md:353 to two sentences with a link to CONFIGURATION.md and move :354 to the phone branch's issue.
    - **If we skip it:** Stale comments mislead the next person. About -25 lines.

Verdict: Ship.
Lean: -255 lines possible.
Not checked: the proposed deletions were not applied and run (fix 1 relies on ws 8.22's terminate and error order, read in node_modules); the full test suites were not run.
