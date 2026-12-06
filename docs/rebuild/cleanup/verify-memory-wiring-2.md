DO NOT SHIP

# Verify 2: "A recalled node is marked said only for the session that finished the turn carrying it" (86a1bb9..83b65e6)

Tip checked: 83b65e6 (fetched `origin/bash/memory-wiring` by name). Everything below was run or read by me unless it is marked "inferred".

The commit does what it says. B1 and B2 from the first verdict are fixed. I replayed both through the real Codex and dsh adapters with the SDK stubbed, and both pass. I found no interleaving in which the marks claim that a session holds a node it never received.

One withholding path is left: **compaction**. It is not new in this commit. It has been on the branch since 346ae8f, and origin/main does not have it. It is reachable with the default Codex settings. So it blocks merging the branch, not this commit's design.

## Blockers

### B1. A compacted session keeps its id and its marks, so a node said before compaction is withheld from then on

How the stub tracked truth: it recorded, per session id, every input that session received. The scratch test `compaction keeps the id` passes at the tip, and that pass proves the withholding:

1. Codex with rolling off (the default: `rolling.codex` is falsy). Turn 1 starts session S1. Recall returns node X. The prompt carries X. The turn completes and `said('S1')` marks X.
2. Later turns resume S1. Over time the context reaches Codex's auto-compact limit. Codex compacts in place, keeps thread id S1, and replaces older history with a summary that may not hold X's line.
3. The next turn resumes S1. `wasInjected(th, 'S1', 'X')` is true, so X is skipped. S1's context no longer holds X, and the turn never gives it again. X stays withheld for the rest of S1's life, which is until the session changes, the record is evicted, or the app restarts.

What Sanctum can see on each provider:
- **Codex:** it cannot see compaction. The SDK's `ThreadEvent` union (`node_modules/@openai/codex-sdk/dist/index.d.ts:167`) has no compaction event, and `translate` in codex.ts ignores anything else. The bundled `codex` binary contains `model_auto_compact_token_limit`, `auto_compact_token_limit` and `ContextCompacted` (I read this with grep on the binary). From that I infer that auto-compaction is built in and on for models that set a limit.
- **dsh:** it cannot see compaction either. I read `@deepseek-ai/dsh-compaction-basic@0.2.1-alpha.2` (pack only, not run). Its README says "The shipped dsh base enables it by default" (`auto` defaults to true, threshold 0.8 of the window, about 16% kept verbatim). The headless JSON stream (`dsh-headless` json-stream) emits only `status`, `thinking`, `text`, `tool_call`, `tool_result`, `session` and `final`. Sanctum's overlay (dsh-exec.ts `buildOverlay`) does not disable compaction. dsh non-rolling needs `rolling.dsh: false`, because the default is rolling on.
- **Claude:** only the Mind state line is affected, because Claude with rolling off has no node marks. Auto-compact is off unless `agent.auto_compact` is set (agent.ts:866). When it is on, agent.ts already sees `compact_boundary` (agent.ts:1313) but does not drop the record.
- **Rolling modes** (all providers) use no marks, so their own summarising is unaffected.

History:
- At 346ae8f and 86a1bb9 the same hole existed. Marks there reset only when the session id changed, and compaction keeps the id.
- On origin/main it does not exist. `recallForPrompt` on main has no once-per-session filter, and there is no "Mind line only when it changed" rule.

Likelihood and impact:
- It happens only in long threads, which are the threads the once-per-session rule exists for.
- After that, the node is withheld for the rest of the session, not just once. The summary may keep the gist, but the recalled line is gone.
- This is the withholding direction, and the brief counts that as a blocker. That is why I block on it rather than note it.

Smallest fixes (suggestions, not tested):
- (a) Give each held node the session turn on which it was said. A node counts as held only within the last K turns, with K small enough that those turns sit inside the part compaction keeps verbatim. This is about 5 lines in memory-state.ts. It needs no detection, and the worst case is a bounded withhold.
- (b) Drop `once` altogether, as on main. The live-window filter already stops verbatim repeats. The cost is a repeated block in resumed sessions, which is a nuisance only, and the change deletes code.
- For the Claude Mind line, clear the thread's record on `compact_boundary` in agent.ts (one line, plus a tiny delete function in memory-state.ts).

Dropping the record when a compaction event is seen is not possible on Codex or dsh, because neither exposes such an event.

## Smaller findings

1. **Mutant M3 survives every suite.** M3 writes marks when the turn did not complete (finish runs after a normal stream end with `completed=false`, i.e. `turn.failed` / `turn_end` error). No test kills it, mine included. In my stub model it does no harm, because the session had received the prompt before it failed. Inferred: Codex and dsh persist the user message at turn start. Still, nothing pins the `if (state.completed)` guard. A codex or dsh test where the failed run never recorded the prompt would pin it.
2. **Mutant M5 survives the branch suite.** M5 drops `!turnErrored` from the agent.ts Mind mark. agent.ts:1406 has no test on the branch. My scratch test `vc-agent-mind-mark.test.ts` kills it.
3. **The Claude Mind line is marked on a stop and on a pre-output failure surfaced without a fallback.** agent.ts gates only on `turnErrored`. The router yields a surfaced failure rather than throwing, so `turnErrored` stays false (router.ts:196-199). The mark is correct only if the Claude session saved the user prompt with the hook's `additionalContext` before the failure or stop. I infer that it does. A stop during the hook's Mind fetch (at most 6 s) leaves no session id: the router throws on abort before commit and drops the buffered init. So that stop writes no mark (read, not run). The effect is limited to the state line until its text changes.
4. **`setup-apply.test.mjs` fails once in the full suite.** The test is "lists the ratification ledger…". It fails in and out of the namespace, and its file is untouched by this diff. The test makes its ledger folder under `process.cwd()`, and my worktree sat under /tmp. Inferred: the setup flags a /tmp folder as reachable by the Codex sandbox, so this is environmental. Also, `setup-walk.test.mjs` was skipped (42 tests) in this environment.

## Sequences (all through the real adapters; Codex SDK, `runCodexExec`, `runDshExec`, Revien and the Mind stubbed; real `memory-state`, real threads table)

After every step, the check compared what the marks claim the thread's current session holds against what the stub recorded that session as receiving.

| Sequence | Provider | What each session truly received | Marks claim | Result |
|---|---|---|---|---|
| B1 exact: no id, Codex fails before output, fallback answers, wake starts T1, next turn resumes T1 | Codex, dsh | T1: wake only, then X and L | nothing for T1, so X and L are sent | fixed |
| B1 variant: fails after `thread.started` (T0 got X), fallback, wake starts T1, resume T1 | Codex, dsh | T0: X; T1: X | no mark for T0; T1 gets X | fixed |
| B2: rolling on, then off: C1 twice; on and off again, C2; again, C3 | Codex, dsh | C1, C2 and C3 each got X and L once | held only within the same Cn | fixed |
| Resumed S1 fails before output, fallback answers | Codex | S1 holds X from before | S1 holds X | true |
| Wake resumes S1 (no memory) | Codex | S1 holds X | S1 holds X | true |
| Orchestrator freshSession wake, then T1 | Codex | T1 gets X | — | ok |
| Stop before `thread.started` | Codex | nothing | nothing | ok |
| Stop after `turn.completed` | Codex, dsh | S1 got X | no mark (repeat) | safe |
| Completed, then the stream throws on cleanup | Codex, dsh | S1 got X | no mark (X repeated, seen twice) | safe |
| Stream ends without `final` after `turn_end` completed | dsh | S1 got X | S1 holds X | true |
| Regenerate on S1 | Codex | S1 holds X | held | true |
| Another provider's id on the thread (dsh cannot resume a Codex id; a different D1 stored) | dsh, Codex | D1 gets X | nothing for D1 | ok |
| Late finish from old S1 after the thread moved to T1 (forced; the serial queue prevents it) | Codex | T1 got X | record S1 ≠ T1, so X is repeated | safe |
| Compaction in place on S1 | Codex | S1 summary has no X | S1 holds X | **withheld (B1)** |
| agent.ts Mind mark: success, error, no session id, Claude rolling, hook not fired, stop, forked id | Claude | — | marked only on success and stop, under the reported id | as designed |

Two sequences need no test, because the code rules them out:
- **Two turns in flight on one thread, and the same thread from two sockets:** not reachable. `QueryQueue` (agent.ts:186) runs one turn at a time per tenant.
- **Tenant switch:** `said` is `tenantLocal`, so there is no cross-tenant key.

## What held

- **The reported id equals the stored id equals the next resume id.**
  - Codex: `thread.started.thread_id` becomes `state.sessionId`, which goes on every message, which agent.ts stores (agent.ts:1061-1066, 1436).
  - dsh: the `session` event's id. An unknown `--session-id` is an error in dsh-headless ("an unknown id is an error", startup.js), so a foreign id never runs as a new session under an old id.
  - `rolling:<thread>` turns never mark, because `once` is undefined, and never resume.
  - The fallback reports `''` (openai-compat-harness.ts:187), so it never stores or marks a session.
- **`state.completed`.** Codex sets it only on `turn.completed`, and a tool-loop turn completes at the end. dsh sets it only when `turn_end` is `completed` with no stream error. A stop or a cleanup throw skips `finish()`, which gives a repeat, the safe direction. The Codex non-rolling path marks a completed turn even when stop came after completion, which is correct.
- **Caps.** Evicting a record or a node only causes repeats. Thread ids can be reused (Telegram and Discord ids are fixed), but a recreated thread starts with no session id, and session ids are fresh UUIDs. So a stale record never matches a new thread's session.
- **Deletion.** At 86a1bb9, `resetInjected` had callers only in `updateThreadSession`, `clearAllThreadSessions` and the two adapters' fresh-start reset, plus tests. None served thread deletion or tenant teardown. Grep at the tip finds no `resetInjected`, no `sentState` and no `TurnIds` imported from turn-memory. `clearAllThreadSessions` still nulls the ids, so reads with no id hold nothing.
- **Lean.** Each addition is needed:
  - `session` on the read functions: needed.
  - `state` on `markInjected`: needed for the Mind line.
  - `if (!session) return`: needed.
  - `HookContext.mindSent`: needed.
  - `TurnIds` moved to revien.ts: removes the earlier type-only import cycle, which is good.
  - Doc line: accurate.
  - Nothing added is unnecessary.
- **Runs at the tip.** All inside `unshare -Urn`. lo was brought up with a python ioctl. A loopback connect worked, and outside addresses gave "Network is unreachable". ANTHROPIC_* and proxy variables were unset.
  - `npx vitest run --maxWorkers=2` (load average about 10): 302 files, 4903 passed, 1 failed (environmental, see smaller finding 4), 45 skipped.
  - `npm run check`: exit 0. `npm run build`: exit 0.
  - Repeat runs: the 7 memory test files (codex-once, revien-recall, hooks-mind, recall-query, memory-scratch, revien-turns, revien-tenant) ran 20 times with 66/66 passing every time.
- **Mutants**, killed by (branch suite / my scratch):

  | Mutant | Branch suite | My scratch |
  |---|---|---|
  | M1: marks before the run | killed | killed |
  | M2: ignore the session id on read | killed (8 tests) | killed (11 tests) |
  | M3: mark when not completed | **survives** | **survives** |
  | M4: resumed id instead of reported id | killed | killed |
  | M5: drop the Mind-line condition | **survives** | killed |

- **Hygiene.** 83b65e6 has author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, a subject only, no body and no trailers. The added lines contain no emails, and the only names are Echo and Sam.
- **Archive-only.** The diff adds no Revien call and no delete.

## Not verified

- No live Codex, dsh, Claude, Revien or Mind.
- The following are inferred from the binary, the package text and my knowledge, not from a run:
  - that Codex auto-compacts in practice and keeps the thread id;
  - that dsh's headless profile mounts compaction-basic;
  - that the Claude SDK saves the user prompt before a failure or stop.
- I did not run the full suite at 86a1bb9 or on main this time. The setup-apply failure is attributed to the environment by reading the test, not by running it on a base.

Scratch tests (not committed) are kept in /tmp/claude-0/s/894422419477/scratchpad/vc-marks/tests/:
- `vc-codex-attack.test.ts` (14 tests)
- `vc-dsh-attack.test.ts` (10 tests)
- `vc-agent-mind-mark.test.ts` (7 tests)

Worktrees `vc-marks-tip` and `vc-marks-mut` were created and then removed. The main checkout was not touched, apart from this report.
