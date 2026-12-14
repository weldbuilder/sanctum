# The skill library

*Status: built behind `skills.library` (default `false`). No settings page yet; the routes and `res skills` are the
interface. Operational learning and Workshop integration belong to the execution workstream.*

## Tiers

| Tier | Who writes | Who sees | Where |
|---|---|---|---|
| core | the person (new, or promoted from a shared version) | every companion | `data/skill-library/core/<name>/v<n>/` |
| shared | a companion proposes, the person approves each version | each companion that adopted it | `data/skill-library/shared/<name>/v<n>/` |
| personal | that companion | that companion | its home's `.claude/skills/<name>/` |

The library sits beside the install's database (the house's, in a household), outside every home, so no companion
can rewrite it. If a configuration ever lets the companion write that folder without a gate, the library stays off,
the same rule a Claude run's skill copy follows.

A name held by a higher tier shadows the same name lower down: discovery lists the lower one with `shadowedBy`, and
it is not delivered. A shared proposal cannot take a core name. Folders starting with `_` are the repository's own
and never reach a companion.

## Versions, authorship, rollback

`data/skill-library/ledger.jsonl` holds one line per event: `publish`, `rollback`, `retire`, `propose`, `reject`,
`adopt`, `drop`, each with the time, who did it (`person` or the companion's id) and, for an approved proposal, the
companion that wrote it. The live version of each skill, the waiting proposals and the adoptions are read back
from the ledger; nothing else is state.

**Promotion.** The person can make a shared version core without rewriting it. The core version is a copy of that
shared version, keeps its author, and its ledger line names the shared version and the proposal it came from
(`promotedFrom`). The shared skill's own history stays; the new core skill shadows it.

Every version is its own folder and is never deleted. A rollback names an earlier version as live, and can itself
be rolled forward. Retiring takes a skill out of use and keeps its versions.

## What a skill can grant: nothing

A skill enters the library through the same reader as a Claude run's skill copy (`home-plugin.ts`): regular files
only, no links followed, size caps, and every Markdown file rewritten so its frontmatter keeps only the keys that
describe the skill. `hooks`, `allowed-tools`, `model` and inline shell do not survive. Adopting a skill gives a
companion text to read; it grants no permission, credential or memory access. Learning recorded as a skill is
operational only: no personal, behavioural, relational or identity corrections.

## Interfaces

**Discovery** is one call, `skillsFor(root, companion, personalDir)` in `services/skill-library.ts`: every skill a
companion can see, in tier order, each with its tier, description, and for library skills its version and author.
It backs `GET /api/skills` (while the flag is on), `GET /api/internal/skill-library` and `res skills`.

**The person** (session only; the internal token can never reach these):

| Route | Does |
|---|---|
| `GET /api/skill-library` | live skills with versions, authors and adopters; proposals waiting; the ledger |
| `POST /api/skill-library/core` `{from, name?}` | publish the companion's own skill `from` as core (a new version if the name exists) |
| `POST /api/skill-library/promote` `{name, version?}` | make a shared version (default: the live one) core as it is |
| `POST /api/skill-library/proposals/:id/approve` / `reject` | decide a proposal |
| `POST /api/skill-library/rollback` `{tier, name, version}` | make an earlier version live |
| `POST /api/skill-library/retire` `{tier, name}` | take a skill out of use |
| `POST /api/skill-library/adopt` / `drop` `{name}` | adopt for this companion |

**The companion** (internal token; writes also need app-write): `res skills`, `res skills propose <name> [why]`,
`res skills adopt <name>`, `res skills drop <name>`.

## Delivery to each harness

- **Claude**: each run's skill copy (`data/home-plugin/.claude/skills/`) holds the delivered core and shared skills
  followed by the companion's own, with shadowed names left out.
- **Codex, dsh and others**: that same folder is a ready, neutralised view of everything one companion sees. Pointing
  a harness at it is the provider's change, not the library's. For dsh, the proposed wiring is the decided
  `@deepseek-ai/dsh-skill-filesystem` row with `includeDefaultRoots: false` and `customSkillDirs` naming that
  folder, so its own shadowing never comes into play. The execution workstream owns that change.

## Not built yet

A Settings page for the library; a companion tool that writes a proposal from a fold or wake; any automatic
proposal. Each lands behind the same flag.
