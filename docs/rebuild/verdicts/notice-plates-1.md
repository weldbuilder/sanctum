# Verify bash/notice-plates (228feea) — round 1

VERDICT: SHIP (no blocker). Non-blocking findings N1-N6 below are worth a follow-up; N1 and N2 are small, honest fixes.

## BLOCKERS
None. No reading under 4.6 caused by this branch where text can sit: the lowest measured ink-vs-worst-real-pixel
inside the text box of any notice-plated skin or Hedgewitch is 4.98 (Library, decorations off, 390/320).

## Non-blocking findings
- N1 Hedgewitch notice edge is `var(--amber)`, the user-customisable "Companion accent", not the bar's own edge. Repro: Hedgewitch,
  PUT /api/theme {"overrides":{"--amber":"#efe4cc"}}, upload error -> notice border rgb(239,228,204) = the paper (1.0:1, edge gone)
  while the bar keeps rgb(87,71,122). With accent #3a6ea5 the notice edge turns blue, the bar stays lavender.
  Crops: np1/awkward/hedgewitch-custom-accent-paper.png, -accent-blue.png. Fix: `var(--composer-border)` (#6d5b93, fixed).
- N2 Corners do not follow the bar everywhere. Decorated: Cloister/Greenhouse/Celestial notice 4px vs bar 5px; Ember 8/8; Library 5/5.
  Hedgewitch bar is a pill (999px) vs notice 7.5px (16px root) / 8.5px (17px phone root). Extra readable and decorations off: every bar
  becomes a pill (999px), every notice keeps 4/5/8px. The test pins the radius for the decorated case only.
- N3 Pairs more optimistic than the pixels at phone width. Library decorations off: pair 5.64, measured 4.98 in the text box
  (4.05 in the left padding). Hedgewitch: pair 6.11, measured 5.39-5.43 in the text box (4.36-4.39 in the left padding). Cause: the
  closed phone drawer's box-shadow (`.drawer-panel` 8px 0 32px rgba(0,0,0,.45)) darkens the left ~40px of the viewport, bar included
  (pre-existing, P4). Still above the gate where glyphs sit. Pairs also ignore that shadow for every other skin (their readings stay
  >= 6.3).
- N4 No 3:1 edge pair for the five NOTICE_PLATE skins (only Hedgewitch has edge pairs). The Library tan edge measures 3.23 against
  its wood and 3.36 against its parchment (Extra readable): just over 3:1, held by no test.
- N5 Hedgewitch's notice pairs are hard-coded hex copies of theme-hedgewitch.css tokens. Each of these leaves every test green:
  `--status-error-text: #c4786a` (about 2.9:1 on the paper), `--amber: #c9bfdc`, `--composer-bg` lower stop `#b9a98c`.
  This is the existing pattern for the other Hedgewitch pairs too.
- N6 The builder's measurement claims: the Extra readable figures match the pixels exactly. Decorated figures are close.
  Builder's "lowest real pixel 5.34 (Hedgewitch, wrapped)" agrees with my text-box 5.39. His edge-of-box pixels are lower (4.36).

## Pre-existing (identical on main, not caused by the branch)
- P1 Crimson Velvet notice (main's translucent pink box): ink vs worst pixel 2.55 (1440 normal), 1.00 (390/320; the room's highlights
  show through); edge 1.34-1.51. Tip pixels are identical to main inside the strip.
- P2 Long unbroken text overflows the strip. Repro: a real server rejection whose message carries a 200-character MIME type, 320px:
  scrollWidth 1062 vs clientWidth 301. The text runs off the plate (no overflow-wrap in Composer.tsx `.upload-error`), in every skin.
  np1/awkward/long-*.png. (Ember and Hedgewitch got "Upload failed" because the upload limit of 10 a minute was hit; same CSS.)
- P3 At phone width the composer notices sit over the bottom of the last message or system note. Velvet mixes the two texts; the
  plated skins now hide the text under them. np1/crops/sheet-390-wrap-tip.png, np1/awkward/both-*-390.png.
- P4 The closed phone drawer's shadow darkens the left edge of the page (see N3).
- P5 prompts-system.test.ts (3 failures) is an artifact, not a real failure. Any app run in a checkout writes prompts/wakes/ (the
  wake-prompt migration runs even with the orchestrator off). The test reads every entry of prompts/ as a file and gets EISDIR.
  Clean checkouts pass: tip 74/74 in that file, main full suite 294/294 files. The builder's failures on both branches came from this.
- P6 scripts/browser-mcp-filter.test.mjs failed once in a loaded full run on the clean tip, then passed 3 out of 3 times on both tip
  and main (a timing flake).
- P7 outlook-author starts a model run 1 min after boot and retries every 15 min with backoff. Non-tenant mode has no config switch
  for it, so "background model calls off" is impossible by config. Every call reached the 503 stub.

## Contrast table: ink vs worst real background pixel, min over single and wrapped (4-10 lines)
Columns per width: c = text box (inside padding), i = whole interior (1px inside the edge, corners excluded), then main's text box.
See np1/contrast-table.txt (and contrast-all3.txt per capture, contrast-analysis.json).

```
hedgewitch      normal   1440 c6.10 i5.83 |1.00   390 c5.43 i4.39 |1.00   320 c5.39 i4.36 |1.00
hedgewitch      extra    1440 c7.03 i7.03 |1.84   390 c7.03 i7.03 |1.01   320 c7.03 i7.03 |1.01
hedgewitch      decoroff 1440 c6.10 i5.83 |1.00   390 c5.43 i4.39 |1.00   320 c5.39 i4.36 |1.00
smoked-copper   normal   1440 c9.13 |1.01   390 c9.38 |1.00   320 c9.34 |1.00     extra/decoroff 10.47 everywhere
midnight-ink    normal   1440 c9.45 |1.00   390 c9.66 |1.00   320 c9.55 |1.00     extra/decoroff 9.35
botanical-linen normal   1440 c6.38 i6.35   390 c6.36   320 c6.36 (main 1.00)    extra/decoroff 8.94
indigo-silk     normal   1440 c6.47   390 c6.58 i6.48   320 c6.53 i6.48 (main 1.00) extra/decoroff 9.72
mounted-paper   normal   1440 c9.23   390 c9.31   320 c9.20 (main 1.00)          extra 5.64
mounted-paper   decoroff 1440 c5.58 i5.40   390 c4.98 i4.05   320 c4.98 i4.05    (extra+off 5.64)
black-damask    normal   1440 2.55   390 1.00   320 1.00  == main (pre-existing)  extra 1440 9.89, phone 1.00
```
Edge vs neighbours (medians, tip, decorated). Ember copper 6.7 in / 6.6-6.8 out. Cloister silver 11.3 in / 7.5-11.5 out.
Greenhouse silver 8.8 in / 5.2-9.1 out. Celestial gold 6.6 in / 3.66 (1440) - 7.1 out. Library tan 3.23 in / 3.2-3.8 out;
Extra readable 3.36 in. Hedgewitch lavender 5.23 in (Extra readable 5.36) / 1.5-2.7 out against the room, where the paper itself
separates the strip. Velvet 1.34-1.51 (unchanged). Outside readings of 1.0-1.2 at 390 Extra readable come from the strip touching the
last bubble (P3).

## Per section, what I ran
0. Netns: `unshare -Urn` holder with lo up. Everything ran through nsenter (np1/bin/inns.sh). The server launcher np1/bin/serve.sh
   refuses outside the netns, with a default route, or with any non-lo interface (np1/bin/guard.sh; it refused on the host).
   Netcheck at start and end: ENETUNREACH (np1/netcheck-end.txt). Model URL: a 503 stub took 93 requests in all (77 POST
   /v1/messages from outlook-author runs on the three servers, 16 CA-cert GETs). No real model or speech call was possible.
1. Contrast, measured: one tip server with main's bundle served from disk by Playwright (build id rewritten). Same API data, fixed
   clock. 7 skins x 1440/390/320 x normal/Extra/decor-off/Extra+off x single/wrapped x tip/main = 336 captures. Each notice came
   through Composer's real file input; the 400 {error} was answered by Playwright because of the server's upload limit (the real
   server gives the same message: verified with curl). Background shot: text made transparent inline (confirmed by computed style).
2. Nothing else moved, measured. No notice: computed style (sorted) of every element and pseudo-element compared tip vs main on
   all 9 routes x 7 skins x 1440/390 (normal) plus /chat, /home, /files in Extra and decor-off: 210 page pairs. All identical except
   the animated orb on /command (animation phase). Pixel diffs (np1/pixel-diff-no-notice.txt) are render noise: a second tip shot
   differs from the first by the same amount and often equals main exactly (np1/pixel-diff-noise.txt). The builder's Files diffs:
   Library 1440 Files tip-vs-tip 341650 px, tip2-vs-main 0, so they are load nondeterminism. With a notice showing: Velvet 0 px
   inside the strip in all 24 captures. Outside the strip, at most 181 px of scattered caret and render noise (pixel-diff-with-notice.txt).
3. Celestial, static: indigo-silk's MaterialDef untouched. Generated CSS minus the new notice lines equals main byte for byte (only
   a blank line added). Every skin's grep of generated rules: same hash. public/skins tree identical. No asset-manifest change.
   The only indigo-silk change is NOTICE_PLATE membership and its two `.upload-error` rules.
4. Skin rules: the source adds no bare hex in CSS (tokens: --composer-bg, --surface-chrome, --skin-trim, --status-error-*,
   --amber); hex only in the Hedgewitch test-model pairs (N5). No ivory or light surface in a dark skin (Library is light, wood when
   decorated, parchment flat; Hedgewitch paper). Edges at 3x (np1/crops/*_1440_edge_3x.png): Ember copper, Cloister and Greenhouse
   silver, Celestial gold are 1px lines in the same metal as each bar's own rim, which is brighter and thicker. They read as part of
   the bar, not as a glow. Radius: N2.
   Visual judgement: Ember: good, black leather and copper, 8px like the bar. Cloister: good, navy twill and silver hairline.
   Greenhouse: good. Celestial: good, a quiet gold hairline. Library: good, wood with a tan edge. Hedgewitch: good, the bar's paper,
   but a squared box under a pill bar (N2). Velvet: unchanged pink box (P1).
5. Awkward cases, measured. Real Appearance picker, no reload (1 page load in the run): 8 switches through all 7 skins. The notice
   style equals fresh-load values in each case, and Extra readable toggled live on Celestial also matches (np1/picker.log,
   picker-extra.log). Custom colours: the skin materials' guard holds back the unreadable set; no custom key reaches the notice's
   tokens. Hedgewitch: N1, user-set. Both notices at once (update-paused role=status + upload error) work in all skins
   (np1/awkward/both-*.png; /api/house/update answered "installing" by Playwright, the paused notice from Composer's own send path).
   200-character unbroken text: P2. Forced colours: text gets a backplate and stays readable (report only); print, RTL and text
   size are not supported by the app.
6. Other uses: grep finds `.upload-error` only in Composer.tsx (two notices) and the voice branch's VoiceEndedNotice. Look-alikes
   not covered: ConnectionStatus `.connection-banner.error` (same pink), sw-error, login-error, upd-error, fl-gen-error.
7. Merge: `git merge-tree` is clean with voice-server-limits and with phone-layout (phone-layout touches no theme, Composer or
   Hedgewitch file). Merged scratch with voice-server-limits: built with VOICE_IDLE_MS patched to 5 s on the server. A fake mic
   recorded; a Playwright socket relay dropped the client's audio frames. After 5.4 s the server sent reason "idle", and "The
   recording stopped because no sound was arriving..." showed on the plate in 4 skins (np1/awkward/voice-ended-*.png).
8. Tests: 26 planted breaks, 24 red. The 2 survivors only loosen a threshold that every pair passes anyway. 4 token-drift mutants:
   3 survive (N5). Frontend vitest 43 files / 502 tests green; tsc clean. `npm run check` green on tip and main. `npm run build` green
   on tip, main and the merge. Full vitest: main 294/294 files; tip 295 files, all green apart from P5/P6. `npm run gen:skins` on the
   tip reproduces skins.generated.css byte for byte (sha 554acd6f...).
9. Hygiene: 10 commits; author and committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>`; one subject line each,
   no body or trailer. Each carries an SSH signature (not verified here: no allowedSignersFile). The diff has no personal names or
   emails. Screenshot text is Echo and Sam only, plus the app's own identity-path notice.

## Measured vs inferred
Measured: all contrast numbers, computed styles, picker, both notices, long text, voice-ended, merge build, tests, mutants.
Inferred: that the residual pixel diffs are noise, backed by the tip-vs-tip reshoots and the computed-style identity.

## Not verified
Large root font and RTL (unsupported). Print. Picker switching at 390. The long-text test on Ember and Hedgewitch (rate limited).
SSH signature validity. Mutants of the Library tan edge against a 3:1 pair (none exists, N4).

## Crops worth showing
np1/crops/sheet-390-wrap-tip.png; np1/crops/<skin>_1440_edge_3x.png; np1/crops/<skin>_390_wrap_t.png vs _c.png;
np1/awkward/voice-ended-indigo-silk-390.png; np1/awkward/hedgewitch-custom-accent-paper.png; np1/awkward/long-mounted-paper-320.png.

## Cleanup
Servers 3911/3912/3913 and the stub stopped. The netns holder is killed. Worktrees np1-t, np1-c, np1-x, np1-m removed (their data,
.env, sanctum.yaml and prompts/wakes went with them). Session-cookie files and setup screenshots (test password) deleted. Scratch
captures deleted. Nothing committed or pushed; /home/user/sanctum is clean apart from untracked .review.
