# Verify bash/hardening (e1bdff2) - round 3

VERDICT: DO NOT SHIP

RECOMMENDATION: (c) as built, the emphasis machinery is more risk than it removes. The simplest version I would trust is
(b)-shaped: keep the stand-in redesign of the nesting guard, which is good, and replace the emphasis pairing with a much
smaller rule. Details are in "Recommendation" below.

The stand-in redesign did what it set out to do. I found no XSS. DOMPurify still runs last, on the restored HTML
(markdown.ts:63, :69). Pass 2's 13 backslash-in-code repros are all fixed, and code bodies equal marked-alone's on 3,421
of 3,426 guarded inputs; the 5 that differ are structural changes on lines with 25+ markers. The live app had 0 page
errors on 50 seeded threads (main: 20 crashes or blank pages).

What blocks shipping is the emphasis pairing (a8f720a/3625bca). It changes ordinary long messages that main draws
correctly in under 100 ms. Those are exactly the owner's cases: a long glossary, a list, a table, a changelog, and a
member list with email addresses.

## Blockers
B1. **Long glossaries, lists, tables and changelogs lose their formatting part-way down.**
    - Cause: `MAX_KEPT_RUNS = 8000` (markdownEmphasis.ts:28, applied at :290). In a blank-line block with more than 1,000
      runs, any matched run after the 8,000th is turned into plain characters. The reader sees the literal `**`, `*` and `~~`.
    - Measured in Chromium with real DOMPurify, and confirmed in the live app:

      | Input | Main | Tip | Formatting stops at |
      |---|---|---|---|
      | `**Term N**: the *first* and *second* sense` x 1,500 | 35 ms, 1,500 strong | 43 ms, 1,334 strong | line 1,334 |
      | `- **Item N** with *note* and ~~old~~` x 3,000 | 72 ms | 67 ms | item 1,334 |
      | `\| **kN** \| *vN* \|` table, 3,000 rows | 61 ms | 65 ms | row 2,000 |
      | `- **Item N** done` x 5,000 | | | item 4,001 |
      | 4,500-term glossary | | | item 4,001 |
      | 4,500-step ordered list | | | item 4,001 |
      | 443 KB changelog `- **fix(core)**: ...` x 6,000, no blank lines | 54 ms | | line 4,001 |

    - What it looks like (glossary, lines 1,333 to 1,335):
      - Main: `<strong>Term 1334</strong>: the <em>first</em> and <em>second</em> sense`
      - Tip: `<strong>Term 1333</strong>: the <em>first</em> and <em>second</em> sense`,
        then `<strong>Term 1334</strong>: the *first* and *second* sense`, then `**Term 1335**: the *first* and *second* sense`
    - Corpus: 381 of my 12,000 generated inputs differ from main for this reason alone. A tip build with the cap removed
      equals main on all 381.
    - The cap costs little to remove: 1,000 open `**a` plus 15,000 pairs took 117 ms with the cap and 227 ms without it
      (main: 4.8 s). A 10,000-term glossary took 92 ms with and 158 ms without.
    - The owner's stated cases pass: 600-term glossary, 2,000-item list, 1,500-line quoted glossary, 800-row table. The
      tests stop just below the cliff.
B2. **Bare email addresses link to the wrong person.**
    - Mechanism: the analyser does not skip email addresses (markdownEmphasis.ts:158-228). The intraword `_` in
      `first_last@...` is partnerless, so past the allowance it becomes `&#8262;`. marked's email autolink cannot cross
      that, so it starts after it. The visible text is unchanged; the href becomes `mailto:last834@example.com`.
    - `- Member N: first_lastN@example.com`:
      - 900 lines: 0 wrong.
      - 1,200 lines: 367 of 1,200 links wrong. Confirmed live.
      - 3,000 lines: 2,667 wrong.
    - It also happens without any heavy paragraph, through the per-message work budget (markdownEmphasis.ts:30-31, :91).
      The test document was 40 paragraphs of 60 lines, each line with snake_case words, a `**step N**` and
      `user_N@example.com`. That is 190 KB, and no paragraph has more than ~300 runs.
      - From paragraph 8 on, 1,835 of 2,400 mailto links are wrong. Main: 0.
      - Bold was kept: 2,400 strong on both.
    - A link whose address differs from its text, in content a person could paste, is a blocker under the owner's rule.

## Non-blocking findings
F1. **The stand-in leaks as visible text, with a wrong href.**
    - Applies to a neutralised `_` or `*` at the end of a bare `ftp://` URL, or of `http(s)://` or `www.` that directly
      follows a letter. The analyser only skips `http(s)://` and `www.` after a non-letter (markdownEmphasis.ts:177).
    - marked's GFM autolink strips the trailing `;` of `&#8262;`. The restore regex (markdownGuard.ts:237-240) then never
      matches.
    - The reader sees `ftp://a_b.com/c_d&#8262` followed by `;`, and the href ends in U+2046.
    - A 1,200-line listing `file N: ftp://files.example.com/pub/data_N_` shows 992 visible `&#82..` strings, live.
    - Needs a heavy paragraph or a spent budget, and a URL that ends in `_`/`*`. Low plausibility, but it breaks the
      "never visible" rule.
F2. **The whole guard is trivially disabled** (markdownGuard.ts:232-233).
    - The guard turns off when the message contains `&#826` `&#827` ... `&#835`, which is 50 bytes. Any message holding
      3,000 consecutive references (`&#8000;` ... `&#10999;`) does too.
    - Then `"**a " x 4000` takes 2.1 s again: 2.5 s long task live on the tip, main 2.3 s.
    - Nesting attacks fall back to plain text: 0 page errors live.
    - Not worse than main, but the protection can be switched off. Fix: search for a free base without limit (there is
      always one), or use a stand-in that cannot be typed.
F3. **Ref-style links and footnote-like references break when their label contains a neutralised `_`.**
    - The label in the heavy paragraph no longer matches the definition in another block.
    - Repros: `PAD + "[r_1]\n\n[r_1]: http_x://a_b"` and `PAD + "text[^n_1]\n\n[^n_1]: foot_note"`, with
      `PAD = "x_y ".repeat(1200)`.
    - Main links them; the tip shows `[r_1]` as plain text.
F4. **Pairing disagrees with marked on `~`.** marked 15 draws strikethrough with a lazy regex, not with flanking runs.
    - With the kept cap and both budgets removed, 345 of 600 strikethrough-heavy inputs still differ. The smallest was 12 KB.
    - The cause is lines such as `~/path` and `~91 items` mixed with `~~x~~`. Main's own output strikes across lines there,
      so the tip's is arguably better, but it differs.
    - Rule-of-3 inputs (`*foo**bar**baz*`, `**foo*bar**baz*` x 400+) differ in 266 of 600. The tip makes visibly broken
      `**foo<em>bar</em>baz**`. That needs repeated CommonMark edge cases.
    - Also: a heading or list item after a paragraph with more than `allow` unmatched openers loses its own emphasis.
      Repro: `"**a ".repeat(1200) + "\n# h *x*"`. The guard pairs across marked's block boundaries.
F5. **The tip is slower than main on some 10-20 KB mixes.** The stand-in lengthens text that marked rescans quadratically.

    | Mix (fuzz-perf.cjs seed) | Size | Main | 8f9e50f | Tip | marked alone |
    |---|---|---|---|---|---|
    | `\|`, `[`, `x_y`, `](` (983) | 8 KB | 1,042 | 911 | 1,311 | 944 |
    | same | 11 KB | 2,618 | 2,408 | 4,197 | 2,323 |
    | same | 20 KB | 16,335 | 16,132 | 28,750 | 15,538 |
    | `___`, `](`, `a`, `[`, `\_` (407) | 14 KB | 1,273 | 1,201 | 2,555 | 1,288 |
    | `\_`, `*` (1973) | 95 KB | 586 | 715 | 1,222 | 566 |
    | `_`, `\*` (1610) | 95 KB | 392 | 375 | 970 | 287 |

    Times in ms. Elsewhere the tip is faster or equal: see the 95 KB fuzz below.
F6. **The guard's own memory and time grew about 10x since pass 2.**
    - 10 MB in 1.8 to 4.3 s on 28 guarded shapes (pass 2: at most 291 ms), with a heap peak of up to 1.3 GB (`~~a~~`,
      `*a*`, `a_`, `<x_...`).
    - 1 MB: at most 572 ms and 100 MB. Linear (1 MB to 10 MB = 6 to 10x) under a load average of 6 to 14.
    - About 130 bytes of heap per input byte in analyse() (markdownEmphasis.ts:106-296).
F7. **A timing test fails under load.**
    - markdown.emphasis.test.ts:221 ("60 paragraphs at the cap ... < 2000") failed 2 of 10 runs under load (2,253 ms and
      2,589 ms). It passed 20 of 20 at ambient load.
    - markdown.emphasis.test.ts takes 10.4 s median and 17.3 s max at ambient load (6 on 4 CPUs), and 28.5 s median under
      load. That is over ~15 s on a not-idle machine. I could not get an idle machine.
F8. **Test gaps (mutants that survive).**
    - `MIN_PARTNERLESS_KEPT` 0.
    - HTML `<` skip removed; link-destination skip removed.
    - Stand-in chosen even when it is in the message (`SENTINEL_BASES[0]`).
    - Restore skipped for html tokens, link hrefs, link titles, or table rows.
    - A quadratic `restore` (find, splice, repeat) makes the suite HANG past 120 s instead of failing.
    - A linear stack scan in pairing survives, but it is bounded by `allow`, so it is not a real quadratic.
F9. **UPGRADE.md is not true.**
    - It says marks without a partner are drawn plain ("keeps the first 1,000 of them at most") and that "ordinary messages
      draw exactly as before".
    - In fact matched marks are dropped past 8,000 (B1), the allowance can be as low as 8 (budget), and ordinary messages
      change (B1, B2).

## Pre-existing (main has them too; the guard does not touch them)
- marked's link/autolink quadratics are not guarded at all. The fuzz mix `[`, `http://x.y/`, `<`, `</b>`, `](` (seed 1664)
  takes:

  | Size | Main | Tip |
  |---|---|---|
  | 12 KB | 1.4 s | 1.4 s |
  | 15 KB | 2.9 s | 2.5 s |
  | 20 KB | 6.1 s | 5.5 s |
  | 50 KB | | 88 s |
  | 95 KB | | 600 s |

  The size at which a message first blocks the thread for more than 2 s is about 10-14 KB on both, through this family.
  The emphasis guard does not change it.
- The CSP reports an inline handler for `<img onerror>` in a message, on tip and main alike. Nothing runs.
- prompts-system tests fail when the server's `prompts/wakes` exists (removed before every vitest run here).

## Per section
1. **Security.**
   - Read the pipeline: guard, lexer, token restore, parser, global restore, then DOMPurify (markdown.ts:58-73).
   - Stand-in choice: the message must not contain the 3-digit prefix (markdownGuard.ts:232). Restore is one regex pass
     over decimal `&#NNNN;` only.
   - `&amp;#8262;`, `&#x2045;`, `&#08261;`, split references (`&#82_61;`), `\&#…`, and a literal reference in a code span
     each render the same as main.
   - In Chromium with real DOMPurify, 140 crafted cases (probe/sec3.cjs):
     - Variants: heavy-paragraph underscore pad, unmatched `**` pad, 30-deep line, and both.
     - Locations: href, title with a quote, `javascript_:`, long `<a>` / `<img onerror>`, an underscore attribute, image
       alt, long autolink, ref definition, email, table, heading, comment, `<script>`/`<style>` blocks, kbd/pre raw,
       footnote-like text, mailto, ftp, `xwww`, fence info, task list, and the 12 pass-1 payloads.
     - Plus the all-prefix bypass and 3,000 distinct references.
   - Result: `__xss` null, no on* attribute, no `javascript:`, no page error.
   - Differences from main: F1, F3, B2, F4-heading, and the 25+ line cases by design.
   - Live (built app, 50 seeded threads each on tip and main): tip 0 page errors, `__xss` null, no on*/javascript:.
     Main crashed or blanked 20 (RangeError / React #520).
2. **Ordinary content.**
   - Golden 71: 0 differences.
   - Pass-2 corpora regenerated (8000/777, 5018/4242, NODEEP 6000/999): 1,270, 799 and 127 differ from main. All are
     25+ marker lines (classified by the guard plan: 0 emphasis-caused). 238, 132 and 27 of them are new against
     8f9e50f, because HTML blocks are no longer exempt.
   - New emphasis-weighted generator (probe/gen-emph.js, 20 kinds):
     - 6,000 small inputs: 0 differences.
     - 12,000 mixed inputs (half large): 1,157 differ where main rendered in under 1 s (main max 193 ms). By kind:
       glossary 185 of 600, table 77, hard-break prose 119 (these 381 are B1), rule-of-3 266, strikethrough 510.
     - Snake_case, maths, chat logs, URLs, CJK, nested, headings and changelogs with blank lines: 0 differences.
   - Three most plausible: B1 glossary, B1 list/table, B2 email list.
3. **Performance.** Chromium, renderMarkdown in ms, main / 8f9e50f / tip / marked alone:

   | Input | Main | 8f9e50f | Tip | marked alone |
   |---|---|---|---|---|
   | `**a ` 15 KB | 1,885 | 1,963 | 13 | 2,248 |
   | `**a ` 95 KB | 77,595 | 78,721 | 27 | 76,718 |
   | `_a ` 95 KB | 63,920 | 64,760 | 22 | |
   | `~~a ` 95 KB | 2,129 | 2,181 | 99 | |
   | list-indent-skip 95 KB | 3,308 + throw | 3,242 | 5 | |
   | fence-indent-stars 95 KB | 3,840 + throw | 3,691 | 23 | |
   | deep emphasis 95 KB | 1,767 + throw | 1,708 | 30 | |
   | nested words 95 KB | 18,138 + throw | 16,663 | 34 | |

   Pass-2 finding 2 is fixed.
   - Fuzz: 2,000 mixes x 3 sizes = 6,000 tip renders, fixed seeds (probe/fuzz-perf.cjs, fuzz-perf2.cjs).
     - Nothing threw out of renderMarkdown, and nothing fell back.
     - Medians: 20 KB 20 ms, 50 KB 51 ms, 95 KB 98 ms. p99 at 95 KB: 4.8 s.
     - 17 renders hit the 20 s cap; all are the marked link family (see Pre-existing).
   - Live long tasks: tip at most 349 ms on the ordinary B1 docs and 2,475 ms on the F2 bypass.
   - Smallest message over 2 s: tip about 10 KB through seed 983 (F5), or 15 KB plus 50 bytes through F2. Main: about
     10 KB (seed 983) or 15 KB (`**a `).
   - Budget cliff: see B2. Formatting itself survives the budget; the cliff in a 300 KB changelog comes from the B1 cap
     at line 4,001, and only when it has no blank lines.
4. **Guard redesign.**
   - Live: every pass-1/2 crash input rendered with no page error and no blank body.
   - Pass-2 backslash repros: all 13 now give code equal to marked alone and text equal to main. 8f9e50f had a `\` in
     all 13.
   - Code-body property: 3,421 of 3,426 guarded pass-2 inputs and 1,200 of 1,200 guarded emphasis inputs match
     marked-alone's `<code>` bodies. The 5 misses are structure changes on 25+ marker lines; no stand-in or `\` appears.
5. **deriveCanvasTitle** (tip versus main's function).
   - 300,000 short and 100,000 long first lines (4,100-50,000 chars) plus pass 2's 15 named repros: 0 differences.
   - Only spans crossing 1,000,000 differ: bold, code and link at 1M.
   - Node timing, 0.5 / 1 / 10 MB first lines of 17 shapes (`*`, backticks, `[`, `](`, `![a](`, `[a](`, `#`, `>`, `- `,
     `**a `, `*a`, links and others): at most 29 ms. Linear; the emphasis and code regexes are not quadratic.
   - Live save-to-canvas on the tip:
     - 500k `*` 19 ms and 500k backticks 13 ms, with a parallel /api/health at 12 ms and 8 ms.
     - 1 MB shapes at most 88 ms; 10 MB `*`, backticks, `[` and `**a ` 183-212 ms.
     - No stall. Main is equally fast on `*`/backticks.
6. **Tests.**
   - The 7 changed files (123 tests), 20 runs ambient: all pass. Medians: emphasis 10.4 s, guard 5.7, canvas-title 6.0,
     backend markdown-links 2.9, markdownLinks 1.9, code 1.6, htmlStrip 0.8. Together 29.3 s median, 46.7 s max.
   - 10 runs under load (mutant runs plus 3 burners): 2 failures (F7). Together 81 s median.
   - Mutants, 32 + 1:
     - Killed: threshold off / 2000, allowance constant, run cap, between-spaces, kept cap, both budgets, code skip,
       URL skip, `~`, inert, restore code / codespan / tokens / final / items, depth 100, HR, fence tracking, indented
       hint, digit position.
     - Survived or hung: F8.
   - Full suite on the tip: 304 files, 5,063 passed, 2 skipped, 142 s. Matches the builder.
7. **Branch.**
   - 8f9e50f..e1bdff2 touches only the 12 claimed files. Nothing under theme/ or public/skins, no CSS.
   - ws.ts, VoiceRecorder.tsx and Composer.tsx are untouched against main. /tts has no consent or voice.enabled gate.
   - `npm run check` and `npm run build` pass (tip and main).
   - All 7 commits: author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, one subject
     line, no body or trailers. e1bdff2 holds two changes (noted).
   - No email in the diff; demo names Echo and Sam only. UPGRADE.md: F9.

## Recommendation
What the machinery buys:
- 15-95 KB of open `**`/`_`/`*` drops from 2-78 s to under 120 ms.
- Deep emphasis no longer throws.

What it costs:
- Silent damage to long ordinary documents (B1).
- Wrong link targets (B2).
- Leaks (F1), a 50-byte off switch (F2), ~300 lines of pairing logic that disagrees with marked's (F4).
- Up to 2x slowdowns (F5) and 1.3 GB at 10 MB (F6).
- It leaves the worst real stall (marked's link family, 6 s at 20 KB) untouched.

Options:
- **(a) Ship as is: no.**
- **(b) Keep it with fixes.** Needed fixes:
  1. Delete MAX_KEPT_RUNS.
  2. Skip email addresses, every scheme autolinks, and reference labels in the analyser, or never neutralise a
     non-flanking intraword `_` at all. It cannot open or close, so neutralising it buys nothing.
  3. Remove the message-wide budget, or count only runs that can open or close.
  4. Choose stand-ins from an unbounded range (F2).
  5. Restore after stripping a trailing `;` too (F1).
  6. Add tests at 5,000-item lists and 1,200-email lists.

  Even then the pairing would still differ from marked on `~` and rule-of-3.
- **(c) Simplest alternative I would trust: revert a8f720a/3625bca and use a plain-text fallback.** Keep the nesting
  guard and stand-ins. When a paragraph has more than N delimiter runs that cannot pair (count runs that can only open,
  or a cheap pass), render the whole message as the escaped plain-text fallback that already exists (markdown.ts:30).
  - Cost to the reader: only adversarial-looking messages lose formatting, and they lose all of it, visibly and
    honestly. No silent half-formatted documents and no wrong links. A 5,000-item bold list is unaffected, because its
    runs pair.
- **Most robust option: render markdown in a Web Worker with a time limit** (for example 300 ms). Show the escaped
  plain text meanwhile and on timeout.
  - Covers the marked link family that no guard covers.
  - Cost: a frame of plain text before formatting on large messages, plus worker plumbing (marked and DOMPurify need a DOM
    for sanitising, so sanitise on the main thread after).

I would do (c) now and the worker later.

## Measured versus inferred
- Measured: every number above, in Chromium with real marked 15.0.12 and DOMPurify 3.4.17, or in node, or live.
  Load average was 6 to 17 on 4 CPUs throughout, so absolute times are inflated; comparisons ran side by side.
- Inferred:
  - The F6 bytes-per-input figure (from heap deltas).
  - That the F5 slowdowns come from the longer text (the stand-in is 7 characters for 1).
  - That removing the kept cap is safe for time (measured on 4 shapes only).

## Not verified
- Browsers other than Chromium.
- An idle machine for the test timings.
- Main's live save-to-canvas on 200k `[` (the request hit ECONNRESET; pass 2 measured 15.5 s).
- Fuzz shards 0-2 were restarted with a 20 s cap per render after the first runs stalled for more than 30 minutes on
  marked-link cases. Shard 3 ran uncapped (600 s max).
- Screenshots of skins: not needed, no skin code changed.

## Cleanup
- Loopback namespace (`unshare -Urn`, lo only, no route), netcheck at start and end: ENETUNREACH. The DNS name resolves
  only from /etc/hosts.
- Servers ran only through .review/hd3/bin/serve.sh, which refused on the host.
- Model URL: 503 stub. 28 requests, all on loopback: 22 POSTs from the outlook summarizer, 2 HEAD and 4 GET from the
  agent SDK. The fetch guard logged no outside host.
- Stopped every process I started, by tracked PID (mypids.txt): servers, stubs, Chromium runners, burners, mutant
  runner, namespace holder.
- Removed sanctum.yaml, data, logs and prompts/wakes, then the worktrees hd3-t, hd3-p, hd3-m and hd3-x.
- The main checkout is unchanged apart from .review. Nothing committed or pushed.
- Evidence: .review/hd3/ (7.4 MB). The pass-2 corpora regenerate with `node probe/gen.mjs 8000 777` (and so on), and the
  bundles with `lib/entry-*.ts` and esbuild.
