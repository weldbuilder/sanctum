DO NOT SHIP

# Verify: cleanup of origin/bash/memory-wiring (346ae8f..86a1bb9)

Tip checked: 86a1bb9 (fetched `origin/bash/memory-wiring` by name). Everything below was run or read by me unless marked "inferred".

## Blockers

### B1. The finding 1 fix makes a memory get withheld in one sequence (a regression from 346ae8f)

The new rule (`db.ts` `updateThreadSession`: reset only if a previous id existed and differs) keeps every mark when a thread goes from no id to its first id. But a mark is not tied to a session. A mark left by a turn that never stored a session id is carried into a different session that never saw the node.

Example (traced in router.ts, codex.ts and agent.ts):
1. A thread on Codex with rolling off has no session id. The person's turn runs: `codex.ts:L288` resets, `turnMemory` recalls node X and marks it (`once: true`). Codex then fails before any output (rate limit, auth, network, a hang, or the person presses stop before `thread.started`). With a fallback brain, the router drops the primary's buffered messages, including its init message (`router.ts:L262-268`). The fallback answers with X in its prompt, because it uses `rolling: true`, which neither filters nor marks. The fallback's session id is `''` (`openai-compat-harness.ts:L187`), so the thread still has no session id. The mark {X} stays.
2. A wake lands on the same thread. This is common, because wakes target the daily thread. The turn is autonomous, so `useMemory` is false and the adapter's reset at `codex.ts:L288` does not run. Codex starts a fresh session T1 with no memory. At the end of the turn, `updateThreadSession(th, T1)` runs. The old id was null, so the mark {X} is kept.
3. The person's next turn resumes T1. `wasInjected(X)` is true, so X is skipped. T1 has never seen X. X stays withheld for the whole life of T1.

Proof: I wrote a test in my own worktree (not committed). It marks X, calls `updateThreadSession('th','T1')` from null and expects the mark to be gone.
- At 346ae8f: passes. The old rule reset on any change.
- At 86a1bb9: fails (`expected true to be false`).

The reviewer's rule (reset only on null) has the same hole. A sound fix ties the reset to a fresh session rather than to the id write. For example, do the adapter's `if (!rollingOn && !resumeId) resetInjected(...)` outside `if (useMemory)` in codex.ts and dsh.ts. Then every fresh Codex or dsh session clears the marks, wakes included. (Suggestion only; I did not test it.)

### B2. The original finding 1 bug still fires when rolling is switched off on Codex or dsh

e4f73be put back the reset on "previous id differs". In practice that reset fires on one path: a rolling turn stores the fixed id `rolling:<thread>`. This happens at `codex.ts:L301` and `dsh.ts:L342`, and `agent.ts:L1434` stores it because `claudeRolling` is false for those adapters.

When rolling is then switched off:
1. Turn 1 starts fresh. `resumeId` is undefined for `rolling:` ids, so the adapter resets.
2. Turn 1 marks X.
3. At the end of the turn, `updateThreadSession(th, C1)` runs. The old id was `rolling:th`, which differs, so the marks are wiped.
4. Turn 2 resumes C1 and X is injected again. The Mind state line is sent again too, because `resetInjected` also clears `sentState`.

This is exactly the bug in finding 1, once per switch-off. The adapter already resets on every fresh start, so this end-of-turn reset adds nothing on Codex or dsh.

Proof: same test file, case A. It fails at both 346ae8f and 86a1bb9. It would pass under a67a0a8's null-only rule.

Effect: the model is given the memory twice. Nothing is withheld here. It is a blocker only because it is the bug the fix claims to close.

## Smaller findings

1. **History shape.** a67a0a8 is a red commit. At a67a0a8, `revien-turns.test.ts` "a thread's session changing" fails: 1 failed, 43 passed across that file and db.test.ts (I ran it). e4f73be then reverses half of a67a0a8. Someone reading the history sees a fix and then a partial undo. Bisect lands on a red commit. Neither commit can be dropped alone: dropping e4f73be leaves the failing test, and dropping a67a0a8 conflicts. This breaks the brief's "one commit per finding so any can be dropped". It cannot be fixed without a force-push. Squash the two if the branch is ever rewritten.
2. **Marks are written before the run, whether or not the model sees the prompt.** This was already on the branch at 346ae8f; the cleanup did not cause it. Example: on a resumed session S1, a Codex turn that fails before output and fails over to the fallback leaves the new marks in place. The thread keeps S1, so if S1 never received the prompt, those nodes are withheld from S1 later. Inferred: whether Codex writes the user message to S1 before it fails depends on where it fails. It certainly does not when the spawn fails.
3. **Coverage of the deleted test.** The deleted `mind-ambient.test.ts` had 8 tests: 7 `it.each` cases plus 1. Its rule is covered at the client: `mind-client.test.ts` has "is one mind_orient a minute" and "never sends a search or surface". But no behavioural test now checks that the hooks or the three adapters make no `mind_search` call of their own. The deleted test was a weak grep, so the loss is small.
4. **Old scratch rows.** 008 was edited in place. A local database created by an earlier commit of this branch (6f0ea6d had `ScratchSource = 'revien' | 'mind'`) may hold `source='mind'` rows. `serveScratch` no longer filters on `source`, so those rows would now be served as the Revien stand-in. This affects only developer databases. Inserts still work against the old schema because the column names are explicit.
5. **c9ce988 subject typo.** The subject reads "Liverwindow" (meant "Live window"). It cannot be fixed without a force-push.
6. **"Resume failure that starts a fresh session"** does not exist in the code. grep found no retry-fresh path in agent.ts or the adapters. A Codex resume of a dead id simply errors. I found nothing to check there.

## What held

- **Finding 2 equivalence (codex, dsh, openai-compat):** I compared old and new line by line. They match:
  - Same query and live window (`userContent ?? prompt`, history lines plus the message).
  - Same `once: !rolling`.
  - Same Mind line rule. For openai-compat, `mindStateFor(..., true)` returns the line before it touches state, which equals the old `mindBlock = mind`.
  - Same `Promise.all`, so error handling is unchanged.
  - Same block order at each call site.
  - agent.ts is left inline, as reported.
  - `TurnIds` carries the same three fields and the same platform union.
- **Other cuts:** findings 3, 5, 6, 7, 8, 9 and 10 change no behaviour.
  - I grepped the whole tip, including tests, docs and scripts, for `stripEnrichment`, `ScratchSource`, `UserPromptSubmitHookInput`, `HookContext.userContent`, `cascadedNodes` and `mind-ambient`. Nothing uses them now. `cascadedNodes` survives only as a local helper in revien-cascade.test.ts.
  - The `userContent:` hits that remain are the adapters' `sanctum` option, which is a different field.
  - No caller used `ingestTurn`'s return: two in agent.ts, one each in codex, dsh and openai-compat, plus tests that `await` it or mock it.
  - `holdingNeighbours` is equivalent in both users. It handles a null `ctx` like the old `if (ctx)`.
  - `liveWindowKey(text?)` gives the same key for one text, and the one test that passed two texts was adjusted.
  - `revienStatus()` was kept, which is justified: `origin/bash/setup-markers` `setup-status.ts:L153,L172` waits for it.
- **Migration 008:** it exists only on `origin/bash/memory-wiring`. I checked all 16 remote branches with `ls-tree` on `packages/backend/migrations/`, origin/main included. No other branch carries any 008. `git branch -r --contains 346ae8f` gives only this branch.
- **Archive-only rule (memory store):** no path deletes. The diff adds no Revien call. The only `DELETE` statements touch the local `memory_scratch` cache: dedupe, the 300-line cap, and removing lines of archived nodes. All three were there before. Dedupe changed from per-source to whole-table, which is the same while there is one source.
- **Vitest "Errors 1 error":** this is `[vitest-worker]: Timeout calling "onTaskUpdate"`, a vitest worker RPC timeout. It is caused by machine load, not by a test or by this branch.
  - I saw it once at the tip, while an `npm ci` ran in parallel (collect 527 s).
  - A rerun of the tip with nothing else running had 0 errors.
  - 346ae8f had 0 errors (4951 passed / 2 skipped).
  - origin/main b35834a had 0 errors (4860 passed / 2 skipped).
- **Runs at the tip, each inside `unshare -Urn` with lo up:**
  - `ip` is not installed, so I brought lo up with a small python ioctl script. Loopback connect worked, and outside addresses gave "Network is unreachable".
  - ANTHROPIC_BASE_URL and ANTHROPIC_API_KEY were unset for every run.
  - `npx vitest run`: 301 files, 4944 passed, 2 skipped, 0 errors on the clean run.
  - `npm run check`: exit 0. `npm run build`: exit 0.
  - Test count goes from 4951 to 4944, which is −8 from the deleted file plus 1 new db.test, as reported.
  - No `prompts/wakes/` existed. No `$HOME/Documents/companion-home` existed.
- **Hygiene:** all 11 commits have author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, a subject only, no body and no trailers. The added lines contain no emails and no personal names: only Echo, Sam, and product names.

## Lean check (things the cleanup added)

- `turn-memory.ts` (19 lines): fine, and the review asked for it. Its doc comment repeats the 3-line comment block that stays in codex.ts and dsh.ts, so one copy could go.
- `TurnIds` lives in turn-memory.ts, but revien.ts imports it from there while turn-memory.ts imports revien.ts. It is a type-only cycle, which is harmless but odd. revien.ts or memory-state.ts is the natural home.
- `rolling` flag: an internal parameter, not a user option. Fine.
- The new db.test.ts case and the existing revien-turns.test.ts case both test `updateThreadSession`'s mark rule, in two files. One place would do.
- `holdingNeighbours`: fine. In `cascadeOne` the `o.id !== turnNodeId` check only matters for a self-loop. Harmless.
- Net change is −34 lines against the review's estimate of about −70. Part of the gap is agent.ts being left inline, as reported.

## Not verified

- No live Revien, Mind, Codex or dsh. B1 and B2 were traced by reading the code and proven at the `updateThreadSession`/marks level, not through an end-to-end adapter run.
- Whether the Claude SDK changes the session id on resume or compaction. That would affect only the Mind state line's resend on the Claude path, as a repeat, never a withholding. Inferred.
- I did not run check or build at 346ae8f or at main.
- A side note: I ran one `git fetch origin --prune-tags` without `--prune`. Per git's documentation that does not prune anything, and its output showed no changes.

Worktrees `vc-mem-tip`, `vc-mem-base` and `vc-mem-main` were created and then removed. The main checkout was not touched, apart from this report.
