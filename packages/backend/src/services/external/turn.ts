// The external provider's turn (docs/EXTERNAL-RUNTIME.md). AgentService hands a turn here before anything of its own
// runs: no identity, frame, context, recall, rolling history, memory ingestion, hooks or plugins. The runtime owns the
// conversation; this file keeps the app's display cache (threads and messages in the app's database) in step with it and
// paints the turn in the rooms with the same socket messages every other provider uses.
import { randomUUID } from 'node:crypto';
import { getSanctumConfig, activeProviderName } from '../../config.js';
import { createMessage, createThread as createLocalThread, getConfig, getDb, getMessage, getThread, setConfig } from '../db.js';
import { getFile } from '../files.js';
import { registry } from '../ws.js';
import { postSystemLine } from '../system-line.js';
import { bindCurrentTenant, tenantLocal } from '../../tenancy/context.js';
import { buildSegments, liveAgent, AgentTurnError, type AgentImageInput, type HoldOptions } from '../agent.js';
import type { ToolInsertion } from '../hooks.js';
import {
  RuntimeError, discover, health, cancelTurn, createThread, renameThread, listThreads, listMessages, startTurn, streamTurn,
  uploadAttachment, type InputItem, type RuntimeMessage,
} from './client.js';

type Platform = 'web' | 'discord' | 'telegram' | 'api';

export interface ExternalTurn {
  threadId: string;
  content: string;
  kind: 'chat' | 'wake';
  platform: Platform;
  /** The person's message in the display cache. Its id is the turn's id, so a resend is the same turn. */
  messageId?: string;
  images?: AgentImageInput[];
  hold?: HoldOptions;
  /** Aborted by stop: the runtime is asked to cancel and the partial reply is kept. */
  signal: AbortSignal;
  /** Called with the finished reply (push when nobody is looking). */
  onReply?: (text: string) => void;
}

/** How long a stop waits for the runtime's own `cancelled` before the stream is closed here. */
const CANCEL_GRACE_MS = 10_000;
/** A stream that dropped: resume attempts (with `resume`), or history checks (without). */
const RECOVERY_TRIES = 5;
const RECOVERY_WAIT_MS = 2_000;

// ── Thread mapping ─────────────────────────────────────────────────────────
// The runtime makes thread ids. One pair of keys links a display thread to its runtime thread, both ways.

const runtimeKey = (local: string) => `external.thread.${local}`;
const localKey = (runtime: string) => `external.local.${runtime}`;

function link(local: string, runtime: string): void {
  setConfig(runtimeKey(local), runtime);
  setConfig(localKey(runtime), local);
}

async function runtimeThreadFor(local: string): Promise<string> {
  const known = getConfig(runtimeKey(local));
  if (known) return known;
  const t = await createThread(getThread(local)?.name ?? 'Conversation');
  link(local, t.id);
  return t.id;
}

/** A rename in the app reaches the runtime. Best effort: the runtime's title is the runtime's business. */
export function renameExternalThread(local: string, title: string): void {
  if (activeProviderName() !== 'external') return;
  const runtime = getConfig(runtimeKey(local));
  if (runtime) renameThread(runtime, title).catch(err => console.warn(`[external] rename did not reach the runtime: ${err.message}`));
}

// ── Display cache ──────────────────────────────────────────────────────────

function setExternalMeta(messageId: string, ext: Record<string, unknown> | null): void {
  const msg = getMessage(messageId);
  if (!msg) return;
  const meta = { ...((msg.metadata as Record<string, unknown> | null) ?? {}) };
  if (ext) meta.external = ext; else delete meta.external;
  getDb().prepare('UPDATE messages SET metadata = ? WHERE id = ?').run(JSON.stringify(meta), messageId);
}

function cached(local: string, m: RuntimeMessage): boolean {
  if (m.role === 'person' && m.turnId && getMessage(m.turnId)) return true;
  const row = getDb().prepare(`SELECT 1 FROM messages WHERE thread_id = ? AND (json_extract(metadata, '$.external.id') = ?
    OR (role = 'companion' AND ? IS NOT NULL AND json_extract(metadata, '$.external.turnId') = ?)) LIMIT 1`)
    .get(local, m.id, m.turnId ?? null, m.turnId ?? null);
  return !!row;
}

/** Bring the runtime's threads, and the newest messages of each that changed, into the display cache. */
export async function syncThreads(): Promise<void> {
  let cursor: string | null = null;
  for (let pages = 0; pages < 5; pages++) {
    const p = await listThreads(cursor);
    for (const t of p.items) {
      let local = getConfig(localKey(t.id));
      if (!local || !getThread(local)) {
        const thread = createLocalThread({ name: t.title || 'Conversation', type: 'named', createdAt: t.createdAt });
        link(thread.id, t.id);
        registry.broadcast({ type: 'thread_created', thread });
        local = thread.id;
      }
      if (getConfig(`external.synced.${t.id}`) === t.updatedAt) continue;
      const msgs = await listMessages(t.id);
      for (const m of [...msgs.items].reverse()) {
        if (cached(local, m)) continue;
        const message = createMessage({
          id: randomUUID(), threadId: local, role: m.role === 'person' ? 'user' : m.role, content: m.text,
          metadata: { external: { id: m.id, ...(m.turnId ? { turnId: m.turnId } : {}), ...(m.partial ? { partial: true } : {}) } },
          createdAt: m.createdAt,
        });
        registry.broadcast({ type: 'message', message });
      }
      setConfig(`external.synced.${t.id}`, t.updatedAt);
    }
    cursor = p.nextCursor;
    if (!cursor) break;
  }
}

// ── Unsent messages ────────────────────────────────────────────────────────
// A message the runtime could not be reached for stays in the thread, marked unsent with its turnId, and is sent again
// under that same id once the runtime answers. Never to another brain: a turn whose acceptance is uncertain is only ever
// resent to the runtime, which treats a repeated turnId as the same turn.

const retryLocal = tenantLocal<{ timer: NodeJS.Timeout | null; delay: number }>(() => ({ timer: null, delay: 15_000 }));

function unsentMessages(): string[] {
  return (getDb().prepare(`SELECT id FROM messages
    WHERE json_extract(metadata, '$.external.unsent') = 1 AND deleted_at IS NULL ORDER BY created_at, sequence`).all() as Array<{ id: string }>).map(r => r.id);
}

/** After the runtime answers again: resend what waited, then bring in what the cache missed. */
function scheduleResend(): void {
  const st = retryLocal.get();
  if (st.timer) return;
  st.timer = setTimeout(bindCurrentTenant(async () => {
    st.timer = null;
    try {
      await discover(true);
    } catch {
      st.delay = Math.min(st.delay * 2, 300_000);
      scheduleResend();
      return;
    }
    st.delay = 15_000;
    await resendUnsent();
    await syncThreads().catch(err => console.warn(`[external] sync failed: ${err.message}`));
  }), st.delay);
  st.timer.unref?.();
}

export async function resendUnsent(): Promise<void> {
  const agent = liveAgent();
  if (!agent) return;
  for (const id of unsentMessages()) {
    const m = getMessage(id);
    const thread = m && getThread(m.thread_id);
    if (!m || !thread) continue;
    setExternalMeta(m.id, null);
    const meta = (m.metadata ?? {}) as Record<string, any>;
    const images = Array.isArray(meta.attachments) ? meta.attachments.map((a: any) => ({ fileId: a.fileId, filename: a.filename, contentType: a.contentType })) : undefined;
    await agent.processMessage(thread.id, m.content, { name: thread.name, type: thread.type }, { platform: 'web', messageId: m.id, ...(images?.length ? { images } : {}) })
      .catch(err => console.warn(`[external] resend of ${m.id} failed: ${err.message}`));
  }
}

function notSent(t: ExternalTurn, turnId: string, err: unknown): string {
  const e = err instanceof RuntimeError ? err : new RuntimeError(0, 'unreachable', String((err as Error)?.message ?? err), true);
  console.warn(`[external] turn ${turnId} not sent: ${e.code}: ${e.message}`);
  if (t.hold) throw new AgentTurnError(e.code === 'unreachable' ? 'runtime_unreachable' : 'runtime_refused');
  if (t.kind === 'wake') return '';
  if (e.retryable && t.messageId) {
    setExternalMeta(t.messageId, { turnId, unsent: true });
    postSystemLine(t.threadId, 'not sent yet: the runtime did not answer. It goes as soon as it does.', 'brain_notice', { external: 'unsent' }, { registry });
    scheduleResend();
  } else {
    postSystemLine(t.threadId, `the runtime did not take this message: ${e.message}`, 'brain_notice', { external: e.code }, { registry });
  }
  registry.broadcast({ type: 'generation_stopped' });
  return '';
}

// ── The turn ───────────────────────────────────────────────────────────────

async function inputFor(t: ExternalTurn, capabilities: string[]): Promise<InputItem[]> {
  const input: InputItem[] = t.content ? [{ type: 'text', text: t.content }] : [];
  for (const a of t.images ?? []) {
    const f = getFile(a.fileId);
    if (!f) continue;
    if (!capabilities.includes('attachments')) {
      postSystemLine(t.threadId, `${a.filename || 'a file'} was not sent: the runtime takes no attachments`, 'brain_notice', { external: 'no_attachments' }, { registry });
      continue;
    }
    const up = await uploadAttachment(f.path, a.filename || f.filename, f.mimeType);
    input.push({ type: 'file', ref: up.ref, name: up.name || a.filename || f.filename, mime: up.mime || f.mimeType });
  }
  return input;
}

const CHANNEL: Record<Platform, string> = { web: 'app', discord: 'discord', telegram: 'telegram', api: 'api' };

export async function runExternalTurn(t: ExternalTurn): Promise<string> {
  const turnId = t.messageId ?? randomUUID();
  let runtimeThread: string;
  let capabilities: string[];
  try {
    capabilities = (await discover()).capabilities;
    // One scheduler per companion: a runtime with autonomy schedules itself, and the app's check-ins stand down.
    if (t.kind === 'wake' && capabilities.includes('autonomy')) return '';
    runtimeThread = await runtimeThreadFor(t.threadId);
    await startTurn(runtimeThread, {
      turnId, kind: t.kind, input: await inputFor(t, capabilities),
      envelope: {
        sender: t.kind === 'wake' ? 'system' : 'person',
        channel: CHANNEL[t.platform],
        sentAt: new Date().toISOString(),
        timezone: getSanctumConfig().identity.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    });
  } catch (err) {
    return notSent(t, turnId, err);
  }

  const streamMsgId = randomUUID();
  const show = !t.hold;
  if (show) registry.broadcast({ type: 'stream_start', messageId: streamMsgId, threadId: t.threadId });

  let text = '';
  const tools: ToolInsertion[] = [];
  const thinking: Array<{ textOffset: number; content: string; summary: string }> = [];
  let open: { id: string; textOffset: number; content: string } | null = null;
  const closeThinking = (): void => {
    if (!open) return;
    const summary = open.content.trim().split('\n')[0].slice(0, 120);
    thinking.push({ textOffset: open.textOffset, content: open.content, summary });
    if (show) registry.broadcast({ type: 'thinking', id: open.id, content: open.content, summary, textOffset: open.textOffset, isComplete: true });
    open = null;
  };

  let end: { ok: boolean; text?: string; code?: string; message?: string } | null = null;
  const handle = (event: string, d: any): void => {
    if (event !== 'thinking.delta') closeThinking();
    switch (event) {
      case 'text.delta':
        text += String(d.text ?? '');
        if (show) registry.broadcast({ type: 'stream_token', messageId: streamMsgId, token: text });
        break;
      case 'text.reset': // regenerating: the draft goes, and what was shown with it
        text = '';
        for (const x of tools) x.textOffset = 0;
        for (const x of thinking) x.textOffset = 0;
        if (show) registry.broadcast({ type: 'stream_token', messageId: streamMsgId, token: '' });
        break;
      case 'thinking.delta':
        if (!open) open = { id: `${streamMsgId}-think-${thinking.length + 1}`, textOffset: text.length, content: '' };
        open.content += String(d.text ?? '');
        if (show) registry.broadcast({ type: 'thinking', id: open.id, content: open.content, summary: '', textOffset: open.textOffset, isComplete: false });
        break;
      case 'tool.started': {
        const tool: ToolInsertion = { toolId: String(d.callId), toolName: String(d.name ?? 'tool'), textOffset: text.length, ...(d.detail ? { input: String(d.detail) } : {}) };
        tools.push(tool);
        if (show) registry.broadcast({ type: 'tool_use', toolId: tool.toolId, toolName: tool.toolName, input: tool.input, isComplete: false, textOffset: tool.textOffset });
        break;
      }
      case 'tool.finished': {
        const tool = tools.find(x => x.toolId === String(d.callId));
        const output = d.detail ? String(d.detail) : undefined; // raw output is the runtime's to keep; only its line for people is shown
        if (tool) { tool.output = output; tool.isError = d.ok === false; }
        if (show) registry.broadcast({ type: 'tool_result', toolId: String(d.callId), output, isError: d.ok === false });
        break;
      }
      case 'turn.completed':
        end = { ok: true, text: typeof d.text === 'string' ? d.text : text };
        break;
      case 'turn.failed':
        end = { ok: false, text: typeof d.text === 'string' ? d.text : text, code: String(d.code ?? 'failed'), message: String(d.message ?? '') };
        break;
    }
  };

  // Stop: ask the runtime to cancel and keep reading for its `cancelled` (which carries the partial reply). If it says
  // nothing in time, the stream is closed here and what arrived is kept.
  const streamAc = new AbortController();
  let graceTimer: NodeJS.Timeout | null = null;
  const onStop = (): void => {
    cancelTurn(turnId).catch(err => console.warn(`[external] cancel did not reach the runtime: ${err.message}`));
    graceTimer = setTimeout(() => streamAc.abort(), CANCEL_GRACE_MS);
  };
  if (t.signal.aborted) onStop(); else t.signal.addEventListener('abort', onStop, { once: true });

  const canResume = capabilities.includes('resume');
  let lastId: string | undefined;
  try {
    for (let attempt = 0; !end && attempt <= RECOVERY_TRIES && !streamAc.signal.aborted; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, RECOVERY_WAIT_MS));
      if (attempt === 0 || canResume) {
        // Without resume a stream is never reopened: the events would replay onto what is already shown.
        try {
          for await (const ev of streamTurn(turnId, streamAc.signal, attempt > 0 ? lastId : undefined)) {
            if (ev.id) lastId = ev.id;
            handle(ev.event, ev.data);
            if (end) break;
          }
        } catch (err) {
          if (streamAc.signal.aborted) break;
          console.warn(`[external] the stream of turn ${turnId} dropped: ${(err as Error).message}`);
        }
      } else {
        // No resume: the finished reply is read back from the runtime's history.
        try {
          const page = await listMessages(runtimeThread);
          const reply = page.items.find(m => m.role === 'companion' && m.turnId === turnId);
          if (reply) end = { ok: !reply.partial, text: reply.text, code: reply.partial ? 'cancelled' : undefined };
        } catch (err) {
          console.warn(`[external] history check for turn ${turnId} failed: ${(err as Error).message}`);
        }
      }
    }
  } finally {
    t.signal.removeEventListener('abort', onStop);
    if (graceTimer) clearTimeout(graceTimer);
    closeThinking();
  }

  const stopped = t.signal.aborted || end?.code === 'cancelled';
  const reply = end?.text ?? text;
  if (!end && !stopped) {
    // Lost: the runtime has the turn (it was accepted) but neither the stream nor history gave the reply yet. It is not
    // resent; the next sync brings the reply in from the runtime's history.
    postSystemLine(t.threadId, 'the reply did not arrive yet. It shows here when the runtime has it.', 'brain_notice', { external: 'lost' }, { registry });
    if (show) registry.broadcast({ type: 'generation_stopped' });
    scheduleResend();
    return '';
  } else if (end && !end.ok && !stopped) {
    if (t.hold) throw new AgentTurnError('runtime_failed');
    postSystemLine(t.threadId, `the runtime could not finish this reply: ${end.message || end.code}`, 'brain_notice', { external: end.code }, { registry });
  }
  if (!reply.trim()) {
    if (show) registry.broadcast({ type: 'generation_stopped' });
    return '';
  }

  // A resent turn the runtime had already finished replays its reply: the cache keeps the one it has.
  const already = getDb().prepare(`SELECT id FROM messages WHERE thread_id = ? AND role = 'companion' AND json_extract(metadata, '$.external.turnId') = ? LIMIT 1`)
    .get(t.threadId, turnId) as { id: string } | undefined;
  if (already) {
    if (show) registry.broadcast({ type: 'generation_stopped' });
    return reply;
  }

  const segments = buildSegments(reply, tools, thinking);
  const save = () => createMessage({
    id: streamMsgId, threadId: t.threadId, role: 'companion', content: reply, platform: t.platform,
    metadata: { ...(segments.length ? { segments } : {}), external: { turnId, ...(end?.ok ? {} : { partial: true }) } },
    createdAt: new Date().toISOString(),
  });
  if (t.hold) {
    let settled = false;
    t.hold.onHeld({
      text: reply,
      commit: () => { if (settled) return; settled = true; registry.broadcast({ type: 'message', message: save() }); t.onReply?.(reply); },
      discard: () => { settled = true; },
    });
  } else {
    registry.broadcast({ type: 'stream_end', messageId: streamMsgId, final: save() });
    t.onReply?.(reply);
  }
  return reply;
}

// ── Start and status ───────────────────────────────────────────────────────

/** At boot, on the external provider: say in one line whether the runtime is there, bring its threads in, and send what
 *  waited. Never throws: an absent runtime is a state, not a failed boot. */
export async function startExternalProvider(): Promise<void> {
  if (activeProviderName() !== 'external') return;
  try {
    const d = await discover(true);
    console.log(`[external] connected to ${d.runtime?.name ?? 'the runtime'} ${d.runtime?.version ?? ''} (API ${d.api.join(', ')}; ${d.capabilities.join(', ') || 'no capabilities'})`);
    await syncThreads();
    if (unsentMessages().length) await resendUnsent();
  } catch (err) {
    console.warn(`[external] ${(err as Error).message}`);
    if (unsentMessages().length) scheduleResend();
  }
}

/** What the settings and doctor show. */
export async function externalStatus(): Promise<Record<string, unknown>> {
  if (activeProviderName() !== 'external') return { provider: activeProviderName() };
  try {
    const d = await discover(true);
    return { provider: 'external', state: (await health()).status, runtime: d.runtime, capabilities: d.capabilities, unsent: unsentMessages().length };
  } catch (err) {
    return { provider: 'external', state: err instanceof RuntimeError ? err.code : 'unreachable', error: (err as Error).message, unsent: unsentMessages().length };
  }
}
