# Verify bash/hardening (9adae74) - round 4

VERDICT: DO NOT SHIP

RECOMMENDATION: do not keep the detector as built. Ship the branch at "reverts plus stand-in guard" (32ce357,
f89b89a, 0864cf0, 309826b with the UPGRADE.md sentence corrected), without fbdd4d8/9adae74, and leave emphasis freezes
to an off-main-thread renderer with a time limit. Reasons in "Recommendation" at the end.

## Blockers
B1. **The detector shows ordinary small messages as plain text, although main draws them in a few milliseconds.**
    The smallest one found is 1.6 KB.
    - Cause: the `_` rule. The test is `peak x (runs + 99 x intra) > 1,500,000`, and "any intra run" stands in for
      MIN_PEAK (markdownSlow.ts:44).
      - Every `_` after a space opens (markdownSlow.ts:107). An identifier such as `_process_batch` never closes.
      - So each line adds 1 to peak and 2-4 intraword runs. About 40-80 such lines in one unit (no blank line) is enough.
    - The weight of 99 was calibrated on contiguous `a_a_a_`. Main takes 1,207 ms on `'_a ' + 'a_a_a_' x 8000`.
      Spaced snake_case words are what people write, and for them the rule is about 30x too strict:
      `'_a ' + ' a_b_c' x 8000` takes 37 ms (node, marked alone).
    - Grid (node; lines `_pN max_retry_count_N`), every case below is flagged:
      - 60 openers and ~300 intraword runs: main 8 ms.
      - 10 openers and ~3,000: main 24 ms.
      - 300 openers and ~3,000: main 136 ms.
    - Confirmed in Chromium with real marked 15.0.12 and DOMPurify 3.4.17, median of 5 renders (var/chrom-fp.txt). The exact
      documents are in var/fp-docs.json. Also confirmed live: in the built tip app the two tables render with no
      `<table>` (live/view-tip.txt).

| Kind (honest content) | Size | Lines | Rule (peak / runs / intra) | Main | Tip shows |
|---|---|---|---|---|---|
| CSV with a `_id` column | 1.6 KB | 71 | load_ (71 / 283 / 212) | 2.6 ms | plain text |
| Python module constants `_cache_size_N = N` | 1.7 KB | 79 | load_ (79 / 269 / 190) | 2.0 ms | plain text |
| Markdown table of fields `_internal_flag_N` | 2.7 KB | 57 | load_ (55 / 330 / 275) | 1.7 ms (table) | raw pipes |
| `ls` output (`_config.yml`, `_posts`, `__init__.py`) | 3.1 KB | 245 | load_ (107 / 315 / 140) | 4.4 ms (bold) | plain text |
| SQL naming `_etl_loaded_at`, `_is_deleted` | 3.6 KB | 33 | load_ (66 / 297 / 231) | 2.3 ms | plain text |
| Log lines `calling _process_batch(batch_id=N)` | 4.2 KB | 62 | load_ (62 / 310 / 248) | 5.5 ms | plain text |
| Prose naming helpers `_parse_header_line`, `_normalize_key` | 6.2 KB | 1 para | load_ (55 / 329 / 274) | 1.7 ms | plain text |
| Data-dictionary table with `_id`, `_rev`, `_created_at` rows | 7.3 KB | 111 | load_ (37 / 456 / 419) | 3.0 ms (table) | raw pipes |
| Pasted `<style>` block (`*:first-child`) | 38 KB | 616 | load* (1,226 / 1,226 / 0) | 1.7 ms | plain text |
| Quoted fenced C (`> ```c`, pointers) | 73 KB | 2,594 | load* (435 / 3,453 / 0) | 2.0 ms (code) | plain text |
| C indented 8 spaces under `1.` (the builder's admitted case) | 89 KB | 2,593 | load* (435 / 3,453 / 0) | 4.6 ms (code) | plain text |
| Roleplay, one line in 9 with an unclosed `*action` | 93 KB | 2,670 | load* (298 / 5,043 / 0) | 166 ms | plain text |
| Quoted fenced Python | 94 KB | 1,842 | load* (1,227 / 1,226 / 0) | 1.5 ms (code) | plain text |
| snake_case paragraph with one `_word` | 110 KB | 2 | load_ (1 / 15,001 / 15,000) | 10.5 ms | plain text |
| `.gitignore` globs `**/*.log` | 173 KB | 15,001 | between* (15,001) | 132 ms | plain text |
| Maths `x_i = a*b*c` | 186 KB | 1 | between* (15,002) | 46 ms | plain text |
| CSV with `3*` / `*` cells | 308 KB | 15,002 | between* (15,001) | 68 ms | plain text |

    - The node corpus adds these flagged documents where main is under 300 ms (marked alone):
      - CSV 579-965 KB: 96-175 ms.
      - Maths 236-638 KB: 53-141 ms.
      - Tables with `~N` cells 734-987 KB: 214-310 ms.
      - Tracebacks 154-167 KB: 284-297 ms.
    - Effect on the reader:
      - Where main draws no formatting at all (logs, SQL, CSV), the fallback looks almost the same: no `<p>`, no
        clickable links.
      - Where main draws structure, the whole message loses it: tables, quoted code, a list with code, and any model
        answer that contains such a table or paragraph.
    - The owner's rule names unfenced logs, code, snake_case lists and roleplay with stray stars as very common
      content, so any one of these is a blocker. There are 17 kinds here, and the smallest is 1.6 KB.
B2. **Trivial bypasses.** A few characters restore main's freeze for every caught emphasis shape (section 3).
    - The 8-character prefix `"    ```\n"` hides everything after it: the detector takes an indented fence for a fence,
      marked does not.
      - `"    ```\n" + "**a " x 3,750` (15 KB): 2.9 s on the tip (main 2.8 s).
      - At 50 KB: 31 s on both.
    - Escaping the first star (`\**a ` instead of `**a `, one extra character per repeat) is not flagged from 25 KB
      (2.0 s) to 60 KB (11.6 s). The detector does not know backslash escapes.
    - The 3-character `` \` `` + payload + `` ` `` is also missed (15 KB: 3.1 s): the detector takes an escaped
      backtick for a code span.
    - So are lines starting `2. ` after a first line (16.9 KB: 2.9 s). The detector splits units there; marked does
      not, because only `1.` can interrupt a paragraph.
    - The task's rule makes a bypass a blocker when it is trivial. These are 1 to 8 characters.

## Non-blocking findings
F1. **A timing test fails under load** (it passed 10 of 10 at load 9-10).
    - markdown.slow.test.ts:195 ("a unit that grows without end ... < 1500") failed in 10 of 20 runs at load 9-17 on
      4 CPUs, at 1,510-2,075 ms.
    - markdown.slow.test.ts took 15.6 s median and 25.0 s max in those runs, which is over the ~15 s limit (section 6).
F2. **Some mutants survive or hang.**
    - Survive: MIN_PEAK 12 to 100; a fence closed by any fence-like line (the close rule is untested).
    - A planted quadratic detector makes the suite hang (more than 120 s) instead of failing.
    - A planted quadratic restore now fails in 41 s, which fixes pass 3's F8 for restore.
F3. **The stand-in can eat a user's `&#N` with no semicolon, inside raw HTML.**
    - This needs the guard to be active: a line with 25 or more markers.
    - It only happens inside an HTML block or tag, where marked leaves `&` as written. Example:
      `<div>\n&#8260 x\n</div>\n` + `"> " x 30`.
      - Main: the browser shows ⁄.
      - Tip: the restore regex `&#8260(?!\d)` (markdownGuard.ts:155) removes it.
    - In ordinary text marked writes `&amp;#8260`, so nothing is eaten there (measured, var/sec4b.txt). Very low
      plausibility.
F4. **UPGRADE.md, sentence by sentence.**
    - Sentence 1 (more than 24 markers drawn as text): true.
    - "Thousands of emphasis marks that never close ... is shown whole as plain text ... so neither can freeze or crash
      the thread": not true.
      - It takes about 55 unclosed `_` (B1), not thousands.
      - Freezes remain through B2 and the link family.
    - "Every other message draws exactly as before": false (B1).
    - The last sentence (link mixes still slow; only a worker with a time limit cures it): true.
F5. **The detector misses honest unfenced JSON that freezes main and tip alike.**
    - Mongo-style JSON with `"_id"` takes 0.5-5 s at 72-254 KB on both, and is flagged only from about 327 KB (where
      main takes 9-74 s).
    - Not worse than main.

## Pre-existing (main has them too)
- marked's link family is not guarded.
  - `[a](` x 5,000 (20 KB): main 182 s, tip 153 s, 8f9e50f 158 s.
  - Fuzz seed 983 (`|`, `[`, `x_y`, `](`), main / tip: 12 KB 3.3 / 3.2 s; 15 KB 7.6 / 6.8 s; 20 KB 21.6 / 17.5 s.
  - Fuzz seed 1664, main / tip: 15 KB 1.8 / 2.0 s; 20 KB 5.2 / 4.7 s.
  - Fuzz seed 407, main / tip: 20 KB 3.5 / 4.2 s.
- Main's save-to-canvas stalls the server on a long `[` first line.
  - 200,000 `[`: ECONNRESET.
  - 1,000,000 `[`: headers timeout, and the server had to be killed.
  - The tip takes 30 ms and 51 ms.
- The UPGRADE.md merge conflicts with voice-server-limits, phone-step2 and phone-layout. The api.ts conflict with
  phone-step2 already existed at e1bdff2.
- The CSP reports an inline handler for `<img onerror>` in a message, on both builds; nothing runs.

## Per section
### 1. False positives (the main question)
- Node, detector only:
  - 31,200 generated documents: 39 realistic kinds, sizes 1 KB-1 MB on a log scale, 4.5 GB in total.
  - Generator: probe/gen4.cjs. Kinds: model answers with headings, lists, tables and fences in 12 languages;
    unfenced C, Python, Rust, Go, JS and shell; diffs; `git log --graph`; logs; CSV; JSON; YAML; env dumps; roleplay;
    chat exports; poetry; contacts; URLs; tildes; multi-language text; footnotes and censoring; ASCII art;
    Markdown tutorials; snake_case lists; .gitignore; SQL; code indented after a list; stack traces; changelogs; TODO;
    maths; tables; emoticons; HTML; mixed pastes.
  - 883 yes, all at 155 KB or more. The mirror with reasons (lib/stats.cjs) agrees with the real function on all
    31,200.
  - By kind:

    | Kind | Yes | Main (node) |
    |---|---|---|
    | json | 122 | 9-74 s (correct) |
    | jsonPretty | 138 | 2.4-21 s (correct) |
    | env | 183 | 0.44-8.9 s |
    | sql | 144 | 0.7-4.6 s |
    | emoticons | 95 | 1.6-11 s |
    | yaml | 5 | 0.44-1.3 s |
    | csv | 33 | 96-175 ms: false positive |
    | math | 138 | 53-141 ms: false positive |
    | table | 15 | 214-310 ms: mostly false positive |
    | stackTrace | 5 | 284-4,132 ms |
    | py / rust / go / roleplay | 1 / 1 / 2 / 1 | not timed |

  - Targeted shapes (probe/targeted*.cjs): the B1 table. Shapes that stay clear up to 20,000 lines: unfenced `git log
    --graph`, log lines with `***`, footnote marks, a table with `N.99*` cells, Python with blank lines, BEM HTML,
    JSON without `_` keys, a CSV without stars.
- Chromium, tip versus main, full renderMarkdown (probe/chrom-diff.cjs):
  - 3,120 documents, 39 kinds, 1-300 KB, 153 MB.
  - 4 differ, all detector yes: env dumps of 162-210 KB that main renders in 611-1,010 ms, so they are correct flags.
  - 0 differ without a yes, so outside 25-marker lines the output is byte-identical to main.
- Not reached: a 3,000-document Chromium run weighted to the B1 shapes. The targeted shapes were confirmed one by one
  instead.

### 2. Catches
In Chromium, in ms. "F" means the output is exactly the sanitised escaped fallback. Full table: var/perf4.txt.

| Shape | Size | Main | 8f9e50f | Tip | Detector |
|---|---|---|---|---|---|
| `**a ` | 15 KB | 2,276 | 2,261 | 0 F | 0.1 |
| `**a ` | 49 KB | 22,731 | 22,397 | 1 F | 0.3 |
| `**a ` | 93 KB | >20,000 | >20,000 | 1 F | 0.7 |
| `*a ` | 93 KB | 73,324 | 71,002 | 2 F | 1.0 |
| `_a ` | 93 KB | 67,948 | 64,831 | 1 F | 0.4 |
| `~~a ` | 93 KB | 2,985 | 3,133 | 1 F | 0.5 |
| mixBUL | 93 KB | 2,036 | 1,889 | 2 F | 0.8 |
| boldUnderMix | 93 KB | 45,146 | 44,395 | 1 F | 0.5 |
| strongInEm | 93 KB | 40,595 | 41,158 | 1 F | 0.4 |
| boldNewlines | 49 KB | 23,344 | 22,569 | 30 F | 0.6 |
| deepEmphWords | 93 KB | 13,826 + throw | 13,329 | 1 F | 0.6 |
| deepEmph | 93 KB | 2,094 + throw | 1,481 | 0 F | 0.3 |
| listIndentSkip | 93 KB | 3,798 + throw | 3,389 | 7 | 0.3 |
| fenceIndentStars | 93 KB | 3,857 + throw | 4,161 | 24 | 0.2 |
| escStar `\**a ` | 93 KB | 28,041 | 26,732 | 1 F | 0.8 |
| escStar `\**a ` | 20 KB | 1,187 | 1,088 | 1,169 | not flagged |

- Every pass 1-3 emphasis shape at a size where main is over 1.5 s is flagged and drawn as the exact fallback in
  2 ms or less (30 ms for the newline shape).
- Live in the built tip: `**a ` 15 KB had a longest task of 246 ms (main: 2.3 s).
- Misses, smallest input that freezes the thread for more than 2 s, tip versus main:
  - Emphasis only: 15 KB through B2 (main: 15 KB `**a `); `\**a ` 25 KB.
  - Mixed jumble and link family: about 12 KB on both (seed 983: 3.2 / 3.3 s).
  - `[a](` 20 KB: 153 / 182 s.
- I did not reproduce the builder's emphasis-only jumble numbers.
  - My jumbles with spaces render in 13-156 ms on both.
  - Dense `*`/`**`/`***` jumbles are flagged; that is correct, main takes 0.5-2.6 s.
  - Dense `_` jumbles are flagged although main takes 13-48 ms: false positives, but random text.
- Overhead: the detector takes 0.1-17 ms per message (a 93 KB backtick line is the worst), and the guard 0-2 ms. On
  jumbles and the link family tip and main are within noise of each other: tip is not slower.
- What the protection buys, in plain words:
  - Gone: the freeze from pasting or receiving thousands of unclosed `**`, `*`, `_` or `~~` in plain form (2-78 s at
    15-95 KB), and the deep-emphasis crashes.
  - Remaining:
    - The same freezes behind an 8-character prefix or an escaped star.
    - All link and `](` mixes from about 12 KB (seconds; minutes at 20 KB).
    - Honest unfenced JSON of 70-320 KB (0.5-5 s).

### 3. Detector safety
- Pure and read-only. It reads its argument and returns a boolean (markdownSlow.ts:38-117). When the guard is null,
  marked gets `content` itself (markdown.ts:56-57). In the 3,120-document Chromium run, everything unflagged was
  byte-identical to main.
- Never throws. 100,000 random strings from 39 atoms, including lone surrogates, NUL, CR, U+2028, form feed, NBSP,
  tabs and fences, at 0-200 KB: 0 throws, mirror agrees on all, at most 13.6 ms. 10 MB of NUL, lone surrogates, one
  line, CR, U+2028 + `**a`, backticks and fence lines: no throws.
- Linear and bounded (var/lin.txt, load around 10):
  - 30 shapes at 1 MB: 10-165 ms.
  - The same 30 at 10 MB: 36-1,281 ms. Newline-only text is the slowest (one endUnit per line).
  - Heap delta 0-20 MB, which is the size of the input string.
  - Decreasing backtick runs (a code-span search with no bound) at 4 MB: 9 ms.
- Overflow: peak x (runs + 99 x intra) is at most about 3e19 for a 512 M-character string. That loses precision but
  stays finite, and the threshold is tiny, so the comparison is unaffected. Nothing can be NaN (Math.max on finite
  integers).
- Unit-splitting bypasses (emphasis only, under 100 KB, not flagged, more than 2 s; Chromium, tip / main):

  | Trick | Smallest found | Tip | Main |
  |---|---|---|---|
  | `"    ```\n"` prefix (indented fence) | 15 KB | 2.9 s | 2.8 s |
  | `"x\n    ```\n"` prefix | 15 KB | 2.8 s | 3.4 s |
  | `` \` `` + payload + `` ` `` | 15 KB | 3.1 s | 2.9 s |
  | lines `2. **a ...` after a first line | 16.9 KB | 2.9 s | 2.9 s |
  | `\**a ` repeated (node) | 25 KB | 2.0 s | 2.0 s |
  | `` ` `` + payload + ` `` ` `` (node) | 109 KB | 2.8 s | (marked) |

- Lone CR, CRLF, setext headings, a 4-space close fence, and `**a **a a** **a **a` lines under MIN_PEAK were all
  flagged (no bypass).

### 4. Stand-in guard
- The switch-off is gone.
  - A message with all ten `&#826`...`&#835` prefixes, or 3,000 consecutive references, still gets the guard; the
    stand-in is `&#11000` in the second case.
  - In Chromium, 0 page errors and no stand-in visible.
- Choosing N is linear:
  - 1,000 references: 0.6 ms. 10,000: 3.3 ms.
  - 100,001 (`&#8260;`...`&#108260;`, 806 KB): 42 ms, stand-in 108261; reversed order 31 ms.
  - 1,000,000 references (8.9 MB): 400 ms, stand-in 1008260.
- Collisions:
  - `&#x2044;`, `&#X2044;` and `&#000008260;` are not counted as used, and are not touched by the restore.
  - `&#08260;` counts as used, so 8261 is taken.
  - `&#82601` is left alone.
  - Rendered text equals main's on the backslash-guarded text in every case (var/sec4b.txt).
  - User-typed `&#8260 x` and `&#8260x` in ordinary text become `&amp;#8260` and are not eaten. In raw HTML they are
    (F3).
- Neutralised markers carried by a 25-marker line into an HTML attribute (href, class, on*), link title, link text,
  image alt, table cell, setext and ATX heading, reference definition title, autolink neighbour, a fence 24 deep, a
  list fence, `<pre>`, `<script>`, `<textarea>` and a comment:
  - Visible text and every href/title equal main's on the backslash-guarded text, and no stand-in shows anywhere.
  - In htmlHrefAcross the tip's href equals the original text; the backslash version differs.
- Security, Chromium with real DOMPurify (probe/sec4.cjs): 241 cases.
  - Pass 3's 140 cases and the 12 pass-1 payloads, plus 29 new placement cases, each with and without a detector-yes
    pad.
  - `__xss` null, no on* attribute, no `javascript:`/`data:`/`vbscript:` href, no page error.
  - Restore still runs before DOMPurify (markdown.ts:56-59 then :69).
  - Live: 60 threads, `__xss` null, no on*.

### 5. Regression
- Live built tip in the loopback namespace (live/view-tip.txt, view-tip2.txt): all 60 threads had 0 page errors and no
  blank body.
  - That is the 50 pass 1-3 inputs (crash, hostile, stand-in attacks, ordinary) plus 8 B1 documents and 2 emphasis
    cases.
  - 11 threads first failed with "could not click thread" because they had scrolled off the list. That is a harness
    effect: they were reseeded and viewed with 0 errors.
  - Long tasks over 300 ms: `emph` 420, hostile_fallback_emph 363, ord_list3000mix 734, ord_table3000 484, and
    bypass_indentedFence 3,309 (B2).
- Code bodies equal marked alone on the guarded pass-2 corpora: 1,952 of 1,954 (c8000) and 1,223 of 1,225 (c5018).
  The same 4 structural differences as pass 3 (25-marker lines); no stand-in or `\` in code.
  - The 13 backslash repros were not rerun one by one; the property above covers the mechanism.
- List-indent shapes stay fast: listIndentSkip 93 KB in 7 ms, fenceIndentStars 24 ms.
- deriveCanvasTitle: 400,000 random and long first lines against main's function, 0 differences. Only spans that
  cross 1,000,000 differ, as in pass 3. (The 6 commits do not touch the backend.)
- Live save-to-canvas on the tip:
  - 200,000 `[`: 30 ms, with a parallel /api/health at 25 ms.
  - 1 MB shapes: 17-217 ms. 10 MB: 258-398 ms.
  - Main: ECONNRESET on 200,000 `[` and a stall on 1 MB (pre-existing).
- Notes (/canvas) with 7 heavy-HTML notes (100k `<div>`, 200k `<b>`, 50k nesting, a 1 MB `<script>`, entities,
  30k tables) plus the 17 canvases of 0.5-10 MB:
  - Tip: 0 page errors, longest tasks 0.9-1.3 s.
  - Main had a different canvas set (its server stalled), so the times are not comparable.
- Golden 71: markdown.golden.test.ts passes in the full run, and the detector says no to all 71 (markdown.slow.test.ts).
  The Chromium golden diff was not rerun.

### 6. Tests
- The 7 changed/related files (slow, guard, code, markdownLinks, htmlStrip, canvas-title, backend markdown-links):
  - 20 runs at load 6.5-17 (my probes, mutants and builds plus other agents): 10 failed, all at markdown.slow.test.ts:195 (F1).
  - Medians / max in seconds: slow 15.6 / 25.0, canvas-title 15.6 / 19.6, guard 11.2 / 16.6, markdown-links 6.4 /
    9.4, code 4.3 / 6.7, markdownLinks 3.9 / 6.0, htmlStrip 1.6 / 2.1.
  - 10 runs with only other agents' load (load 9-10.8): all passed. Medians / max in seconds: slow 7.4 / 7.6,
    canvas-title 7.0 / 8.0, guard 5.1 / 6.1, markdown-links 2.7 / 3.0, code 1.7 / 2.1, markdownLinks 1.7 / 1.9,
    htmlStrip 0.7 / 1.1. No file is over 15 s there.
- Mutants, 40 (mut/results.txt):
  - Killed (37): every threshold changed up or down (load x2, /2, +100; strike x2; between x2; run length x2;
    MIN_PEAK 1), the intra weight at 1 and 10, the intra condition, the strike limit, each of the three rules removed,
    peak in runs instead of characters, never close, always open, `~` ignored, code spans counted, blank / list /
    heading / ordered splits removed, fences counted, indented code counted, the list exemption, CR, detector not
    called, fixed stand-in, used numbers ignored, semicolon required, digits eaten, stand-in always, each restore
    removed, and the quadratic restore (41 s).
  - Survived: MIN_PEAK 100; any fence-like line closing a fence.
  - Hang: the quadratic detector (more than 120 s).
- Full `npx vitest run` on the tip: 304 files, 5,083 passed, 2 skipped, 235 s. Matches the builder.
- `npm run check` (tip): pass. `npm run build` (tip and main): pass.

### 7. Branch
- e1bdff2..9adae74 touches exactly the 9 claimed files: UPGRADE.md, markdown.ts, markdownGuard.ts, markdownSlow.ts,
  markdownCorpus.ts, the slow and guard tests, and the deleted markdownEmphasis.ts and markdown.emphasis.test.ts.
- Against main: nothing under theme/ or public/skins, no CSS; ws.ts, VoiceRecorder.tsx and Composer.tsx untouched.
  /tts (api.ts:2318) has no consent or voice.enabled gate.
- Nothing of the rewriter is left: no markdownEmphasis, MAX_KEPT_RUNS or related tests or docs. markdownCorpus.ts is
  imported only by markdown.slow.test.ts.
- All 6 commits: author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, one subject line,
  empty body (the reverts too: no "This reverts commit"), no trailers.
- Names in the diff: Echo and Sam only. The only email is the placeholder `first_last@example.com` in test content.
- UPGRADE.md: F4. The 9adae74 subject says "tighter" but the limit was raised from 800,000 to 1,500,000 (noted, as the task says).
- Merge, files only: notice-spacing is clean. voice-server-limits, phone-step2 and phone-layout conflict in
  UPGRADE.md; phone-step2 also in api.ts, which was already so at e1bdff2.

## Recommendation
What the detector buys:
- Plain repeated unclosed emphasis (2-78 s at 15-95 KB) and deep-emphasis crashes become an instant plain-text view.

What it costs and misses:
- Ordinary data-ish messages from 1.6 KB lose their formatting (B1). Logs, SQL, CSV, `ls`, field tables and prose
  about `_private` helpers are exactly what people paste.
- Anyone who wants the freeze gets it back with an 8-character prefix or an escaped star (B2).
- The link family (seconds at 12 KB, minutes at 20 KB) is untouched.

A retune could remove the B1 cases: drop the 99 weight or count only `_` openers that can actually pair. It would not
fix B2 without reproducing more of marked's block and inline grammar, which is the road the rewriter went down.

I would merge the reverts and the stand-in guard (0864cf0, 309826b, with the UPGRADE.md emphasis sentence removed or
corrected). They are clean:
- No XSS.
- No stand-in visible.
- Linear.
- No longer switchable off.
- 0 differences from main outside 25-marker lines.

I would not merge fbdd4d8/9adae74. Emphasis and link freezes should go to an off-main-thread renderer with a time
limit: show escaped plain text at once and swap in the formatted HTML when it arrives within, say, 300 ms. That
covers every family, including the ones no detector catches, and changes nothing for ordinary messages.

## Measured versus inferred
- Measured: every number above, in Chromium (playwright, headless) with real marked 15.0.12 and DOMPurify 3.4.17, in
  node (marked alone), or live in the built apps.
  - Load average was 6-17 on 4 CPUs throughout, so absolute times are inflated. Comparisons ran side by side in the
    same page.
- Inferred:
  - That the 99 weight was calibrated on contiguous `a_a_a_`. This comes from the test file and the measured
    1,207 ms versus 37 ms.
  - That a retune could clear B1.
  - The overflow bound in section 3 (arithmetic, not run at 512 M characters).

## Not verified
- Browsers other than Chromium; an idle machine.
- A 3,000-document Chromium run weighted to the B1 shapes (they were confirmed individually).
- The builder's jumble generator.
- Pass 2's 13 backslash repros one by one.
- The Chromium golden diff.
- A main-versus-tip comparison of the notes page.
- Screenshots of skins: no skin code changed.

## Cleanup
- Ran in a loopback-only user and network namespace (`unshare -Urn`, lo up, no routes).
  - Netcheck at start and end: ENETUNREACH to 1.1.1.1, loopback OK.
  - The DNS name resolves only from /etc/hosts.
- Servers ran only through bin/serve-hd4-sanctum.sh, which refuses outside the namespace (checked: exit 99 on the
  host). Random ports 24817/24818 and 25931/25932.
- Model URL: 503 stub. 14 requests, all on loopback, all from the tip server (11 POST /v1/messages, 2 GET CA-cert
  paths, 1 HEAD). Main's stub got none. The fetch guard logged no outside host.
- Stopped only my own PIDs (mypids.txt). Main's server was stalled in its own pre-existing `[` loop and needed kill -9
  on its PID, after its cwd was checked.
- Removed the runtime files I created (sanctum.yaml, data/, prompts/wakes) together with my worktrees hd4-t, hd4-m,
  hd4-p and hd4-x (`git worktree remove --force`, then prune). Stopped the namespace holder.
- Deleted the regenerable corpora from var/. Evidence left in .review/hd4/ is 7.9 MB.
  - It holds: probe/gen4.cjs (generator), lib/stats.cjs (mirror), var/fp-docs.json (exact false-positive documents),
    var/chrom-fp.txt, var/perf4.txt, var/bypass*.txt, var/sec4*.txt, live/ and mut/.
  - The bundles rebuild from lib/entry-*.ts with esbuild (NODE_PATH set to the worktree's node_modules).
- The main checkout is unchanged apart from .review. Nothing committed or pushed.
