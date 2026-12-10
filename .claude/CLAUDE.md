# Sanctum

## Skins

Before changing anything a skin draws (`packages/frontend/src/theme`, `public/skins`, `theme-hedgewitch.css`, or a component's
surface colours), load the `skin-design` skill (`.claude/skills/_skin-design/`). It is the only source of skin rules. `.claude/skills/_fenced/` (`cinematic-ui`, `taste-skill`) is fenced: generic design skills, never loaded for any skin, theme, room, frame or layout work. The rules that always hold:

- Every texture, fitting and ornament is cut from that skin's painted mock-up; no drawn SVG look.
- No ivory or light input surface in a skin whose palette has no ivory (only the Library and Hedgewitch are light, on their own paper; no ivory layer).
- Every ink keeps its contrast on the worst texture pixel (`texturedPairs`); fix the texture or the ink, never the test.
- Home, the menu and "You" are distinct surfaces in every skin; a selected item takes the skin's own colour. Celestial is
  the owner's exception: its Home cards and Command panels share the navy, told apart from the menu by their gold frame.
- No outer app-shell frame on desktop or phone (unless `data-outer-frame=on`); header and page plates keep their frames on every page of every skin (see `skin-design`). Shared changes must not move an approved skin. Screenshot every skin a change reaches.
- No personal names in the repository, commit messages or PR text; demo content uses Echo and Sam.

## Code

A clean, small codebase that is easy to work on later comes first. Two skills from the owner's account hold the rules; load them when the session has them, and follow this summary when it does not.

- `ponytail` for every coding and review task. Stop at the first rung that holds: does it need to exist, is it already in this codebase, does the standard library or the platform do it, does an installed dependency do it, is it one line; only then the minimum code that works. No options, abstractions or "for later" code nobody asked for. Deletion beats addition. Never at the cost of correctness, security or a test that earns its keep.
- `unlazy` for long or multi-part work. Write the acceptance gates (`GATES.md`, one observable outcome each, with the command that decides it) before the work, run every gate again before reporting, and never report done while one is unmet. `GATES.md` is working paper: it is not committed.
- Before a branch is called finished it gets a `ponytail` review as well as its correctness check. Rounds of fix-then-verify leave layers (guards a later fix made redundant, tests that repeat each other, tests that match source text, fields nothing reads); cut them before the branch is offered for merge.
