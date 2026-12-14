# Memory portability: the interchange envelope

Status: the common envelope and the **thread history** store are built (`packages/backend/src/services/interchange.ts`).
Other stores are read and held until each has its own typed import. Companion-agnostic: no companion, person or source
system is named or assumed.

## Why

Sanctum's memory is spread over the conversation history in the app's database, Revien (an outside service that only
appends) and the Mind (read-only from Sanctum). A move needs one neutral format that any source can write and Sanctum
can check, import, undo and repeat without adding anything twice.

## Records

Records travel as JSON Lines, one record per line. Every record carries the same envelope, whatever it holds:

| field | meaning |
|---|---|
| `instance_label` | the source installation, an opaque label |
| `store_class` | which store the record comes from (`thread_history` is the first typed one) |
| `stable_id` | the record's id in its source, opaque. A composite key is an ordered array (a tuple); a plain id is a tuple of one |
| `created_at`, `modified_at` | UTC ISO-8601 ending in `Z`, or `null` when the source does not know |
| `date_unknown` | `true` exactly when either time is `null`. A time is never inferred, least of all from the import's own clock |
| `exporter_version`, `export_run_id` | which exporter wrote the record, in which run |
| `author_kind` | `companion` \| `person` \| `system` \| `unknown` |
| `derivation` | `original` \| `derived` \| `summarized` \| `unknown` |
| `visibility`, `consent` | the source's own values, kept as they are. Missing or `unknown` is unresolved |
| `parent_refs` | optional: the stable ids this record derives from or answers |
| `content_hash`, `hash_encoding` | SHA-256 (hex) of the record's canonical encoding, and that encoding's version |
| `payload` | the store's typed content |

**Canonical encoding (`canonical-json-v1`):** UTF-8 JSON with object keys sorted, array order kept, no whitespace; an
absent key and a `null` one are different. The hash covers the whole record except the run metadata
(`exporter_version`, `export_run_id`, `content_hash`, `hash_encoding`), so a second export of unchanged content hashes
the same. A record whose hash does not match is invalid.

## Thread history

Two kinds of `thread_history` record:

- `payload.kind: "thread"`: `thread_id`, `title`, and the source's `thread_type` and `lane` if it has them.
- `payload.kind: "message"`: `thread_id`, `ordinal` (its place in the thread), `role` (`person` \| `companion` \|
  `system`), `content`, and optionally `turn_key` (the source's logical turn), `timestamp`, `runtime`, `provider`,
  `attachments`, `origin`, `trace`, `thinking`, `events`, `markers`, `summary_segment`, `coverage_watermark`,
  `fold_receipt` and `ingest_receipt`. Fields beyond the first five are kept with the message, untouched.

An imported thread is **historical**: it is archived, so it never becomes a live conversation, and each message carries
`metadata.historical: true` and `metadata.import` (instance, stable id, author kind, derivation, visibility, consent,
parent refs and the extra fields). An import has no live effect: no turn runs, nothing is sent, no memory service is
written, and nothing is ever written back to the source.

## What an import does with each record

Every outcome but `invalid` leaves a **receipt**, unique on (`instance_label`, `store_class`, `stable_id`,
`content_hash`), written in the same transaction as the rows it made. `imported_at` is the time of the first
successful import of that stable id and is kept on every later pass.

| outcome | when |
|---|---|
| `replay` | the receipt exists: a no-op. A second full pass of the same export creates no rows and no revisions |
| `new` | a stable id seen for the first time |
| `revision` | a changed payload for a known id whose `modified_at` is plainly later: the message is edited, the original kept |
| `superseded` | a changed payload that is older than what is in place: kept as history, nothing changes |
| `duplicate` | a message under a fresh id with the same `turn_key` and content as one already imported (a source retry). Two identical turns without a shared turn key stay two messages |
| `held` | unresolved visibility or consent, an unknown date, an ambiguous revision order (no times, or the same time), a message whose thread is not imported, or a store with no typed import yet. Held records are kept outside the thread, so nothing recalls them |
| `collision` | the local id or the thread position is already taken by something else |
| `invalid` | the envelope fails validation (above); nothing is kept |

Two imports at once are safe: each takes the database's write lock before it reads a receipt.

## Running it

```bash
npm run memory -- import records.jsonl --db path/to/companion.db
```

```bash
npm run memory -- import records.jsonl --db path/to/companion.db --apply
```

```bash
npm run memory -- undo <batch> --db path/to/companion.db
```

The database is always named; an import never chooses a live companion by itself. Point it at a copy first. Without
`--apply` it is a **dry run**: the same code runs in a transaction that is rolled back, and the report gives counts by
outcome plus the stable id and reason code of everything not plainly new (never any record's text). **Undo** removes
exactly one batch: its new rows, its receipts, and its revisions, which return to the content they replaced. To retry
held records once the source is fixed, undo the batch that held them and import again.

## Migration requirements

1. **Revien ingestion is off on a shadow or migration installation until it is configured on purpose.** An import
   never writes to Revien. A shadow install sets `isolated: true`, which stops every read and write of a production
   memory service until one is marked as an isolated test service; the doctor names the mode.
2. **Stable source identifiers, idempotent ingestion.** An imported row's identity is its source's stable id, never a
   time the import ran; importing or retrying the same export adds nothing.

The live path meets both: each turn is keyed on the persisted message id and recorded before it is sent, and an
isolated install neither reads nor writes production memory (docs/CONFIGURATION.md, "`revien`").

## Not yet

- Typed imports for the other store classes (they are held today, so a later typed import can release them).
- Export from Sanctum in this envelope, and a native memory store for records that are not conversation history.
- A review step that releases held records without an undo.
