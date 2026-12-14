# External runtime contract (v1)

Status: **agreed, v1.** This file is the single contract between Sanctum and an independently running
companion runtime. Sanctum's `external` provider is a client of it; the runtime implements it. A change
that is not purely additive bumps the major version (see "Versions and discovery").

Sanctum stays a complete app on its own. The `external` provider is optional, off by default, behind a
preview flag, and companion-agnostic: nothing in it knows who the companion is. Mocks and fixtures follow
this file; they never define runtime behaviour of their own.

## Who owns what

| Sanctum (this repository) | The runtime (built separately) |
|---|---|
| The rooms, the phone, channels (Discord, Telegram, voice) | Authoritative conversation history and thread ids |
| A display cache of threads and messages | The companion's persona, identity, memory and context |
| The `external` provider: a client of this API | Model calls, compaction, tool execution, permissions |
| Capability panels (later): views and controls | Scheduling, workers, skills, learning, approvals |
| Keeping unsent messages when the runtime is away | Enforcing autonomy, quiet hours and limits |

On `external`, a turn branches away from Sanctum before its normal turn path: no persona or identity
block, no context or rolling-history assembly, no memory recall or ingestion, no summarizer, digest,
handoff or outlook run, no plugins and no app hooks. The runtime gets the person's words, their files
and an envelope, nothing assembled. Sanctum keeps what it shows in its own database as a display cache.

## Transport

- HTTPS (plain HTTP allowed on loopback), JSON bodies, UTF-8.
- Streams are Server-Sent Events (`event:` names the event, `data:` is one JSON object, `id:` a
  per-stream sequence number where the runtime supports `resume`).
- Auth: `Authorization: Bearer <token>`. Sanctum reads the token from an environment variable named in
  its config, never from `sanctum.yaml` itself.
- Every request carries `Sanctum-Api: 1`.
- Errors: an HTTP status and `{ "error": { "code": string, "message": string, "retryable": boolean } }`.
- Sanctum always opens the connection. It usually sits behind a home router; the runtime may be anywhere.
  Nothing in this contract needs the runtime to reach Sanctum.
- Pagination: `?limit=&cursor=` → `{ "items": [...], "nextCursor": string | null }`. `cursor` is opaque.

## Versions and discovery

`GET /.well-known/sanctum-runtime` (no auth, so Sanctum can tell "wrong address" from "wrong token")

```json
{
  "api": ["1"],
  "runtime": { "name": "string", "version": "string" },
  "capabilities": ["chat", "threads", "attachments", "steer", "resume", "events", "stop"]
}
```

- Sanctum speaks the highest major version both list. None in common: Sanctum reports `incompatible`
  and sends no turns.
- Within a major version, fields and events are only ever added. Both sides ignore what they do not know.
- `chat` and `threads` are required. Everything else is optional; Sanctum uses only what is listed.

`GET /v1/health` (auth)

```json
{ "status": "ok" | "degraded" | "down" | "stopped", "detail": "string?" }
```

`stopped` means an owner emergency stop is in force (see "Emergency stop").

## Threads (`threads`, required)

The runtime owns history and makes thread ids. They are opaque to Sanctum, which keeps one mapping from
its own display thread to the runtime's thread id.

```ts
interface Thread { id: string; title: string; createdAt: string; updatedAt: string }
interface Message {
  id: string; role: 'person' | 'companion' | 'system';
  text: string; createdAt: string;
  turnId?: string;          // a person's message: the turn it started; a companion reply: the turn that wrote it
  partial?: boolean;        // a reply that was cancelled or cut short
  files?: { ref: string; name: string; mime: string }[];
}
```

| method | path | |
|---|---|---|
| GET | `/v1/threads` | Paginated, newest activity first |
| POST | `/v1/threads` | `{ title? }` → `201` Thread |
| GET | `/v1/threads/{threadId}/messages` | Paginated, newest first |
| PATCH | `/v1/threads/{threadId}` | `{ title }` → Thread |

## Attachments (`attachments`)

`POST /v1/attachments` (multipart, one `file` part) → `201 { "ref": "opaque", "name", "mime", "size" }`

Sanctum uploads before the turn and sends only the `ref`. The runtime never fetches from Sanctum.

## Conversation (`chat`, required)

### Start a turn

`POST /v1/threads/{threadId}/turns`

```json
{
  "turnId": "client-generated uuid",
  "kind": "chat" | "wake",
  "input": [{ "type": "text", "text": "..." }, { "type": "file", "ref": "...", "name": "...", "mime": "..." }],
  "envelope": {
    "sender": "person" | "system",
    "channel": "app" | "phone" | "discord" | "telegram" | "voice" | "api",
    "sentAt": "ISO-8601 with offset",
    "timezone": "IANA name"
  }
}
```

→ `202 { "turnId": "...", "status": "accepted" | "queued" }`

**Idempotency, always:** a repeat of a `turnId` the runtime already has is the same turn: `202` with the
same answer, never a second run. Sanctum relies on this to resend a turn whose acceptance it could not
confirm. It sends the same `turnId` again; it never sends the words under a new id, and never hands a
turn whose acceptance is uncertain to another brain.

`kind: "wake"` is a check-in Sanctum's scheduler sends. Sanctum sends none to a runtime that lists
`autonomy` (one scheduler per companion: the runtime's).

### Stream a turn

`GET /v1/turns/{turnId}/stream` (SSE)

| event | data |
|---|---|
| `turn.started` | `{ model? }` |
| `text.delta` | `{ text }` |
| `text.reset` | `{}`: discard the reply drafted so far in this turn; replacement text follows |
| `thinking.delta` | `{ text }` |
| `tool.started` | `{ callId, name, detail?, input? }` |
| `tool.finished` | `{ callId, ok, detail?, output? }` |
| `input.delivered` | `{ inputId }` (see Steering) |
| `usage` | `{ inputTokens?, outputTokens?, contextTokens?, contextLimit? }` |
| `turn.completed` | `{ text }`: the whole final reply |
| `turn.failed` | `{ code, message, retryable, text? }`: `text` is the partial reply, if any |

Exactly one of `turn.completed` / `turn.failed` ends a stream. A turn that was already finished replays
its terminal event and closes.

**Tool privacy.** `callId` is stable for the life of the call and pairs `started` with `finished`.
`detail` is a short line for people ("Read notes.md", "3 tests passed"). `input` and `output` are optional
and a runtime may never send them; Sanctum shows `detail` when it has one, and the tool name otherwise.

### Cancel

`POST /v1/turns/{turnId}/cancel` → `202`. The stream then ends with `turn.failed`
`{ code: "cancelled", text }` where `text` is what was written before the stop. Sanctum keeps that
partial reply, marked as stopped. The runtime keeps it in history with `partial: true`.

### Disconnects and resumption (`resume`)

- With `resume`: every stream event has an `id:`; Sanctum reconnects with `Last-Event-ID` and continues.
- Without it: Sanctum does not reopen the stream. It recovers the finished reply from history:
  `GET /v1/threads/{threadId}/messages` until a companion message with that `turnId` appears.
- Either way the turn is never started again under a new id.

### Steering (`steer`)

`POST /v1/turns/{turnId}/input` `{ "inputId": "client uuid", "input": [...same items as a turn...] }`
→ `202 { "inputId": "...", "status": "queued" }`

The runtime emits `input.delivered { inputId }` on the turn's stream when the model actually receives it.
If the turn ends first, the runtime carries the input into the next turn itself; Sanctum does not send it
again. Without `steer`, Sanctum holds a message sent during a turn and starts a new turn with it once the
active turn ends.

## Runtime events (`events`)

`GET /v1/events` (SSE, held open by Sanctum)

| event | data | Sanctum does |
|---|---|---|
| `message` | `{ threadId, message: Message, notify: boolean }` | Adds it to the thread; pushes only if `notify` |
| `thread.updated` | Thread | Refreshes the cached thread |
| `health` | the health body | Updates the connection light |

Quiet hours live in the runtime: it keeps working and sends `notify: false`. Sanctum keeps no second
quiet-hours clock. Further event names are reserved for the capability groups below.

## Emergency stop (`stop`)

Required for any runtime that lists `workshop` or `autonomy`.

- `POST /v1/stop` → `202`: stops running turns and workers and holds all scheduled execution.
- `POST /v1/resume` → `202`: lifts it.
- While stopped, `/v1/health` says `stopped`, and a new turn is refused with `409 { code: "stopped" }`.
- A stop survives a runtime restart until it is lifted.

## When the runtime is unreachable

- Sanctum's own fallback brain is **off** for `external` by default. A message that cannot be sent is kept
  in the thread, marked unsent, with its `turnId`. When the runtime answers again Sanctum resends it
  under the same `turnId`.
- A fallback for `external` is used only when the owner turns it on explicitly. Its replies are marked as
  fallback replies, and they are reconciled into the runtime's history through an import endpoint that is
  not part of v1. Until that endpoint is agreed, Sanctum offers no fallback on `external`.
- Everything that does not need the companion keeps working: reminders, care log, files, plugin pages.

## Sanctum configuration

In `sanctum.yaml` (personal and untracked; kept through updates like every other setting):

```yaml
agent:
  provider: "external"
  external:
    preview: true                        # required while the provider is in preview
    url: "http://127.0.0.1:7600"
    token_env: "SANCTUM_RUNTIME_TOKEN"   # the token itself goes in .env
```

Without `preview: true`, `provider: external` is refused at load with a sentence and the app runs on
Claude. Existing installs see no change.

## Decisions

- **Scheduling:** the runtime's, when it lists `autonomy`. One scheduler per companion.
- **Tool guards:** the runtime enforces permissions and approvals; the owner keeps the emergency stop.
  Sanctum's own hooks do not run on `external`.
- **Sanctum's internal tools** (reminders, care log, canvas): not in v1.
- **Attachments:** uploaded by Sanctum to `POST /v1/attachments`; no inbound connection to Sanctum.
- **Workshop:** a built-in room, skinned in every skin, behind the preview flag.

## Reserved for later versions

Each is specified in its own contract before anything is built: **Workshop**, **Skills**, **Autonomy**
and **companion communication**. What is already agreed for them:

- Skills: personal, shared and core operational skills; individual overrides; promotion; validation;
  version history.
- Autonomy: `GET /v1/autonomy` returns the settings and the list of fields the runtime holds read-only;
  `PUT` returns the effective settings after the runtime has applied its own rules. Sanctum shows
  read-only fields without switches. The owner's spending and resource limits are always writable.
  Quiet hours mute notifications, never work.
- **Learning boundary:** automated lessons and corrections are operational and procedural only. Nothing
  automated corrects the companion's personality, identity, personal memories or relationships. Skill
  learning stays separate from identity and personal memory.
