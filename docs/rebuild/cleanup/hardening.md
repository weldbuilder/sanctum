# Review: origin/bash/hardening

Base: `git merge-base origin/main origin/bash/hardening` = b35834a (current origin/main). It is not built on another
`origin/bash/*` branch, so all 31 commits (07bb651..30d0dc7) are its own. Two experiments were reverted inside the branch:
the emphasis-delimiter limit (a8f720a, 3625bca) and the emphasis detector (fbdd4d8, 9adae74). No code from them is left. Load
assumed: a household, but one hostile message can block the server thread or a browser tab.

What this change does: It replaces regexes that backtrack badly on long runs of `[` or `<` with linear scans. There is a
markdown link and picture stripper (one copy in the backend for the read-aloud text and note titles, one in the frontend for
note excerpts) and an HTML-to-text stripper for the notes list. Note titles now read at most 1,000,000 characters of the first
line. The rooms renderer gets a nesting guard: past 24 list or quote markers on one line, the extra marker is drawn as text,
using a stand-in reference that is restored inside code, HTML and addresses. If parsing still throws, the message is shown
as escaped plain text. A golden set pins the output for 71 ordinary messages.

## Should fix

1. **The link scanner has options nobody uses, and the file is copied in both packages** (`packages/backend/src/services/markdown-links.ts:14-31`, `packages/frontend/src/utils/markdownLinks.ts:14-31`, `packages/backend/src/services/markdown-links.test.ts:23-36`)
   - **What this is:** `MarkdownLinkOptions` has four fields: `picture`, `allowEmptyWords`, `allowEmptyAddress` and `replacement`.
     The 64-line file exists twice, with "Keep the two in step".
   - **Problem:** The backend only ever calls the default (`api.ts:2333`, `canvas-title.ts:22`). The frontend only calls
     `CanvasList.tsx:12-13`, where both "allow empty" flags are `true`. So at every call site the two empty flags are equal, a
     picture is always replaced by `' '`, and a link always keeps its words. The backend test even checks two combinations that
     are "Not used by the app today; proves the parameters are independent" (line 24). That is a test for flexibility nobody
     asked for.
   - **Fix:** In the backend, drop the options: a link becomes its words, and words and address must not be empty. In the
     frontend, keep one `picture: boolean`: a picture becomes `' '`, a link keeps its words, and both may be empty. Delete the
     interface, `LINK_AS_WORDS`, the "keep in step" notes and the unused test variants. The two files then do different jobs and
     no longer have to be kept in step. About -60 lines. (The note that the packages "share no plain-code module" is not quite
     true: `@sanctum/shared` already ships `isClientMessage` at runtime and the frontend aliases it to source. But the backend
     would then import shared code at runtime for the first time, so this fix does not need that.)
   - **If we skip it:** Two copies with a 4-way option matrix and tests for it, kept in step by hand.

2. **The guard's line scan returns fields nobody reads** (`packages/frontend/src/utils/markdownGuard.ts:13-14, 33-44, 45-86`)
   - **What this is:** `scanLine` fills a `Scan` with `at`, `rest`, `depth`, `indent` and `rule`. It works out the tab-aware
     indentation, and it has two space checks (`isBlank` and `isSpace`).
   - **Problem:** `planGuard` reads only `scan.at`. `indent`, `rest` and `rule` are left over from the earlier design that tracked
     fences and indented code (later replaced by "neutralise every line, restore in code"). `isSpace` differs from `isBlank` only
     for `\r`, which can never be inside a line because lines end at `\r`.
   - **Fix:** Make `scanLine` return the backslash index (`-1` for none), keep `depth` as a local, delete the `Scan` interface and
     the indentation count, and use `isBlank` everywhere. About -16 lines.
   - **If we skip it:** The next person tries to work out what `indent` and `rule` do, and the answer is nothing.

3. **`guardMarkdownDepth` is only used by tests** (`packages/frontend/src/utils/markdownGuard.ts:123-127`)
   - **What this is:** An exported function that inserts a plain backslash.
   - **Problem:** The app calls `guardForRender` only. `guardMarkdownDepth` is a second public way to do the same thing, kept so
     that `markdown.guard.test.ts` can compare strings.
   - **Fix:** Delete it. In the tests, assert on `planGuard(text)` (the indexes) or `guardForRender(text)?.text`. About -5 lines.
   - **If we skip it:** An API whose only users are tests.

4. **The plain-text fallback sanitises text it has just escaped** (`packages/frontend/src/utils/markdown.ts:28-36`, `markdown.guard.test.ts:156-169`)
   - **What this is:** `plainTextFallback` escapes the message, then runs `DOMPurify.sanitize` inside a try/catch.
   - **Problem:** Its own comment says the sanitize step is "a no-op on escaped text": after escaping, the only markup left is
     `<br>`, which is allowed. The try/catch and the test "survives a sanitiser that throws" exist only for this no-op.
   - **Fix:** In the `catch` of `renderMarkdown`, write `return escapeToHtml(content);` and delete `plainTextFallback` and that
     test. About -20 lines.
   - **If we skip it:** A safety layer that cannot change the output, plus a test for it.

5. **The note-title tests were written for a 4096-character cap that no longer exists** (`packages/backend/src/services/canvas-title.test.ts:74-75, 84-89, 98-131`)
   - **What this is:** Tests named "more than 4096 characters", the cases "link ending right at 4096" / "crosses 4096" / "opens
     past 4096", a 4,100-character filler, and "60,000 random first lines of 4,100 to 4,300 characters" with a 60 s timeout.
   - **Problem:** The cap is now 1,000,000 (`CANVAS_TITLE_SOURCE_CHARS`), so 4096 is not a boundary any more. All these inputs
     take the same path as the 60,000-message differential at line 51, and the 60 s test is the slowest in the file.
     `expect(CANVAS_TITLE_SOURCE_CHARS).toBe(1_000_000)` (line 75) checks a constant, not behaviour. The real boundary is already
     tested at line 133.
   - **Fix:** Delete 84-89, 112-131 and the 4096 cases in 98-110 (keep the base64 picture case), and drop line 75. About -40 lines.
   - **If we skip it:** A minute of CI time and tests named after a limit that is gone.

6. **Wall-clock bounds at every layer, already loosened twice for busy machines** (`canvas-title.test.ts:63-72, 141-156`, `CanvasList.excerpt.test.ts:45-57`, `api-tts.test.ts:55-62`, `markdown.guard.test.ts:26-31, 128-131`)
   - **What this is:** About 17 `performance.now()` checks under 1.5 to 4 s. The same "the scan is linear" claim is checked in the
     scanner, then in each caller, then through the HTTP route. Commits 94de8cc and 30d0dc7 raised the bounds because they failed
     under load.
   - **Problem:** A timing check is the flakiest kind of test. One per scanner proves linearity. Caller-level copies add run time
     and more flaky runs, but no new failure they could catch.
   - **Fix:** Keep one timing test each for `replaceMarkdownLinks`, `htmlToPlainText`, `planGuard` and the restore pass. At the
     caller level, keep the correctness checks (the title, the excerpt, the spoken text) and drop the timers. About -45 lines.
   - **If we skip it:** Red CI runs on a loaded machine, and bounds that get raised again.

7. **Guard tests for a design that was replaced** (`markdown.guard.test.ts:95-135`, `markdown.code.test.ts:23-48`)
   - **What this is:** "Inputs that used to slip past the guard" (a backtick in an info string, ``` inside an HTML block),
     "nesting under a list item", and 24 fence and indent repros in `markdown.code.test.ts`.
   - **Problem:** These were repros for the guard that tracked fences and indentation. The guard now neutralises every deep line
     and `restoreCode` puts code back, so every one of them goes down the same path. The 4,000-message generated corpus
     (`markdown.code.test.ts:65`) and the golden set already cover that path.
   - **Fix:** Keep about five representative repros (fenced, indented, inline, HTML block, fence in a list item) plus the corpus.
     Delete the rest. About -35 lines.
   - **If we skip it:** Many tests to update for any change to the restore step, each naming a bug that cannot happen any more.

8. **The seeded random helper is copied into five test files** (`canvas-title.test.ts:25-33`, `markdown-links.test.ts`, `markdownLinks.test.ts:25-33`, `htmlStrip.test.ts`, `CanvasList.excerpt.test.ts`)
   - **What this is:** The same 9-line `mulberry32`.
   - **Fix:** Put one copy in a test helper per package (the frontend has `src/test-helpers/` on the voice branch, or a new
     `utils/testRandom.ts`) and import it. About -27 lines.
   - **If we skip it:** Five copies of a helper that nobody will change, but everyone has to read.

## Nice to have

9. **Long comments that describe history** (`packages/backend/src/services/canvas-title.ts:3-13`, `markdown.golden.test.ts:18-20`, `packages/backend/src/routes/api.ts:2337`)
   - **What this is:** An 8-line block on why the title code reads 1,000,000 characters and keeps the old rule order. There is
     also a test that the fixture "has at least 58 varied inputs", and a comment about links placed in the middle of the
     read-aloud `.replace` chain, just above the headings rule.
   - **Fix:** Cut the title comment to one line ("linear: message text has no size cap"). Delete the fixture-count test, because
     "covers every input" already checks that the set matches. Move the read-aloud comment onto the `replaceMarkdownLinks(` line.
     About -7 lines.

Verdict: fix 1 and 2 first (speculative options and dead fields in shipped code); the rest is test cleanup.
Lean: -255 lines possible.
Not checked: no tests or `tsc` were run (all findings are from reading code and grepping callers), and DOMPurify's real behaviour on deep DOM was not checked, because the repo has no jsdom.
