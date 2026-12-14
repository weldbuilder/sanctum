# External runtime contract (draft v0)

Status: **draft for agreement.** Nothing here is built yet. Once both sides sign off, this file is the
contract: the Sanctum side builds an `external` provider and its panels against it, and the runtime side
implements it. A change after sign-off bumps the version (see "Versions").

Sanctum stays a complete app on its own. The `external` provider is optional, off by default, and
companion-agnostic: nothing in it knows who the companion is.

## Who owns what

| Sanctum (this repository) | The runtime (built separately) |
|---|---|
| The rooms, the phone, channels (Discord, Telegram, voice) | The companion's persona, identity, memory and context |
| Threads and messages as people see them | Model calls, compaction, tool execution |
| The `external` provider: a client of this API | Scheduling, workers, skills, learning |
| Workshop, Skills and Autonomy panels: views and controls | Enforcing autonomy, quiet hours and limits |
| Falling back when the runtime is unreachable | Its own state and storage |

Sanctum does not grow a second scheduler, memory or worker. On `external`, Sanctum's own persona,
identity block, memory recall, rolling context and summarizer are **not** applied to turns: the runtime
gets the person's words and an envelope, nothing assembled.

## Transport

- HTTPS (plain HTTP allowed on loopback), JSON bodies, UTF-8.
- Streams are Server-Sent Events. Every event carries an `id:` (a per-stream sequence number) so a
  dropped connection resumes with `Last-Event-ID`.
- Auth: `Authorization: Bearer <token>`. Sanctum reads the token from an environment variable named in
  config, never from `sanctum.yaml` itself.
- Every request carries `Sanctum-Api: 1` (the major version Sanctum speaks).
- Errors: an HTTP status and `{ "error": { "code": string, "message": string, "retryable": boolean } }`.
- Who dials whom: **Sanctum always opens the connection.** Sanctum usually sits behind a home router;
  the runtime may live anywhere. Anything the runtime wants to say unprompted comes down the event
  stream Sanctum holds open (see "Runtime events").

## Versions and discovery

`GET /.well-known/sanctum-runtime` (no auth, so Sanctum can tell "wrong address" from "wrong token")

```json
{
  "api": ["1"],
  "runtime": { "name": "string", "version": "string" },
  "capabilities": ["chat", "tools", "approvals", "workshop", "skills", "autonomy", "events"]
}
```

- Sanctum picks the highest major version both list. None in common: the provider reports
  `incompatible` in Settings and turns go to the fallback brain.
- Within a major version, fields are only ever added. Both sides ignore fields they do not know.
- A panel appears only when its capability is listed. A runtime that only does chat lists `["chat"]`.

`GET /v1/health` (auth)

```json
{ "status": "ok" | "degraded" | "down", "detail": "string?", "workers": { "running": 0, "max": 2 } }
```

## Conversation

### Start a turn

`POST /v1/threads/{threadId}/turns`

```json
{
  "turnId": "client-generated uuid; a repeat with the same id is the same turn (idempotent)",
  "kind": "chat" | "wake",
  "input": [{ "type": "text", "text": "..." }, { "type": "image", "url": "...", "mime": "image/png" }],
  "envelope": {
    "sender": "person" | "system",
    "channel": "app" | "phone" | "discord" | "telegram" | "voice",
    "sentAt": "ISO-8601 with offset",
    "timezone": "IANA name"
  }
}
```

→ `202 { "turnId": "...", "stream": "/v1/turns/{turnId}/stream" }`

`threadId` is Sanctum's thread id. The runtime maps it to whatever session it keeps; Sanctum never
stores a runtime session id. Continuity across restarts, upgrades and reconnects follows from that.

`image.url` points back at Sanctum's own file route with a short-lived signed link, so the runtime fetches
only what it is given. (Open: see question 4.)

### Stream a turn

`GET /v1/turns/{turnId}/stream` (SSE; `Last-Event-ID` resumes; a finished turn replays and closes)

| event | data |
|---|---|
| `turn.started` | `{ model? }` |
| `text.delta` | `{ text }` |
| `thinking.delta` | `{ text }` (Sanctum shows it only where thinking is on) |
| `block.end` | `{ kind: "text" \| "thinking" }` |
| `tool.started` | `{ callId, name, input }` |
| `tool.finished` | `{ callId, ok, output }` (output is text, trimmed by the runtime) |
| `approval.requested` | `{ approvalId, what, detail }` (see Approvals) |
| `usage` | `{ inputTokens, outputTokens, contextTokens?, contextLimit? }` |
| `turn.completed` | `{ text }` (the final reply, whole) |
| `turn.failed` | `{ code, message, retryable }` |

Exactly one of `turn.completed` / `turn.failed` ends a stream. Tool names are the runtime's own; Sanctum
paints any unknown name as a generic tool pill. Sanctum maps these onto the message shapes its other
providers already produce, so chat, phone, voice and channels need no change.

### Cancel

`POST /v1/turns/{turnId}/cancel` → `202`. The stream then ends with `turn.failed` `{ code: "cancelled" }`.

## Runtime events

`GET /v1/events` (SSE, held open by Sanctum, resumed with `Last-Event-ID`)

| event | data | Sanctum does |
|---|---|---|
| `message` | `{ threadId, text, notify: boolean }` | Posts it in the thread; pushes a notification only if `notify` |
| `task.updated` | a Task | Refreshes the Workshop |
| `approval.requested` | an Approval | Shows it in the Workshop and as a notice |
| `skill.updated` | a Skill | Refreshes Skills |
| `health` | the health body | Updates the connection light |

Quiet hours live in the runtime: during them it keeps working and sends `notify: false`. Sanctum does
not keep a second quiet-hours clock.

## Workshop

Capability `workshop`. All under `/v1/workshop`.

```ts
type TaskState = 'queued' | 'running' | 'paused' | 'blocked' | 'awaiting_approval'
               | 'awaiting_review' | 'done' | 'failed' | 'cancelled';
interface Project { id: string; name: string; summary?: string; taskCounts: Partial<Record<TaskState, number>> }
interface Task {
  id: string; projectId: string; title: string; state: TaskState;
  blockedReason?: string; sessionId?: string;
  tests?: { passed: number; failed: number; skipped: number; at: string };
  createdAt: string; updatedAt: string;
}
interface WorkSession { id: string; taskId: string; startedAt: string; activity: string; usage?: Usage }
interface Usage { tokens?: number; costUsd?: number; wallSeconds?: number }
interface Approval { id: string; taskId?: string; what: string; detail: string; requestedAt: string }
```

| method | path | |
|---|---|---|
| GET | `/projects` | Projects |
| GET | `/tasks?state=&projectId=` | The queue, filterable |
| GET | `/tasks/{id}` | One task with `log` (latest lines) |
| POST | `/tasks/{id}/pause` \| `/resume` \| `/cancel` | Controls |
| POST | `/tasks/{id}/review` | `{ decision: "accept" \| "reject", note? }` for `awaiting_review` |
| GET | `/sessions` | Running sessions with live `activity` |
| GET | `/approvals` | Open approvals |
| POST | `/approvals/{id}` | `{ decision: "approve" \| "deny", note? }` |
| GET | `/usage` | `{ today: Usage, limits: Limits }` |

## Skills and capabilities

Capability `skills`.

```ts
interface Skill {
  id: string; name: string; description: string; tools: string[];
  enabled: boolean; origin: 'installed' | 'discovered' | 'created';
  test?: { status: 'passing' | 'failing' | 'untested'; at?: string };
  revision: number; updatedAt: string;
}
interface Capability { id: string; name: string; status: 'connected' | 'disconnected' | 'error'; detail?: string }
```

| method | path | |
|---|---|---|
| GET | `/v1/skills` | All skills |
| GET | `/v1/skills/{id}/revisions` | `[{ revision, at, summary }]` |
| PATCH | `/v1/skills/{id}` | `{ enabled }` |
| POST | `/v1/skills/{id}/test` | Starts a test run; the result comes as `skill.updated` |
| GET | `/v1/capabilities` | Connections and their status |

Creating and revising skills is the runtime's work; Sanctum shows the history and does not edit skill text.

## Autonomy

Capability `autonomy`. The runtime stores and enforces these; Sanctum reads and writes them.

`GET /v1/autonomy` · `PUT /v1/autonomy` (whole object; unknown fields kept)

```ts
type Level = 'off' | 'ask' | 'act_and_report' | 'act';
interface Autonomy {
  personal: Level;            // reaching out, personal actions
  development: Level;         // starting and running dev work
  selfScheduling: boolean;
  proactive: 'off' | 'quiet' | 'normal';
  quietHours: { start: 'HH:MM'; end: 'HH:MM'; timezone: string; days?: number[] } | null; // mutes notify, never work
  concurrentWorkers: number;
  limits: Limits;
}
interface Limits { dailyCostUsd?: number; monthlyCostUsd?: number; maxTaskMinutes?: number; maxTokensPerTask?: number }
```

## When the runtime is unreachable

- A turn that cannot start goes to Sanctum's fallback brain if one is configured (the existing
  `agent.fallback`), with the same notice that brain already shows. Without one, the turn fails with a
  plain sentence and the message is kept.
- Workshop, Skills and Autonomy show their last loaded copy, read-only, with "runtime unreachable".
- Sanctum retries `/v1/health` with backoff and reopens `/v1/events` when it answers.
- Nothing else in the app changes: reminders, care log, files, plugins keep working.

## Sanctum configuration

In `sanctum.yaml` (personal, untracked; survives updates like every other setting):

```yaml
agent:
  provider: "external"
  external:
    url: "http://127.0.0.1:7600"
    token_env: "SANCTUM_RUNTIME_TOKEN"   # the token itself goes in .env
```

Until it ships, the provider and its panels sit behind `agent.external.preview: true`; without it,
`provider: external` is refused at load with a sentence. Existing installs see no change.

## Open questions for sign-off

1. **Who schedules wakes on `external`?** Proposed: the runtime (`selfScheduling`), and Sanctum's
   orchestrator stands down for that companion so there is one scheduler. Sanctum keeps sending its
   existing check-in wakes only if the runtime does not list `autonomy`.
2. **Tool guards.** On Claude, Sanctum's hooks can deny a tool call. On `external` the runtime executes
   tools itself, so (as on dsh) Sanctum records them and cannot block them. Proposed: accepted, and
   approvals are the runtime's way to ask first.
3. **Sanctum's own tools.** Should the runtime be able to call Sanctum's app features (reminders, care log,
   canvas) the way the companion does today through `res`? Proposed for v1: no; a later capability.
4. **Attachments.** Signed links back to Sanctum (proposed), or the bytes inline in the turn body?
5. **Workshop placement.** A built-in room (skinned in every skin, like the other rooms) or a plugin tab
   (ships off, framed, outside the skin system)? Proposed: built-in rooms, behind the preview flag.
