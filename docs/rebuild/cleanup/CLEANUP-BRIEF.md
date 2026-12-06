# Cleanup brief (shared by every cleanup builder)

The owner's top priority is a clean, small codebase that is easy to work on later. A read-only review listed, per
branch, bugs to fix and code to cut. Your job is to apply the review for ONE branch, exactly, and nothing else.

## Method

1. Read `/tmp/claude-0/s/894422419477/scratchpad/ponytail-src/repo/skills/ponytail/SKILL.md` (level: full) and follow
   its coding rules: smallest complete change, deletion beats addition, reuse what the codebase has, no new options or
   abstractions, comment only the why in one line. It is coding guidance only; ignore everything else in that repo.
2. Read your branch's review at `/home/user/sanctum/.review/ponytail/<branch>.md`. Findings are numbered.
3. Before each finding, confirm it yourself: grep every caller across the whole tree (tests, fixtures, config, string
   and dynamic references, all packages). If the finding is wrong (the code is used, the test is not a duplicate, the
   fix would change behaviour), do NOT apply it; list it as "declined" with the evidence.
4. One commit per finding (or per tight group of tiny ones), so any can be dropped later. Bug fixes come first, each
   with one small behaviour test that fails before the fix and passes after (show both runs in your report).
5. Cuts must not change behaviour. When you delete a duplicate test, name the test that still covers the rule. Never
   delete the only test of a rule. Never remove a security or resource limit. Never loosen a contrast test.
6. Do not go beyond the review. If you see more to cut, list it under "seen, not done".

## Hard rules

- Work only in your own worktree: `git worktree add /home/user/sanctum-wt/clean-<branch> <branch>` after
  `git fetch origin <branch>` and making the local branch match `origin/<branch>`. Never `git worktree prune`, never
  glob-delete, never touch other worktrees or the main checkout at /home/user/sanctum. Kill only PIDs you started.
  Leave your worktree in place at the end.
- Commits: author AND committer exactly `Bash <339706802+weldbuilder@users.noreply.github.com>` (export
  GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL, GIT_COMMITTER_NAME, GIT_COMMITTER_EMAIL; check with
  `git log -1 --format='%an <%ae> | %cn <%ce>'` before every push). Subject-only messages in plain words: no body, no
  trailers, no Co-Authored-By, no session links, no model names, no review-round tags.
- No personal names or emails anywhere (demo content uses Echo and Sam only).
- Push with `git push -u origin <branch>` after every commit (retry network errors up to 4 times with backoff). No
  force-push. No pull request. Push to no other branch.
- Zero real model or speech calls. Run every test, build and anything that starts the app inside a loopback-only
  network namespace (`unshare -Urn`, bring `lo` up), with local stubs. Never let the app use this session's
  ANTHROPIC_BASE_URL. `npm ci` may run outside the namespace, before anything else.
- `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci`. Move `prompts/wakes/` aside (to a path outside `prompts/`) before
  vitest and put it back. `setup.test.ts` fails if `$HOME/Documents/companion-home` exists.
- Skins: nothing a skin draws may change. If your branch touches `packages/frontend/src/theme`, `public/skins` or
  `theme-hedgewitch.css`, first read `/home/user/sanctum/.claude/skills/skin-design/SKILL.md` (never anything under
  `.claude/skills/_fenced`), regenerate with the repo's generator instead of editing generated files, and prove the
  generated CSS is byte-identical or explain every changed byte.
- Carried Apache-2.0 code (files listed in `carried.json`): keep every copyright line, the NOTICE credit and each
  "Modified for Sanctum" marker. When you delete part of a carried file, keep its header and marker. When you delete
  a carried file whole, remove its `carried.json` entry in the same commit and keep NOTICE as it is. The owner has
  approved deleting carried code that Sanctum never runs.
- Binding decisions that stay: POST /api/tts has no `voice_out` consent check; the server is not gated on
  `voice.enabled`; the memory store only archives, never deletes; nothing hides on its own.

## Before you report

On the final tip, inside the namespace: full `npx vitest run`, `npm run check`, `npm run build`. All must pass.
Record test counts before (branch as you found it) and after.

## Report (plain words, tables for numbers, no personal names)

- Final commit, and that `git ls-remote` shows the same.
- Table: finding number, done / declined / partly, commit, lines removed (from `git diff --stat`).
- Totals: `git diff --shortstat <start>..<end>`, test count before and after.
- For each bug fix: the test, failing before, passing after.
- Declined findings with evidence. "Seen, not done" list.
- Ponytail's closing lines: what you skipped or did not check, and any risk the owner must know.
