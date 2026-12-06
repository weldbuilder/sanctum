VERDICT: DO NOT SHIP

# Verify bash/hardening cleanup (30d0dc7..2a00b00)

The cleanup changes no behaviour. 0 output differences in about 52 million old-against-new comparisons, and every scanner
is still linear. What it weakened is the test suite's ability to catch the denial-of-service bugs this branch fixed.
Two blockers. They come from the instruction "a scanner whose quadratic mutant survives the remaining tests is a
blocker" and from the brief's rule "never delete the only test of a rule".

## Blockers

B1. **Two quadratic versions of the guard's line scan pass every remaining test.** These are realistic one-line edits to
    `planGuard` (markdownGuard.ts:73-74):
    - GQ1: drop the `cr >= 0 && cr < s` check, so `text.indexOf('\r', s)` runs on every line.
    - GQ2: the same for `nl`.
    Both pass all 119 guard, code, golden and skin tests in about 9 s. Measured cost (node, planGuard alone):

    | Input | Size | Tip | GQ1 | GQ2 |
    |---|---|---|---|---|
    | `'> x\n'` x 100,000 | 400 KB | 3 ms | 198 ms | - |
    | `'> x\n'` x 400,000 | 1.6 MB | 15 ms | 3,480 ms | - |
    | `('- ' x 25 + 'x\r')` x 20,000 (the test's own shape) | 1 MB | 29 ms | - | 134 ms |
    | same x 100,000 | 5.2 MB | 48 ms | - | 8,328 ms |
    | same x 400,000 | 21 MB | 275 ms | - | 168,210 ms |
    | `'- x\r'` x 400,000 | 1.6 MB | 22 ms | - | 3,536 ms |

    This is **not new**: both mutants also pass every test at 30d0dc7 (144 of 144). The test's shapes (100,000 short
    lines, 20,000 CR lines) are too small for a memchr-speed rescan. The fix is about one line: add
    `'> x\n'.repeat(400_000)` and `('- x\r').repeat(400_000)` to the "is linear" shapes. Both are about 20 ms on the tip
    and over 3 s for the mutant.

B2. **The cleanup deleted the only test of "an indented deep line is neutralised too".** This reopens a measured freeze
    without any test noticing.
    - The mutant GB1 adds `|| i - s >= 4` to scanLine's early return. That is the "skip indented lines" rule of the
      earlier design, whose `indent` field this cleanup removed.
    - It passes all 119 remaining tests. At 30d0dc7 it is killed by the two deleted tests "nesting under a list item >
      3,000 markers indented four spaces..." and "...the same under a tab".
    - Effect of the mutant, measured in node with renderMarkdown: `'- a\n    ' + '- '.repeat(n) + 'x'` takes 121 ms at
      6 KB, 800 ms at 30 KB and 2,026 ms at 90 KB, then shows the whole message as plain text. The tip takes 11, 4 and
      22 ms. Round 2 measured this regression in Chromium: 3.0 s at 90 KB and 20 s at 500 KB.
    - The remaining "indented code" repro (`'    ' + S30`) cannot catch it: skipping an indented line leaves code
      untouched, which is all that test checks. The generated corpus also checks only code bodies.
    - Fix: restore one of the deleted cases, for example `renderMarkdown('- a\n    ' + '- '.repeat(3000) + 'x')` is not
      `escapeToHtml(...)`. That needs no timer.

## Smaller findings (surviving realistic mutants)

F1. **No test notices a caller going back to a quadratic regex.** The review asked for this (finding 6), but the effect
    is worth stating. Each of these mutants passes every remaining test and is killed at 30d0dc7:

    | Mutant | Tip | 30d0dc7 | What killed it at 30d0dc7 |
    |---|---|---|---|
    | CT1: deriveCanvasTitle uses `/\[([^\]]+)\]\([^)]+\)/g` again | passes | killed | "survives 100,000 [" (5.6 s) and "stays linear on 250,000" |
    | CE1: noteExcerpt uses the link and picture regexes again | passes | killed | excerpt 100,000 `[` / `![` timer (4.5 s) |
    | CE2: noteExcerpt uses the two HTML regexes again | passes | killed | html note 200,000 `<` timer (17.4 s) |
    | TT1: /api/tts uses the link regex again | passes | killed | 200,000 `[` route timer (18.3 s) |

    The remaining caller tests use 100,000 to 200,000 openers. The old regex takes 4 to 18 s on those, inside the 20 s
    test timeout, so even the time spent does not fail them. The scanners themselves are still guarded (section 2), so
    this matters only if a caller stops using the scanner. A single caller test that asserts its output on a larger
    input would close it without a timer, for example a title of 2,000,000 `[`.

F2. **No test checks a scanner's output on a long run.** Mutants BW and FW ("return `text.slice(0, 100_000)` when
    nothing matched") pass on the tip and are killed at 30d0dc7 by "100,000 `[`: out equals input". The backend 100,000
    `[` case is killed through the picture variants, the frontend one through `![`.
    - The 2,000,000-opener tests assert no output.
    - The canvas-title (60 characters) and /tts (5,000 characters) callers see too little of the output to notice.
    - Low plausibility. Fix: `expect(out).toBe(text)` inside the existing 2,000,000 loop.

F3. **The two "applyPlan" and "restore" quadratics are now caught only by the restore test.**
    - GQ3b (splice one insertion at a time) is killed in 26 s by "is a single pass: 25,000 neutralised lines". So is
      RQ1b (remove one stand-in at a time), in 25 s.
    - At 30d0dc7 applyPlan was also timed through guardMarkdownDepth in the "is linear" test. Now that test times
      `planGuard` alone. They are still caught; noted only.
    - A heavier variant of each (one that also copies the string on each step) makes the guard file run past 180 s
      instead of failing.

F4. **There was never an emphasis repro to lose.** No test at 30d0dc7 or at the tip mentions emphasis, and the guard has
    no emphasis handling: the emphasis code was reverted inside the branch. "Break emphasis nesting handling in the
    guard" therefore has no target. The nearest mutant, `*` no longer a list marker (GB3), is killed by 2 tests.

F5. One copy of mulberry32 is still inline, in markdown.code.test.ts:43-49. It was not in the review's list, so this is
    not the builder's fault.

## 1. Behaviour identical (held)

I ran a differential vitest harness importing 30d0dc7 and the tip side by side from my two worktrees, with an identity
DOMPurify. 0 differences in every family:

| Function | Comparisons | Inputs |
|---|---|---|
| backend replaceMarkdownLinks (old default vs new) | 15,490,146 | exhaustive length <= 9 over `[ ] ( ) ! a`, exhaustive <= 7 over 8 symbols incl. `![`, newline, space; 1,000,000 random up to 80 tokens; hostile shapes at 100 K and 1 M |
| frontend, picture (old PICTURE_TO_SPACE vs `true`) | 15,490,146 | same |
| frontend, link (old LINK_TO_WORDS vs `false`) | 15,490,146 | same |
| planGuard, guardForRender text, old guardMarkdownDepth vs the plan applied with `\` | 1,842,059 each | 7 deep prefixes x exhaustive tails <= 4 over 17 symbols (space, tab, `\r`, `\n`, `\f`, `\v`, U+2028, U+00A0, markers, digits, `_`), twice per string; exhaustive <= 6 over markers and endings; 300,000 random multi-line docs with mixed endings; hostile |
| restore pass | 131,155 | wherever a guard was produced |
| deriveCanvasTitle | 300,166 | 300,000 random (5% of 4-6 K characters) plus hostile |
| noteExcerpt (markdown, html, text) | 600,208 | 200,000 random notes x 3 types plus hostile |
| renderMarkdown | 71 golden + 5,000 generated + 39 hostile | golden set; generator with fences, HTML, deep lines with `\f` and U+2028, references; the earlier verdicts' inputs under 30 KB |

- The old option combinations come from the 30d0dc7 call sites. Backend: the default only (api.ts:2333,
  canvas-title.ts:22). Frontend: only CanvasList.tsx:12-13 (picture to `' '`, link to words, both empties allowed).
- `isBlank` replacing `isSpace` is safe. planGuard ends a line at the first `\n` or `\r` (markdownGuard.ts:73-78), so a
  `\r` can never lie in [s, e). The `\f`, `\v`, U+2028 and U+00A0 characters were never in either set.
  - Lone `\r`, `\r\n` and `\r` right after a marker all give the same plan on both.
  - A sanity run confirmed the harness exercises real plans: 525 of 4,913 three-character tails after 24 `- ` produce
    one.
- Comment-stripped TypeScript output (`transpileModule`, removeComments):
  - api.ts and canvas-title.ts are byte-identical old and new.
  - CanvasList.tsx differs only in the option objects becoming `true` and `false`.
- Hostile inputs reused from verdicts 1-4: indented-code stars, list fence, lone CR, backtick info string, ``` in an
  HTML block, `*`x6000/`_`x10000 emphasis, list-indent skip, tab indent, `    ```` + 45,000 stars, the 13 round-2 fence
  and HTML repros, `<div>&#8260`, `**a ` x3700, the email list, the ref-label pad, plus CR, FF, VT, U+2028 and NBSP deep
  lines.

## 2. Still linear (held for the scanners; see B1 for the guard's tests)

Best of 3 runs, in ms, at 1, 2 and 4 million characters. Old and new side by side, at a load average of about 9-15 on
4 CPUs:

| Scanner, shape | 1 M | 2 M | 4 M |
|---|---|---|---|
| links old/new (backend), `[`, `[`+`]a`, `[`+`]()`, `[`+`](x`, `![`, `[a](`, `(`, backticks, `*`, `_`, `<` | 0/0 | 0/0 | 0/0 |
| links backend old/new `[]()` | 3/3 | 6/5 | 15/13 |
| links backend old/new `[x](y)` | 15/6 | 12/16 | 46/42 |
| links frontend link old/new `[x](y)` | 6/5 | 18/15 | 40/45 |
| links mixed `[![](<`*_)[` all 6 columns | 3-5 | 8-12 | 24-40 |
| htmlToPlainText `<style>` / `<style` / `<script` | 13 / 12 / 10 | 28 / 24 / 19 | 75 / 48 / 40 |
| planGuard old/new: 25-deep lines | 4/3 | 8/7 | 19/17 |
| planGuard old/new: CR only | 27/13 | 30/21 | 65/41 |
| planGuard old/new: `> x` lines | 10/4 | 22/10 | 38/16 |
| guardForRender old/new: 25-deep CR lines | 13/14 | 21/31 | 61/57 |
| guardForRender with 125 K-500 K distinct references | 25/30 | 74/74 | 161/169 |
| restore pass (renderMarkdown, fenced 25+ lines) at 12.5 K / 25 K / 50 K lines | 43/40 | 84/86 | 235/212 |
| deriveCanvasTitle (capped at 1 M) `[a]` old/new | 7/7 | 6/6 | 8/8 |
| noteExcerpt `[` / `![` / html `<` old/new | 2/2, 2/2, 1/1 | 4/4, 4/4, 2/3 | 9/9, 9/9, 5/4 |

All growth is linear or flat. The reference-collision search grows about 2.2x per doubling, the same on old and new, and
stays in the 100 ms range.

Quadratic mutants of each scanner, run against the tip's remaining tests:

| Mutant | Result |
|---|---|
| BQ1-BQ4 backend: restart at the next opener on no `(`, no `]`, no `)`, empty address | killed (30-34 s, 2 M test) |
| FQ1-FQ3 frontend: the same three | killed (29-32 s, 2 M test) |
| HQ1 htmlStrip: no `>` retries the next `<`; HQ2: dead flag ignored | killed (29 s, 21 s) |
| GQ3b applyPlan splice; RQ1b restore one at a time | killed (26 s, 25 s, restore test) |
| GQ1 / GQ2 guard re-finds CR / LF on every line | **survive** (B1; also survive at 30d0dc7) |

## 3. Coverage of the 45 deleted tests

The listing is from `vitest list` on the 9 changed files: 172 at 30d0dc7, 127 at the tip.

| Deleted | Still covered by |
|---|---|
| backend markdown-links: 8 variant tests (4 non-default option sets x exhaustive/random) | The options no longer exist. The two empty-allowed and picture rules are covered by frontend markdownLinks.test (both variants). |
| backend + frontend "100,000 `[` finishes inside 1.5 s" (asserted out == input) | Time: the 2 M test. **Output on a long run: none** (F2). |
| backend + frontend "other long shapes stay linear" (`[a]`, `[a](`, `[]()`, `[x](y)`, `![`...`](`) | Partly: the 2 M shapes. The scanner mutants are all killed (section 2). |
| frontend markdownLinks: "link, words required" variant x2 | Backend markdown-links.test (the same regex). |
| canvas-title: timing tests (100 K `[`, 250 K four shapes, 1 MB `[a]`), 1 MB plain-line timer | Correctness kept ("60 characters and an ellipsis", "very long plain first line"). **Caller quadratic: none** (F1, CT1). |
| canvas-title: 4096 tests, the 60,000 long-line differential, "skips more than 4096 blank lines", the constant check | The 60,000 random-message differential plus the long-address cases. 4096 is no longer a boundary. Leading-blank skipping is not tested at length: low risk, since `/\S/g.exec` is linear. |
| CanvasList.excerpt: two timers (markdown `[`/`![`, html `<`) | The 30,000-note differential and "html note reads as its words". **Caller quadratic: none** (F1, CE1, CE2). |
| api-tts: timer | Correctness kept (5000 `[`). **Route quadratic: none** (TT1). |
| markdown.code: 19 repros | The 5 kept repros, the raw-HTML test (comment, pre, span, custom element) and the 4,000 corpus (indents incl. tab, `> ```, `- ```, `<!--`, `</style>`, `<?`, CDATA). restoreCode mutants GB5 and GB6 are killed by the kept repro and the corpus. |
| markdown.guard: "inputs that used to slip" (CR, backtick info, ``` in HTML) | CR: the kept "line endings" test (GB2 killed). Backtick info: the code repro. HTML ```: the raw-HTML test. |
| markdown.guard: "nesting under a list item" (3) | **None** (B2, GB1 survives). |
| markdown.guard: three-messages timers (2 s) | The planGuard timing shapes plus "renders without throwing". |
| markdown.golden: "at least 58 inputs" | "covers every input" (checks the set). |

## 4. Finding 4 declined: right

I checked this in real Chromium with the repo's DOMPurify 3 and the app's options, on escaped text. The rendered DOM was
identical in 9 of 9 hostile cases, and no live tag survived except `<br>`. The output bytes differ in one case:
DOMPurify re-serialises `&#39;`/`&quot;` to `'`/`"`.
- Removing the pass would be safe for rendering.
- Keeping it costs about 15 lines and keeps a defence layer, and the brief bars removing a security layer and changing
  output.
- Declining was the right call under the brief. Little is lost either way.

## 5. Full suite (the vitest-worker error is not the branch's)

Run in the loopback namespace. Load average from other agents: 8-11 at start, up to 18 during the default-worker run.

| Run | Files | Tests | Exit | Duration |
|---|---|---|---|---|
| tip 2a00b00, `--maxWorkers=2` | 303 passed | 4,987 passed, 2 skipped | 0 | 310 s |
| tip 2a00b00, default workers | 303 passed | 4,987 passed, 2 skipped | 0 | 329 s |
| 30d0dc7, `--maxWorkers=2` | 303 passed | 5,032 passed, 2 skipped | 0 | 263 s |

No `onTaskUpdate` timeout and no unhandled error in any run. The tip is green. 5,034 - 4,989 = 45 fewer tests, as
claimed. The builder's error appeared only under its own load, and the branch only removes and lightens tests. That it is
the machine and not the branch is inferred.

## 6. Namespace runs on the tip (held)

All of these ran inside `unshare -Urn`, after `npm ci` outside it.
- lo was brought up by ioctl, since `ip` is not installed. `/proc/net/dev` showed lo only, with no route.
- The outside fetch failed with EAI_AGAIN. ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY and the proxy variables were unset.
- `npm run check`: 0. `npm run build`: 0. Full `npx vitest run`: 0 (section 5).
- No real model or speech call is possible there. 30d0dc7 also passed `check` and `build`.

## 7. Hygiene (held)

- All 8 commits have author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, a subject
  only, no body and no trailers.
- The diff adds no email address. Its only capitalised words are code and English words. Demo names in the diff are Echo
  and Sam.

## 8. Lean

- `packages/backend/src/test-helpers/random.ts`: fine. It sits in an existing test-helpers folder and is used by 2 files.
- `packages/frontend/src/utils/testRandom.ts`: fine. It is used by 3 files and not imported by app code. One inline copy
  remains (F5).
- `picture: boolean`: fine. It is required, there is one call line, and it is what the review asked for.
- Nothing else was added.

## Not verified

- Browsers other than Chromium (and Chromium only for the DOMPurify check).
- A live app: callers were tested as functions and route tests only.
- An idle machine. Load was 7-21 throughout, so absolute times are inflated. Comparisons ran side by side.
- The builder's exact `onTaskUpdate` run was not reproduced.

Cleanup: worktrees vc-hard-old, vc-hard-new and vc-hard-mut removed. My processes (mutant runners, a loopback http.server
for the DOMPurify page) were stopped by PID. The browser session's files were removed from the main checkout. Scratch
is in /tmp/claude-0/s/894422419477/scratchpad/vc-hard/. Nothing was committed or pushed.
