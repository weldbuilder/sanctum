# Review: origin/bash/memory-wiring

Base: `git merge-base origin/main origin/bash/memory-wiring` = b35834a. It does not sit on another `origin/bash/*` branch; all 26 commits (bd215e3..346ae8f) are its own.
Load assumed: one person running Sanctum on their own computer, optionally a few tenants in one process; Revien is a local daemon.

What this change does: Each finished turn's Revien node id is now kept with its two message ids (`revien_turns`), so deleting a message, a thread or a regenerated reply asks Revien to archive (soft-invalidate) that node, and then the claims Revien learned only from that turn (`revien-cascade.ts`); nothing is deleted. Recall now asks with the recent exchange, skips lines still word for word in the prompt, says a node once per resumed session, reports Revien as ok, degraded or down, and falls back to a scratch pad of earlier recalled lines when Revien does not answer. The Mind is no longer searched per message: only a short state line from one `mind_orient` a minute rides along.

## Must fix

1. **"Say a node once per session" is wiped at the end of the session's first turn** (`packages/backend/src/services/db.ts:L635-638`, `packages/backend/src/services/agent.ts:L1435`, `packages/backend/src/services/providers/codex.ts:L289`)
   - **What this is:** On a resumed Codex or dsh session (rolling off, the Codex default) recall marks which nodes it already put in the prompt, so the next turn does not repeat them. `updateThreadSession` now clears those marks whenever the thread's session id changes.
   - **Problem:** A new session gets its id only at the end of its first turn: turn 1 recalls node X and marks it, then `agent.ts:L1435` calls `updateThreadSession(thread, S1)`; the old id was null, so the marks are cleared. Turn 2 resumes S1 and X is injected again although S1 already holds it. This happens once for every new session.
   - **Fix:** In `updateThreadSession`, reset only when the session is dropped: `if (sessionId === null) resetInjected(threadId)` (the adapters already reset when they start a fresh session, `codex.ts:L289`, `dsh.ts:L302`). Keep the reset in `clearAllThreadSessions`. The SELECT before the update goes too: -1 line.
   - **If we skip it:** The feature the branch adds does not do its job on the second turn of every session, and the model gets the same memory lines twice.

## Should fix

2. **The same 15-line memory block is pasted into codex and dsh, with variants in two more places** (`packages/backend/src/services/providers/codex.ts:L284-299`, `providers/dsh.ts:L297-312`, `providers/openai-compat-harness.ts:L218-229`, `agent.ts:L972-978`)
   - **What this is:** Before a turn each harness reads the thread tail, recalls memory with that tail as the live window, fetches the Mind state line and wraps both.
   - **Problem:** codex.ts and dsh.ts carry the same lines and the same three comment lines character for character; the fallback brain and the Claude path repeat the pattern with small changes. The `sanctum` option type in each adapter also gained the same three fields and the same doc comment. A fix to one copy (finding 1 is in exactly this area) must be made four times.
   - **Fix:** One helper next to `recallForPrompt`, e.g. `turnMemory({ threadId, userContent, historyLines, once, everyTurn })` returning `{ memoryBlock, mindBlock }`, called from the four places; one shared type for the three new `sanctum` fields. About -20 lines.
   - **If we skip it:** The four copies drift; the next memory change lands in one harness only.

3. **Code left with no reader after the UserPromptSubmit change** (`packages/backend/src/services/hooks.ts:L70-71, L1736-1744, L1748`, `agent.ts:L780`)
   - **What this is:** The hook used to search the Mind with the person's message.
   - **Problem:** It no longer needs the message, but `stripEnrichment` (exported, no caller anywhere), `HookContext.userContent` (set in agent.ts, read nowhere, doc still says "the recall query") and a no-op `void (input as UserPromptSubmitHookInput);` remain.
   - **Fix:** Delete all three and the now-unused type import. About -12 lines.
   - **If we skip it:** Readers think the hook still reads the message.

4. **A test that greps source files instead of testing behaviour** (`packages/backend/src/services/mind-ambient.test.ts`, whole file)
   - **What this is:** It reads seven source files and checks that the words `mind_search`, `mind_surface` or `Associative memory` do not appear, and counts `'mind_orient'` in mind-client.ts.
   - **Problem:** A comment that mentions `mind_search` fails it; a call built from a variable passes it. `mind-client.test.ts:L159-177` already checks the behaviour: the state line makes exactly one `mind_orient` call a minute.
   - **Fix:** Delete the file. -19 lines.
   - **If we skip it:** A test that breaks on wording and misses real calls.

5. **Scratch pad columns and a parameter nothing uses** (`packages/backend/src/services/memory-scratch.ts:L12, L16-28, L51-55`, `migrations/008_memory_scratch.sql`, `revien.ts:L103, L109`)
   - **What this is:** The pad stores each recalled line with a `source` and a `thread_id`.
   - **Problem:** `ScratchSource` has one value (`'revien'`; the Mind source was removed in this branch), so `source` is always the same, and `thread_id` is written but never read (serving matches by words only). The table is new in this unmerged branch, so the migration can still change.
   - **Fix:** Drop the `source` and `thread_id` columns, the `ScratchSource` type and both parameters. About -6 lines.
   - **If we skip it:** Readers look for a second source or a per-thread rule that does not exist.

6. **Exports and a return value no production code uses** (`packages/backend/src/services/revien.ts:L59-61, L121, L147`, `revien-cascade.ts:L76-79`)
   - **What this is:** `revienStatus()` (a wrapper of `getRevienStatus`), `cascadedNodes()` ("the record a restore would read") and `ingestTurn`'s returned Revien response.
   - **Problem:** Only tests call the first two; all five callers of `ingestTurn` discard its result with `void`. There is no restore and no status endpoint on this branch.
   - **Fix:** Make `ingestTurn` return `Promise<void>`; move the `cascadedNodes` query into its test. For `revienStatus`: `origin/bash/setup-markers` needs exactly this for its memory item (see that report, finding 7); wire it there when both land, otherwise delete it. About -8 lines.
   - **If we skip it:** Code that looks load-bearing but is not.

7. **The edge walk in the cascade is written twice** (`packages/backend/src/services/revien-cascade.ts:L116-120, L139-143`)
   - **What this is:** Both `keepReason` and `cascadeOne` build a node-type map from `connected_nodes` and walk the live holding edges to find the node on the other end.
   - **Problem:** Two copies of the same filter (`invalidated_at`, `HOLDING_EDGES`, the other end); a change to what counts as a holding edge must be made in both.
   - **Fix:** One `holdingNeighbours(d, id): Array<{ id, type }>` used by both. About -4 lines.
   - **If we skip it:** The safety rule for what gets archived can split in two.

## Nice to have

8. **The 400-character clip is computed twice** (`packages/backend/src/services/revien.ts:L102-103`)
   - **What this is:** Recalled lines are cut to 400 characters for the prompt and for the scratch pad.
   - **Problem:** The same ternary on two adjacent lines.
   - **Fix:** Clip once when pushing into `fresh`. -1 line.
   - **If we skip it:** Nothing breaks.

9. **Migrations run 007, 009, 008** (`packages/backend/src/services/db.ts:L96-106`)
   - **What this is:** The three new migration files are executed at boot.
   - **Problem:** 009 is listed before 008. They do not depend on each other today, but the next reader will assume numeric order.
   - **Fix:** Swap the two blocks. 0 lines.
   - **If we skip it:** A future migration that does depend on order is easy to get wrong.

10. **Small leftovers** (`packages/backend/src/services/memory-text.ts:L28`, `revien.ts:L42-43`)
    - **What this is:** `liveWindowKey(...texts)` takes many texts; `const then` holds one string used once.
    - **Problem:** Production always passes one text (only a test passes two); the variable adds a line.
    - **Fix:** `liveWindowKey(text?: string)`; inline `then`. About -2 lines.
    - **If we skip it:** Nothing breaks.

Verdict: fix 1 first.
Lean: -70 lines possible.
Not checked: did not run the test suites, tsc or a live Revien (finding 1 is traced by reading agent.ts and db.ts, not by a run); Revien's REST contract the cascade relies on; docs wording (CONTEXT.md, CONFIGURATION.md) only skimmed.
