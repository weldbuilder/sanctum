# Verify bash/hardening (8f9e50f) - round 2

VERDICT: SHIP

No blocker found. In the real built app nothing throws or blanks a thread: 43 seeded threads on the tip had no page error,
while main threw a RangeError and blanked the app on 20 of them. On ordinary messages the rendered output matches main
exactly. The remaining problems are below. They need 25 or more stacked markers, a first line over 4,096 characters,
or a test-suite gap.

Setup: my own worktrees hd2-t (8f9e50f), hd2-p (039ba28), hd2-m (b35834a) and hd2-x (mutants), with node_modules
hard-linked. Everything ran inside a user and network namespace (`unshare -Urn`) with only lo up and no route: builds,
vitest, probes, Chromium and the servers. Servers started only through `.review/hd2/bin/serve.sh`, which refuses outside
that namespace. It checks the netns inode, that lo is the only interface and that no route exists; run from the host it
refused. The model URL went to a loopback 503 stub. ElevenLabs was stubbed by a fetch preload that refuses every other
outside host. Revien, updates, the orchestrator and handoff were off. Netcheck at start and end: no route, an outside IP
gave ENETUNREACH and DNS gave EAI_AGAIN.

Stub counts: 42 per server. These were 33 model POSTs (the outlook-author summarizer), plus 3 HEAD and 6 CA-cert GETs from
the agent SDK, all answered 503 on loopback. The fetch preload logged no outside host.

## Blockers
None.

## Non-blocking findings
1. **Backslash inside code: the guard's fence tracking falls out of step with marked.** This affects 25+ marker lines only.
   - Pass 1's two repros are gone.
   - Corpus counts (my generator): 8,000 inputs: tip 69 versus 039ba28 399. 5,018: 39 versus 255. 6,000: 6 versus 43.
   - 57, 27 and 5 of those (89 in all) are new on the tip.
   - Cause: `closesFence` (markdownGuard.ts:115-123) accepts a closer at any indentation and after any number of `>`.
     `openingFence` is tried on any line at any indentation (markdownGuard.ts:177), including a ``` that marked reads as
     paragraph text. A fence also does not close when its list item or quote ends.
   - New repros: each renders `<pre><code>` with a `\` on the tip, and identically to main on 039ba28.
     - ``"```\n> ```\n" + "> ".repeat(30) + "x\n```"``
     - ``"```\n    ```\n" + Q30 + "\n```"``
     - ``"> ```\n> code\n```\n" + Q30 + "\n```"``
     - ``"    ```\n\n```\n" + Q30 + "\n```"``
     - ``"> item\n    ```\ntext\n```\n" + Q30``
     - Here `Q30 = "> ".repeat(30) + "x"`.
   - Still present from 039ba28:
     - ``"1. Run this:\n   ```\n   code\n```\n" + Q30``
     - `"-     " + Q30` and `">     " + Q30`
     - `"<pre>\n</style>\n" + Q30`: any of the four closers ends a `<pre>` block (markdownGuard.ts:130). marked waits for `</pre>`.
     - Raw HTML that the guard does not see shows a visible `\`: `"> <div>\n" + Q30`, `"- <div>\n  " + Q30`,
       `"<span>\n" + Q30 + "\n</span>"`, `"<my-box>\n" + Q30`. These are HTML blocks inside containers, and type 7 blocks.
   - Low plausibility.
2. **Shapes the guard now skips cost seconds in marked before the fallback.**
   - Chromium times (renderMarkdown), for `"- a\n    " + "- ".repeat(n) + "x"`:

     | Input | Tip | 039ba28 | Main |
     |---|---|---|---|
     | 90 KB | 3.0 s | 6 ms | 3.5 s, then RangeError |
     | 180 KB | 7.3 s | | |
     | 500 KB | 20.3 s | 27 ms | |

   - In the live app, 90 KB gave a 2,850 ms long task in the thread.
   - `"    ```\n" + "* ".repeat(45000) + "x"` takes 3.5 s on the tip (039ba28: 23 ms).
   - Never slower than main, and main crashes. This is a regression against 039ba28, and Canvas.tsx:273 re-renders on
     every edit. It needs adversarial content.
3. **deriveCanvasTitle has more than "the one way" to differ** (canvas-title.ts:14-15, test :118).
   - On a first line over 4,096 characters, links are now replaced *before* the marker and emphasis rules (canvas-title.ts:24).
   - Out of 60,000 random long first lines, 15,937 give a different title from main. Short lines: 0 of 300,000.
   - Repros, each with `+ "z".repeat(4100)`:
     - `"[#123](https://github.com/o/r/issues/123) fixes the thing "`: tip `123 fixes…`, main `#123 fixes…`.
     - `"[- note](u) rest "`: tip `note rest`, main `- note rest`. The same happens with `[> said]` and `[1. first]`.
     - ``"[`](u) …"``: tip `` ` ``, main `[](u)`.
     - ``"see `[x](a`b) c` "``: main keeps a trailing `` ` ``.
   - The data-URI, 6 KB URL, heading-plus-long-link and many-long-links cases match main.
4. **Quadratic mutants not caught, or caught too late** (120 s cap per run; details in mut/results.txt):
   - The frontend link scan (markdownLinks.ts:43, `if (close < 0) break` changed to retry the next opener) passes every test.
     It takes 3.05 s at 800k `[`.
   - The same change in the backend copy hangs past 120 s.
   - canvas-title with the old link regex run on the whole long line hangs past 120 s.
   - htmlStrip without the dead flag (htmlStrip.ts:27) failed at 62 s in one run and hung past 120 s in another.
   - The naive link restart is caught at 38-40 s. Both guard quadratics are caught: 17 s and 10 s.
5. **Guard behaviour mutants that survive** (markdownGuard.ts):
   - indent threshold 3 instead of 4 (:182)
   - a fence opened at 4+ columns ignored (:177)
   - HTML types 2, 3 and 4 dropped (`<?`, CDATA, `<!X`, :133-136)
   - "HTML block ends on its own start line" ignored (:183-184)
   - the <= 24 fence rule removed
   - the `>` prefix no longer accepted on a closer (:117)

   Killed: indent 5, tab as 1 column, fence after a marker ignored, comment / raw / type 6 dropped, lone \r not split,
   backtick info allowed, rule check off. All 5 htmlStrip behaviour mutants killed. /tts skipping the link scan is now
   killed (d4fe7c7).
6. **A timing assertion is flaky under load.** canvas-title.test.ts:132 (`"[a]"` x 10 MB, `< 1500`) took 1,547 ms in 1 of 10
   runs with 6 busy processes. It passed in 20 of 20 runs under the ambient load.

## Pre-existing (not this branch)
- **setup.test.ts reads the real home folder.**
  - setup.test.ts:635 and :643 fail when `$HOME/Documents/companion-home` exists. I reproduced this with
    HOME=tmp/Documents/companion-home: 2 failed, 63 passed.
  - The plan defaults the home folder to `os.homedir()/Documents/companion-home` (scripts/setup-plan.mjs:91, :181). The
    `homeCreate` question appears only when that folder is missing. routes/setup.ts never passes `homeDir`.
  - **Which test writes it: none that I could find.** I ran every scripts/*.test.mjs, setup.test.ts, inherit,
    household-upgrade and auth-key-mode, each with a fresh HOME: none created Documents. The full suite with the real HOME
    left /root/Documents absent.
  - The folder is probably made by a real setup run, which says "Created <home>" (setup-plan.mjs:188), not by a test.
- **The 3 prompts-system "hard-link/symlink" failures come from the server's files, not from hard links.**
  - The failing tests are prompts-system.test.ts:384, :396 and :461.
  - They fail only when the checkout has `prompts/wakes/`. Booting the server writes that folder through the wake-prompt
    migration, even with the orchestrator disabled (services/orchestrator.ts:230).
  - Measured: 3 failed with the folder present. After removing it: 74 of 74 passed in the same worktree, and in a clean
    hard-linked worktree.
- marked's emphasis overflow (`"*"x6000 x "*"x6000`) falls back on the tip and crashes main. This is pass 1's item.
- The CSP reports an inline handler when a rendered message holds `<img onerror>`, on tip and main alike. Nothing runs.

## Per section (what ran, with numbers)
1a. I seeded 43 threads in the real built app per server and opened each in Chromium. They held every pass-1 crash and
    bypass input plus 30 new shapes (div-blank-markers, span, unclosed comment and pre, quote fence never closed, list
    fence outdent, tilde, fewer-mark closer, mixed CR, FF / VT / NBSP / EM-space / U+2028, indented fence opener, 90 KB
    list-indent skip, hostile payload plus forced throw).
    - Tip: 0 page errors, no blank body, `__xss` null.
    - Main: 20 of 43 threw (RangeError) and blanked the app.
    - Plain-text fallback on the tip: listIndentSkip, quoteFenceNeverClosed, listFenceOutdent, indentedFenceOpener,
      emph / underscore, big_listIndentSkipX, big_quoteFenceX and the hostile X inputs.
    - Rendered normally: spanMarkers, commentNeverClosed, preNeverClosed, tilde, FF / NBSP and others.
1b. Real DOMPurify in Chromium, rendered by main, 039ba28 and the tip:
    - Golden 71 inputs: 0 differences. The tip's golden test also passes against main's renderer (73 of 73).
    - Generated: 8,000 weighted, 5,018 (second seed) and 6,000 (no deliberate 25+ block). They differ from main in 1,097,
      706 and 105 inputs. Every difference is on a 25+ marker line. In all three, the tip never fell back where main rendered.
    - Pass 1's 5,018 corpus was not saved (only 22 sample diffs). I regenerated equivalents; corpora reproduce with
      `node probe/gen.mjs 8000 777`, `5018 4242`, and `NODEEP=1 6000 999`.
1c. The guard alone is linear: 10 MB in at most 291 ms across 21 shapes. Those were many short lines, CR, CRLF, alternating
    CR, many fences, many HTML starts, unclosed raw blocks, escaped lines and long info strings. The full render is not
    linear-safe: see finding 2.
1d. The fallback escapes, then sanitises (markdown.ts:25-37). 12 hostile payloads x 3 forced throws (36 renders) in Chromium
    produced no element except `<br>`, no on* attribute, no `javascript:` and `__xss` null. The live hostile_fallback
    threads matched.
2.  htmlStrip versus 039ba28's two regexes: 0 differences over 41,117,919 strings. That covers exhaustive strings to
    length 7 over two 10-symbol alphabets with case variants, exhaustive sequences of 16 tokens to length 6, and 1,000,000
    random HTML-ish strings.
    - noteExcerpt on 300,000 notes: tip = 039ba28 = main.
    - Timing: 10 MB in at most 355 ms (20 MB tags 355 ms, linear). The old regex took 3.3 s on 100k `<`.
    - Notes page with 100k `<`, `<style` x 100k and `<a` x 100k: tip max long task 444-573 ms, including page load (the
      profile shows 127 ms in the Canvas chunk). Main: 26.0-27.5 s.
    - The excerpt is rendered only as a React text child (CanvasList.tsx:176-178), never as HTML.
3.  deriveCanvasTitle: see finding 3. 10 MB of `[`, `![a](`, `[a](`, `](`, `![`, `[a]` and 1,111,111 complete links: at most
    256 ms in node. Live save-to-canvas on the tip:
    - 200k `[`: 7 ms, with a parallel /api/health at 2 ms. Main: 15.5 s, with the parallel request held 15.2 s.
    - 5 MB data-URI first line: 93 ms, title `!shot Look at this bug`.
    - 10 MB of links: 460 ms, parallel request held 455 ms.
4.  The 8 new or changed test files (142 tests) were run 20 times under the ambient load from other agents (load average 6 to
    17) and 10 times with 6 more busy processes. The flake in finding 6 happened in the loaded set.

    | File | Median (ambient) | Max (ambient) | Median (loaded) | Max (loaded) |
    |---|---|---|---|---|
    | markdown.guard | 7.6 s | 11.6 s | 15.8 s | 23.2 s |
    | backend markdown-links | 6.6 s | 9.8 s | 15.3 s | 20.4 s |
    | markdownLinks | 4.4 s | | 9.0 s | |
    | htmlStrip | 2.0 s | | 4.3 s | |
    | canvas-title | 1.2 s | | 2.7 s | 3.6 s |
    | api-tts | 0.07 s | | | |

    I could not get a truly unloaded machine. Mutants: findings 4 and 5. Home-folder writer: see Pre-existing.
5.  The 039ba28..8f9e50f diff touches only the 13 claimed files. Nothing under theme/ or public/skins, and no CSS.
    - ws.ts, VoiceRecorder.tsx and Composer.tsx are untouched against main too. /tts only gains the link scan: no consent
      and no voice.enabled gate.
    - `npm run check` and `npm run build` pass. Full vitest: 302 files, 4,999 passed, 3 failed (prompts-system; see
      Pre-existing), 2 skipped. That is 5,004 tests, consistent with the builder's 5,002 passed and 2 skipped.
    - The 8 commits: author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`, one subject line,
      no body or trailers.
    - No email in the diff. The only given names in the branch diff against main are Echo and Sam; "Tom & Jerry" is gone.
6.  `git merge-tree` of the tip:
    - origin/bash/voice-server-limits: clean.
    - origin/bash/phone-step2 (5272b34): conflict in packages/backend/src/routes/api.ts, the /tts markdown-strip block,
      which phone-step2 moves to services/speech-text.ts. Keep the linear link scan when resolving it.
    - bash/phone-layout: clean.

## Measured versus inferred
- Measured: everything with a number above.
- Inferred: that no test writes ~/Documents. This rests on my runs here; another environment or HOME setting could differ.
  Also inferred: that the 450 ms notes-page long task is mostly load and parse rather than htmlStrip (based on the profile).

## Not verified
- Browsers other than Chromium.
- Pass 1's exact 5,018 corpus (regenerated instead).
- A truly unloaded machine for the 20x loop.
- Live /tts in the app (covered by the route test with a stubbed provider and by pass 1).

## Cleanup
- Stopped my servers, stubs, burners, test loops and mutation runs, and the namespace holder, by tracked PID only.
- Removed sanctum.yaml, data, logs and prompts/wakes, then the worktrees hd2-t, hd2-p, hd2-m and hd2-x.
- Main checkout unchanged apart from .review. Nothing committed or pushed. Evidence is in .review/hd2/ (2.3 MB).
