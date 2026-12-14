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

- HTTPS (plain HTTP allowed on loopback, and inside an encrypted private network the owner controls, such as a
  tailnet), JSON bodies, UTF-8.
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
  turnId?: string;          // a person's message: the id Sanctum sent it under (its turnId, or its inputId when it
                            // steered a turn: one id space); a companion reply: the turn that wrote it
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

Sanctum uploads before the turn and sends only the `ref`. The runtime never fetches from Sanctum. A turn's
file item also carries `name` and `mime` for readability; the runtime may ignore them; what was stored at
upload wins.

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
    "timezone": "IANA name",
    "tone": { "calm": 0.8 }
  }
}
```

`tone` is optional: the voice tone measured on a spoken message (name → strength, 0–1). It is data, never
words added to the input, and it is kept on the message, so a resend carries the same tone. A runtime
ignores envelope fields it does not know; later versions may add more.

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
| `usage` | `{ inputTokens?, outputTokens?, contextTokens?, contextLimit? }`: optional; see below |
| `turn.completed` | `{ text }`: the whole final reply |
| `turn.failed` | `{ code, message, retryable, text? }`: `text` is the partial reply, if any |

Exactly one of `turn.completed` / `turn.failed` ends a stream. A turn that was already finished replays
its terminal event and closes. A stream for a turn the runtime no longer holds live (after a restart, say)
answers `410 { code: "gone" }`; Sanctum then reads the reply from history and does not open the stream
again.

**Every turn that ends leaves exactly one companion message** with its `turnId` in history: the reply, or
the partial reply after a cancel or a failure. A turn that ended with no words leaves one with `text: ""`
and `partial: true`, so a history lookup always ends. Sanctum shows nothing for an empty one.

**Usage.** When the runtime sends `usage`, Sanctum shows `contextTokens / contextLimit` on its context meter
and logs `inputTokens` / `outputTokens` in its usage log under the model named in `turn.started`. A runtime
that sends none shows no meter and logs nothing; Sanctum never estimates it.

**Tool privacy.** `callId` is stable for the life of the call and pairs `started` with `finished`.
`detail` is a short line for people ("Read notes.md", "3 tests passed"). `input` and `output` are optional
and a runtime may never send them; Sanctum shows `detail` when it has one, and the tool name otherwise.

### Cancel

`POST /v1/turns/{turnId}/cancel` → `202`. The stream then ends with `turn.failed`
`{ code: "cancelled", text }` where `text` is what was written before the stop. Sanctum keeps that
partial reply, marked as stopped. The runtime keeps it in history with `partial: true`. If the reply
finished before the cancel arrived, the stream ends with `turn.completed` and the whole reply stands, not
marked partial; a cancel never reaches a later turn.

### Disconnects and resumption (`resume`)

- With `resume`: every stream event has an `id:`; Sanctum reconnects with `Last-Event-ID` and continues.
- Without it: Sanctum does not reopen the stream. It recovers the finished reply from history:
  `GET /v1/threads/{threadId}/messages` until a companion message with that `turnId` appears.
- Either way the turn is never started again under a new id.

### Steering (`steer`)

`POST /v1/turns/{turnId}/input` `{ "inputId": "client uuid", "input": [...same items as a turn...], "envelope": {...} }`
→ `202 { "inputId": "...", "status": "queued" | "delivered" }`

- `inputId` and `turnId` share **one id space**: Sanctum uses the person's message id for whichever it
  sends. A repeated `inputId` is the same input: the same answer (its current status), never a second
  delivery.
- The runtime emits `input.delivered { inputId }` on the turn's stream when the model actually receives it,
  and on `/v1/events` too (a surface that is not watching the stream still sees it). Sanctum shows the
  message as queued until then, delivered after, on every surface.
- Taken (`202`) but the turn ends before delivery: the runtime carries the input into the next turn itself.
  Sanctum does not send it again.
- Not taken because the turn is already over: `409 { code: "turn_ended" }`. Sanctum then starts a turn
  with it under the same id.
- Sanctum steers only a message from the same surface into the same thread as the running turn. Without
  `steer`, it holds a message sent during a turn and starts a new turn with it once the active turn ends.

## Runtime events (`events`)

`GET /v1/events` (SSE, held open by Sanctum)

| event | data | Sanctum does |
|---|---|---|
| `message` | `{ threadId, message: Message, notify: boolean }` | Adds it to the thread; pushes only if `notify` |
| `thread.updated` | Thread | Refreshes the cached thread |
| `input.delivered` | `{ inputId }` | Marks the steered message delivered |
| `health` | the health body | Updates the connection light |
| `sync.required` | `{}` | Re-reads threads and messages through `/v1/threads` |

- **Ids and reconnection.** Every event has an `id:`. Sanctum stores the last id it handled (a restart
  resumes too) and reconnects with `Last-Event-ID`, backing off from 1 s to 60 s. The runtime replays what
  came after that id. If it no longer can, it sends `sync.required` (with the current id) first.
- **Deduplication.** Sanctum adds a message only once: by its `id`, by the id a person's message was sent
  under, and by the `turnId` of a reply. A reply to the turn Sanctum is streaming is left to that stream.
  A replay is therefore harmless.
- **Every surface.** What arrives here reaches every open app window and phone at once, as the stream does.
  After a reconnect Sanctum also syncs `/v1/threads`, so a gap is filled from history.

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
  under the same `turnId`, with the same attachments and tone, from the surface it came from: the app,
  or the owner's own Telegram or Discord conversation (only while that surface is running; the reply goes
  back there). Public Discord messages are never resent.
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
    call_timeout_seconds: 60             # a call (not a stream) that takes longer counts as unreachable
    cancel_grace_seconds: 10             # how long a stop waits for `cancelled` before closing the stream
    display_search: false                # index the display copy for the app's own search (never memory)
```

**Fails closed.** When `external` is chosen and its configuration is wrong (no `preview: true`, no or a
malformed `url`, the token variable not set), Sanctum stays on `external`: it logs the reason at start,
and a message sent is kept, marked unsent, with a `config_error` line in the thread naming what to fix.
It goes once that is fixed and the app restarts. Sanctum never switches to Claude or another brain on
its own. Existing installs (any other provider) see no change.

**Display search.** `display_search` builds the app's own search index over the display copy. It is off
by default and is never memory: no message on `external` is handed to Sanctum's memory or recall.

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
