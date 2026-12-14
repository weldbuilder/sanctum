# Memory portability: the bundle format (proposal, v0)

Status: **proposal for review** by the identity-and-migration workstream before anything imports. Nothing here is
built yet. Companion-agnostic: no companion, person or source system is named or assumed.

## Why a format first

Sanctum has no way to bring an existing memory in or take one out (docs/NATIVE-AUDIT.md, M1). Its memory today is
spread over three places: the conversation history in the app's database (searched by local recall), Revien (an
outside service that only appends) and the Mind (read-only from Sanctum). A move needs one neutral format that any
source can write and Sanctum can check, import, undo and export.

## The bundle

A folder (or the same folder as a `.tar.gz`):

```
manifest.json
records.jsonl        one JSON object per line
files/               attachments named by records, optional
```

`manifest.json`:

```json
{
  "format": "sanctum-memory", "version": 1,
  "source": { "system": "opaque name of the source", "exportedAt": "ISO-8601 with offset" },
  "counts": { "thread": 0, "message": 0, "memory": 0 },
  "sha256": { "records.jsonl": "hex", "files/<name>": "hex" }
}
```

Records, by `type`. Every record has `type`, an `id` that is stable in the source, and `createdAt`.

| type | fields | lands in |
|---|---|---|
| `thread` | `title`, `updatedAt?` | the app's threads |
| `message` | `thread` (a thread id in the bundle), `role`: `person` \| `companion` \| `system`, `text`, `files?` | the thread's history (shown, searchable, local recall) |
| `memory` | `text`, `kind`: `fact` \| `episode` \| `note` \| `preference` \| `procedure`, `tags?`, `updatedAt?`, `about?` (record ids it refers to) | a native memory store (below) |

Not in a bundle: identity and persona files (the identity loader owns those), credentials and tokens, embeddings
(Sanctum computes its own), and anything about a third party the source did not mark as shareable.

## Import

`npm run memory -- import <bundle> [--tenant <id>]` is a dry run that prints a report; `--apply` imports.

- **Validation:** the manifest's hashes and counts, every record's schema, references that point nowhere, and
  timestamps without an offset. Any error stops the import before a row is written.
- **Provenance:** every imported row carries `import: { batch, system, id }`. A batch is one `--apply`.
- **Duplicates:** a record whose `(system, id)` was imported before is skipped, so a re-run imports only what is
  new. A `message` that matches an existing one in the same thread (role, text and time to the second) is skipped
  and listed.
- **Undo:** `npm run memory -- undo <batch>` removes exactly the rows of that batch. Nothing outside Sanctum's own
  database is written by an import, so an undo is complete. Forwarding memories to an outside service such as
  Revien, which cannot delete, is a separate, explicit step that says it cannot be undone.
- **Isolation:** an import writes one companion's database (`--tenant`), never another's.

## Migration requirements (from the migration audit)

Two requirements bind the importer and the live memory path:

1. **Revien ingestion is off on a shadow or migration installation until it is configured on purpose.** An import
   never writes to Revien. A shadow install sets `revien.enabled: false` until its owner turns it on, and the
   doctor reports where ingestion is on.
2. **Stable source identifiers, idempotent ingestion.** An imported row's identity is its source's
   `(system, id)`, never a time the import was run; importing or retrying the same bundle adds nothing.

The live path does not meet the second yet: `ingestTurn` (`services/revien.ts`) builds each turn's `source_id`
from the clock, so a retried turn is saved twice. The fix keys it on the persisted message id and keeps a
per-companion record of what was sent, so a retry is skipped. Its callers sit in `agent.ts` and in the Codex and
dsh providers, so it lands with the execution workstream's agreement.

## Export

`npm run memory -- export <folder> [--tenant <id>] [--since <date>]` writes the same format from the app's
threads, messages and native memories, so a bundle round-trips. Revien and the Mind keep their own export.

## The native memory store (needs agreement)

`memory` records need a home that Sanctum owns, can undo and can search on any harness: a `memories` table in the
companion's database, embedded with the same local model local recall already uses, and read through one
provider-independent call that every harness and autonomous turns can use. Writing to that store from
autonomous work is the execution workstream's to decide; this format only defines what an imported memory is.

## Questions for review

1. Which record kinds does the source have beyond threads, messages and memories (links, summaries, mood, places)?
2. Rough volume: messages and memories, so the import can batch and report sensibly.
3. Does any memory carry a privacy level that should limit where it is shown or recalled?
4. Should memories that refer to messages (`about`) keep that link visible in the app?
5. Is a native memory store the right target, or should imported memories go to an outside service first?
