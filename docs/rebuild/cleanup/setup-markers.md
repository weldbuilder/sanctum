# Review: origin/bash/setup-markers

Base: `git merge-base origin/main origin/bash/setup-markers` = b35834a. It does not sit on another `origin/bash/*` branch; all 19 commits (ae2b89e..6c6bb7a) are its own.
Load assumed: one person running Sanctum on their own computer, optionally a few tenants in one process (README, docs/MULTI-TENANT.md).

What this change does: It adds one status endpoint (`GET /api/setup-status`) that says for each part of Sanctum whether it is ready, needs setup, is not working right now, or is off, and the app shows that as a ring or dot on the menu, the Settings tabs, the Generate button and a one-line room notice. It also lets the person hide rooms and Files features (`ui.hidden`, Settings, Look), finds the `<< ... >>` blanks left in the identity files, puts each routed screen in an error boundary that reports to a new `POST /api/client-errors`, and makes the Mind and Observatory rooms always show with "Not connected yet" instead of sending the person Home.

## Must fix

1. **The Mind room crashes when it is opened directly** (`packages/frontend/src/components/MindView.tsx:L336-357`)
   - **What this is:** `MindView` shows a loading pulse while the Mind store has not answered yet (`enabled === null`), then the room.
   - **Problem:** The new `useHidden(...)` hook call sits after that early return. Open or reload `/mind`: the first render runs 4 hooks, the store answers, the next render runs 5. React throws "Rendered more hooks than during the previous render", and the new error boundary shows "This screen hit a problem" instead of the room.
   - **Fix:** Move line 356 (`const observatoryHidden = useHidden(...)...`) above `if (enabled === null)`. No lines added.
   - **If we skip it:** Every reload of the Mind room breaks it, and each time a client error is logged.

## Should fix

2. **A test reads the backend's source file to compare one sentence** (`packages/frontend/src/components/files/imageGen.test.ts:L70-75`, `imageGen.ts:L21-22`, `packages/backend/src/services/setup-status.ts:L81`)
   - **What this is:** The Generate button and the status endpoint must say the same "Picture making needs a provider and its key."
   - **Problem:** The test opens `setup-status.ts` as text and looks for the quoted string. Reformat the backend line (double quotes, a template string) and the test fails though nothing changed for the person; it never checks what the endpoint returns.
   - **Fix:** Export the sentence once from `@sanctum/shared` (the branch already adds `packages/shared/src/ui.ts`), import it in both places, delete the test and the frontend constant. About -7 lines.
   - **If we skip it:** A brittle test that guards text layout, not behaviour.

3. **The status item types are written twice** (`packages/frontend/src/lib/setupStatus.ts:L2-13`, `packages/backend/src/services/setup-status.ts:L25-37`)
   - **What this is:** `SetupState`, the Settings tab ids and `SetupItem` describe the one JSON shape the endpoint returns.
   - **Problem:** Backend and frontend each declare their own copy. Add a state or a tab on one side and the other still compiles. The repo already shares API shapes through `@sanctum/shared` (`MindState` is imported from there in this same file).
   - **Fix:** Move the three types into `packages/shared/src/ui.ts` and import them on both sides. About -12 lines.
   - **If we skip it:** The two copies drift and the markers quietly miss a new state.

4. **The identity-blank reader is copied into doctor, and it displaced a doc comment** (`scripts/doctor.mjs:L108-131, L421-422`, `packages/backend/src/services/identity/blanks.ts:L7-13`)
   - **What this is:** Both the app and `doctor` look for `<< ... >>` blanks after removing comments and code.
   - **Problem:** `doctor.mjs:L120` repeats the same four regexes as `blanks.ts` (its own comment says "the same reading"), and the tenant branch (L421-422) writes a second, different warning text instead of calling `identityBlanksLine`. The new code was also inserted between `frameCheck`'s doc comment (L108) and `frameCheck`, so that comment now sits on `identityBlanksIn`.
   - **Fix:** Keep `identityPlaceholders` in one `scripts/*.mjs` file and import it from `blanks.ts` (the backend already imports `scripts/setup-inherit.mjs` in `routes/api.ts`); reuse one message in both doctor branches; move the L108 comment back above `frameCheck`. About -8 lines.
   - **If we skip it:** A fix to what counts as a blank lands in one reader and not the other; doctor and the app disagree.

5. **Client error reports are trimmed twice, and the size check can refuse a trimmed report** (`packages/backend/src/routes/client-errors.ts:L10, L51-55`, `packages/frontend/src/lib/clientErrors.ts:L4-11`)
   - **What this is:** The app sends route, message and stack; the server logs one capped line.
   - **Problem:** The server already cuts every field (`clean`, `cleanStack`) and the body is already parsed under the app's 10 MB `express.json` limit, so the 4 KB 413 check protects nothing. Worse, the client's own trimming allows 20 stack lines of 200 characters plus a 200-character message, over 4096 bytes, so a report the client cut to its limits is refused and nothing is logged.
   - **Fix:** Delete the size check (L51-55, `CLIENT_ERROR_BODY_MAX`, its test) and let the client send the raw message and stack (the server is the trust boundary and cuts them). About -10 lines.
   - **If we skip it:** Two sets of limits to keep in step, and long-stack crashes go unreported.

6. **A test-only switch and a pass-through parameter in the status route** (`packages/backend/src/routes/setup-status.ts:L10-11, L15`, `packages/backend/src/services/setup-status.ts:L246, L254`)
   - **What this is:** `setupStatusHooks.sources` lets the route test replace the live sources; `liveSources` takes `identityBlanks` only to hand it back.
   - **Problem:** Production code carries a mutable hook object for one test, though that test already uses `vi.mock` for config and the Mind watchdog and could mock `liveSources` the same way.
   - **Fix:** Drop `setupStatusHooks`; `liveSources(locals)` imports `identityBlanksNow` itself; the test mocks `../services/setup-status.js` `liveSources`. About -4 lines.
   - **If we skip it:** One more global to know about when reading the route.

7. **A second Revien health check that memory-wiring makes unnecessary** (`packages/backend/src/services/reachable.ts`, `packages/backend/src/services/setup-status.ts:L168, L185-195, L253`, `setup-status.test.ts:L100-110`)
   - **What this is:** The memory item probes Revien's URL itself, behind its own 30-second cache, with a comment to "swap for revienStatus() once it is exported".
   - **Problem:** `origin/bash/memory-wiring` exports exactly that `revienStatus()` (per tenant, updated by every recall and ingest). With both merged there are two answers to "is Revien up", and they can disagree.
   - **Fix:** When both land: `revienUp: async () => revienStatus().state !== 'down'`, delete `reachable.ts`, `revienReachable`, its cache, `_resetRevienCache` and its test. About -35 lines.
   - **If we skip it:** Two health checks, an extra HTTP probe, and a stale "swap later" comment.

8. **Two near-copies of "clean a hidden list"** (`packages/shared/src/ui.ts:L22-36`)
   - **What this is:** `cleanHidden` (PUT: refuse unknown ids) and `knownHidden` (GET: drop unknown ids) both filter and re-order to `HIDEABLE_IDS`.
   - **Problem:** Same work written twice; the doc of `cleanHidden` also says it returns `null`, which it never does.
   - **Fix:** Write `cleanHidden` as: not an array, bad; else `const k = knownHidden(v); return k.dropped.length ? { ok: false, bad: k.dropped[0] } : { ok: true, ids: k.ids }`. About -4 lines.
   - **If we skip it:** A rule change (say, a renamed id) has to be made in two places.

## Nice to have

9. **`loaded` in the hidden store is never read** (`packages/frontend/src/store/hidden.ts:L9, L33, L45, L49, L51`)
   - **What this is:** A flag for "the server answered at least once".
   - **Problem:** No component reads it; `confirmed` is the flag the app uses.
   - **Fix:** Remove the field and its sets (and the test assertions on it). About -3 lines.
   - **If we skip it:** Readers wonder which of the two flags matters.

10. **The menu subscribes to the hidden list twice** (`packages/frontend/src/App.tsx:L181, L184`)
    - **What this is:** `hiddenIds` and `hidden` are the same `useHidden(st => st.ids)`.
    - **Problem:** Two names for one value in a 10-line function.
    - **Fix:** Keep one. -1 line.
    - **If we skip it:** Small confusion only.

11. **Room markers know the hide ids twice, and a one-line wrapper** (`packages/frontend/src/lib/setupStatus.ts:L27-39, L55-57, L86-89`)
    - **What this is:** `ROOM_MARKERS[route].hide` and `ITEM_HIDDEN_BY[item]` both list which hide ids remove a marker.
    - **Problem:** For every room the `hide` list is already covered by `ITEM_HIDDEN_BY` of its items, so `roomMarker` checks the same thing twice. `noticeFor` is one line used once.
    - **Fix:** Drop the `hide` field (`ROOM_MARKERS` becomes route to item ids) and inline `noticeFor` in `SetupNotice`. About -5 lines.
    - **If we skip it:** Adding a room means editing two tables that must agree.

12. **Stacked comment and a branch for a state the app never writes** (`packages/frontend/src/components/SetupDot.tsx:L54-57`)
    - **What this is:** `HiddenNote` decides whether the note on Home still applies.
    - **Problem:** The first comment line describes the older rule; the second corrects it. `Guarded` always sets `hiddenId`, so the `s.ids.length > 0` fallback only serves history entries from before this unmerged branch.
    - **Fix:** One comment line; selector `s => typeof st?.hiddenId === 'string' && s.ids.includes(st.hiddenId)`. About -2 lines.
    - **If we skip it:** A reader follows a rule that no longer holds.

13. **Two identity branches give the same answer** (`packages/backend/src/services/setup-status.ts:L148-151`)
    - **What this is:** No identity folder (`null`) and no blanks (`[]`) are both "ready".
    - **Problem:** Written as two separate pushes of the same item.
    - **Fix:** `if (blanks?.length) ...needs_setup...; else ...ready...`. -1 line.
    - **If we skip it:** Nothing breaks.

Verdict: fix 1 first.
Lean: -90 lines possible.
Not checked: did not run the test suites, tsc or the app (finding 1 is from React's hook-order rule, not a run); no skin screenshots; docs wording (UPGRADE.md, CONFIGURATION.md) only skimmed.
