# Verify bash/hardening (039ba28) - round 1

VERDICT: SHIP

No blocker found. The fix does what it claims on every crash and stall path tested live. The guard is incomplete, but the
escaped-text fallback catches every input it misses, and it is inert in a real browser with the real DOMPurify.

Setup: my own worktrees /home/user/sanctum-wt/hd1-t (039ba28) and hd1-c (b35834a). Everything (builds, vitest, probes,
Chromium, servers) ran inside a user+net namespace that had only `lo` and no routes. Servers started only through a launcher
that refuses outside that namespace or when a route exists (I checked it refuses from the host). The model URL went to a
loopback 503 stub, and a fetch preload stubbed api.elevenlabs.io and refused every other non-loopback host.

## Non-blocking findings
1. **The guard leaves a visible backslash inside code.** A line that is code to marked but not a fence the guard knows about
   (4-space indented code, or a fence nested in a list item) and that stacks 25 or more markers gets a backslash.
   Repro: `"    " + "* ".repeat(30) + "x"`. Main renders `<pre><code>* * * ... x`, tip renders `... * \* * ...`.
   Also `- step\n    ```\n    > > > ... (28)\n    ````. Source: packages/frontend/src/utils/markdownGuard.ts:66-106 (guardMarkdownDepth
   only detects fences at the start of a line, overLimitAt skips the leading indent). Low plausibility.
2. **Inputs the guard misses (caught by the fallback, so the whole message shows as plain text; no crash):**
   - lone `\r` line breaks: `"hello\r" + "* ".repeat(3000) + "x"`. The guard splits on `\n` only; marked turns `\r` into `\n`.
   - a backtick in a fence's info string: `` "```a`\n" + "* ".repeat(3000) + "x" ``. The guard sees a fence; marked does not.
   - ``` inside an HTML block: `"<div>\n```\n</div>\n\n" + D`.
   - nesting by indentation (tabs), 24 markers per line with the indent growing 12 tabs per line: 90 lines, 52 KB, RangeError
     after the guard. 141 KB in the real app shows as fallback text.
   - inline emphasis: `"*".repeat(6000) + "x" + "*".repeat(6000)` (12 KB), `"_"x10000 x "_"x10000`. RangeError in emStrong.
3. **The timing tests do not catch a quadratic scan.** Changing the link scan's "no (" jump to `indexOf(opener, i + 1)` (the
   naive version) makes it quadratic: 0.8 s at 400k and 3.2 s at 800k characters. It passes every test in both copies,
   because the shapes are 100k and indexOf is fast. A per-line quadratic guard (`lines.slice(0,k)`) hangs vitest past
   120 s rather than failing within seconds. A guard that re-joins the text on every escaped line passes, because no test
   shape has many escaped lines.
4. **No test covers the /tts link wiring.** Making `cleanText = (text...` skip replaceMarkdownLinks passes all 366 routes tests.
5. **The deriveCanvasTitle comment and test are wrong:** "the one place the title can differ" (canvas-title.test.ts:111).
   The title also changes when a bold span or inline code crosses 4096. The most ordinary case is a first line that is an
   inline base64 picture or a link to a URL over 4 KB: old `!screenshot Look at this bug`, new `![screenshot](data:image/png;base64,iVBOR…`.
6. **Hygiene:** markdownCases.ts:71 uses "Tom & Jerry" (cartoon names) in demo content. The rule says Echo and Sam only.
7. The brief says "73 golden messages". There are 71 inputs; the golden test has 73 tests.

## Pre-existing (not this branch)
- marked's emphasis is quadratic, unchanged on the tip. In real Chromium: `"**a ".repeat(3700)` (~15 KB) takes about 2.1 s
  (x3500 1.9 s, x4000 2.5-2.7 s); `"***a ".repeat(3000)` (15 KB) 2.2-2.4 s; `"_a".repeat(40000)` (80 KB) 2.7 s.
- The CSP reports "Executing inline event handler" from the DOMPurify chunk when a message holds `<img onerror>` or
  `<svg onload>`, on main and tip alike. CSP blocks it and nothing ran (window.__xss null).
- The html branch of noteExcerpt (CanvasList.tsx:52): `/<[^>]+>/g` on 100k "<" takes 3.4 s in node. Chromium's linear
  regex fallback probably hides this.
- /tts has no size limit of its own; only express.json's 10 MB applies (server.ts:193). Its other rules are linear: the
  worst is 0.19 s on 9 MB, and no 2 s freeze was found.
- In Chromium the old link and picture regexes are much cheaper than in node (V8's linear fallback): 200k "[" takes 0.55 s.
  So main's notes page stalls about 1.2 s in Chromium, not seconds. Other browsers were not tested.

## Numbers per section
1. Real app in Chromium: main blanks the whole app (pageerror RangeError); the tip renders all 7 messages. Fallback is
   inert (escaped `<img onerror>`, `<script>`, `<svg onload>`, `javascript:` link, `&`, quotes; window.__xss null).
   Differential with real DOMPurify in Chromium: 71 golden inputs 0 diffs. 5,018 generated and hand-written inputs: 1,144
   diffs, all lines with 25+ markers and none where main threw: 760 `>`-runs, 119 `- -`, 120 `* *`, 114 `1.`,
   175 indented-code lines, 1 starBox, 1 list-nested fence. Hand-written: nested lists to depth 10, 12-level email chains
   (incl. CRLF), rules, `1. 2. 3.`, tasks, fenced and inline code, `- - item`: identical. forwarded30, asciiArt, starBox,
   ol30, indentedCodeStars and listFenceDeep differ.
   Guard cost is linear: 1 MB at most 32 ms, 10 MB at most 364 ms. It runs on every renderMarkdown call: memoised in
   MessageBubble, re-run on each streaming word-boundary shift, and on every render in Canvas.tsx:273.
   Only one marked entry point exists (utils/markdown.ts).
2. Link scan: 0 diffs over 435,848,050 strings per copy (9-char alphabet, length 9), 72,559,411 (reduced alphabet, length
   10) and 2,000,000 random. Whole-function title, /tts and noteExcerpt: 300,000 random, 0 diffs.
   Timing: 10 MB at most 166 ms; the old regex took 4.0 s at 100k "[" and 8.0 s at 100k "![" in node.
   LIVE save-to-canvas with 200k "[": tip 41 ms, parallel request 4 ms; main 15.7 s, parallel request stalled 15.5 s.
   /tts with 200k "[": tip 47 ms, 2 ms; main 15.2 s, 15.0 s. Notes page with 100k "![": tip 56 ms, no long task;
   main 1.2 s long task (Chromium).
3. The 6 new test files (119 tests) passed 20/20 unloaded and 10/10 under load (6 busy processes on 4 cores, 7.6-9.6 s
   per run). Slowest file: markdown-links.test 2.6 s. Mutations: 14 of 15 behaviour mutants caught. The one survivor,
   frontend picture skip=1, is an equivalent mutant. Not caught: the 2 quadratic link mutants and the guard re-join
   mutant; the guard per-line mutant hangs past 120 s.
   Golden file regenerated at origin/main: byte-identical.
4. Diff touches only the claimed files: no CSS, theme or skins; ws.ts, VoiceRecorder.tsx and Composer.tsx untouched;
   /tts has no new gate. `npm run check` and `npm run build` pass on tip and main. Full vitest: tip 300 files,
   4,979 passed, 2 skipped; main 294 files, 4,860 passed, 2 skipped. All 5 commits are by Bash
   <339706802+weldbuilder@users.noreply.github.com> as author and committer, with one subject line and no body.

Stub counts: the model stub got 14 POSTs per server (from the outlook-author summarizer at boot, all 503 on loopback).
Speech stub: 3 per server. No other host. Netcheck at start and end: no route, external fetch ENETUNREACH.
Cleanup: servers, stubs, namespace and burners killed; sanctum.yaml and data removed; worktrees hd1-t and hd1-c removed.
