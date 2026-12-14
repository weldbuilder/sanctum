# Native operation audit: what stands in the way (14 Dec 2026)

What in the native application stands in the way of a companion that runs natively, keeps its identity and memory
portable, works on its own, and survives upgrades, with several companions on one install. Companion-agnostic: it
names files, not people. Severity: **B** blocker, **F** friction.

Workstreams (one owner each; no competing implementations):
- **Identity and migration** (`identity-migration`): identity composition, ratification on import, memory continuity.
- **Execution** (`dsh-upgrade`, `workshop`): the harness upgrade, the persistent host, concurrent execution (A1, A2,
  A4), autonomous memory (M3), workers and the Workshop backend (A5), execution safeguards (A6).
- **Application** (`native-infrastructure`): upgrade persistence (U*), memory import and export (M1), the skill
  library (S*), phone support for several companions (C2), the Workshop and Skills rooms, settings.

## Identity portability
| # | Finding | Evidence | Sev |
|---|---|---|---|
| I1 | One seam for every harness: `identityForRun` → `renderIdentity`. Claude, Codex, dsh, openai-compat, public Discord and the summarizer all read identity through it. | services/identity/guard.ts:111,138; source.ts:125 | good |
| I2 | Order is fixed: `companion.profile.yaml`, `profile.md`, `companion.md`, then the rest by code-unit path (uppercase first). Not configurable; a manifest file inside `identity/` would be rendered as a section. | identity/render.ts:13; source.ts:97-158; plugin-ratify.ts:47,106 | F |
| I3 | `identity/` is read flat: subfolders are skipped silently (not even listed as skipped). Dotfiles and links too. | source.ts:24-26,67; plugin-ratify.ts:89 | B for nested trees |
| I4 | Ratification: once a ratified snapshot exists, runs serve the snapshot, not the live files. Copying a migrated identity into a ratified home leaves the OLD identity live ("change waiting") until ratified. The ledger lives in `data/identity`, not the home, so it does not travel. | guard.ts:127-140; ledger.ts:111-115; config.ts:957 | B unless the migration ratifies |
| I5 | `CLAUDE.md` fallback reaches Claude only; Codex/dsh get no identity; public Discord refuses it. `AGENTS.md` reaches Codex/dsh only, never Claude (settingSources: []). Identity must live in `identity/`, not either file. | identity/load.ts:8-52; agent.ts:831; codex.ts:22; dsh.ts:24 | B if identity is a CLAUDE.md |
| I6 | No size cap: the whole identity goes into every system prompt (only folder limits: 2000 files, 25 MiB). | plugin-ratify.ts:16-17 | F |
| I7 | Frames around identity differ per harness (Claude frame file; Codex/dsh base prompts from `prompts/`). Only `{{companion_name}}`, `{{user_name}}` are filled. | agent.ts:806-815; frame-file.ts:17-21; render.ts:68-73 | F |

## Memory integration
| # | Finding | Evidence | Sev |
|---|---|---|---|
| M1 | No import path for an existing memory store. Revien (external daemon) ingests one turn at a time; local recall searches only the `messages` table; the Mind is read-only from Sanctum. Only backfill re-embeds existing messages. | revien.ts:51-88; local-recall.ts; mind-client.ts:386-416; routes/api.ts:1640 | B |
| M2 | Memory behaviour differs by harness: Claude recalls/ingests only with rolling context on; Codex/dsh always do. | agent.ts:944-948,1509-1517; codex.ts:284-294 | F |
| M3 | Autonomous turns neither recall nor ingest. Background work leaves no memory. | agent.ts:946,1513; codex.ts:280 | B for autonomy that learns |
| M4 | Revien is not tenant-scoped: each companion needs its own daemon. | docs/MULTI-TENANT.md:370-385 | F |

## Autonomous execution and Workshop
| # | Finding | Evidence | Sev |
|---|---|---|---|
| A1 | One turn at a time per companion (QueryQueue): depth 5, a waiting entry gives up after 90 s. A long background task blocks chat and times out the owner's messages. | agent.ts:139-151 | B |
| A2 | Scheduled wakes are dropped when busy, not queued (timers retry next tick). | orchestrator.ts:950,1040-1042,1183-1190 | F |
| A3 | `maxTurns: 30` per turn; router first-output timeout 180 s. | agent.ts:828; providers/router.ts:82 | F |
| A4 | Approvals hold the request open up to 15 min; with one turn at a time that blocks all chat. | routes/api.ts:408-454 | B for Workshop approvals |
| A5 | No worker/background-agent framework; Workshop is only a `room` value in the UI. Emergency stop exists only in the external contract. | frontend HomeView.tsx:24; docs/BACKGROUND-AGENTS.md | B (to build) |
| A6 | Tool guards are Claude-only: hooks never run on Codex; on dsh they run after the tool acted. No per-tool approval on Codex. | codex.ts:11-14; dsh.ts:12-17; hooks.ts:852-873 | B for Workshop on Codex |

## Skills
| # | Finding | Evidence | Sev |
|---|---|---|---|
| S1 | No tiers (personal/shared/core), versioning or promotion; discovery is a directory scan. Designed in docs, not built. | hooks.ts:1219-1255; docs/PLUGINS.md:853-864 | B (to build) |
| S2 | Claude gets skills as text only: hooks, allowed-tools, model and inline shell are stripped. | home-plugin.ts:110-156 | F |
| S3 | Two skill trees: `.claude/skills` (Claude) and `.agents/skills` (Codex), copied by hand. | UPGRADE.md:86; CONFIGURATION.md:635 | F |
| S4 | The companion can write any skill with no gate (home paths). | consent/tools.ts:29 | F for core/shared tiers |

## Upgrade persistence
| # | Finding | Evidence | Sev |
|---|---|---|---|
| U1 | Shipped `agent.cwd: "."` makes the app folder the home; the companion's first write makes the checkout dirty and every git update is refused. Put the home outside the app (`npm run setup` already defaults to ~/Documents/companion-home). | sanctum.example.yaml:69; scripts/updater-core.mjs:559-561 | B if the home is in the app |
| U2 | `companion-home/` is tracked starter content and rebuilt by build-prompts: template only, never the live home. | scripts/build-prompts.mjs:11,59 | B if used live |
| U3 | `tenants/` and `plugins.dir` inside the app are neither tracked nor ignored: they block git updates. Keep them outside. | MULTI-TENANT.md:252 | F |
| U4 | New starter skills/frames do not reach an existing home (copied once at setup). | setup-apply.mjs:192 | F |
| U5 | Fine: `data/` (DB, uploads, identity ledger) ignored and protected; migrations additive/idempotent; new config keys merged from defaults. Toggling a plugin rewrites `sanctum.yaml` and drops its comments. | db.ts:71-335; config.ts:458; plugin-config.ts:45-57 | fine / F |

## Several companions
| # | Finding | Evidence | Sev |
|---|---|---|---|
| C1 | Several companions = tenants (own DB, config, home, ledger, channels, served at /c/<id>/). Module state is tenant-safe. | MULTI-TENANT.md; agent.ts:271 | good |
| C2 | The phone app does not work in tenant mode, and hardcodes `/api`. | services/phone-mount.ts:7,17-18; phone/src/App.tsx:386 | B for phone |
| C3 | No converter from a single install to a tenant; one timezone and one restart for all companions; the name "Echo" is treated as unnamed in the companion list. | companions.ts:12; MULTI-TENANT.md:193 | F |
| C4 | No export/import for threads, messages, memories or identity anywhere. History import means writing the tenant's SQLite. | (none found) | B (to build) |
