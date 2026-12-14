// The external provider's turn (docs/EXTERNAL-RUNTIME.md). AgentService hands a turn here before anything of its own
// runs: no identity, frame, context, recall, rolling history, memory ingestion, hooks or plugins. The runtime owns the
// conversation; this file keeps the app's display cache (threads and messages in the app's database) in step with it and
// paints the turn in the rooms with the same socket messages every other provider uses.
import { randomUUID } from 'node:crypto';
import { getSanctumConfig, activeProviderName } from '../../config.js';
import { createMessage, createThread as createLocalThread, getConfig, getDb, getMessage, getThread, setConfig, threadToSummary } from '../db.js';
import { getFile } from '../files.js';
import { registry } from '../ws.js';
import { postSystemLine } from '../system-line.js';
import { bindCurrentTenant, tenantLocal } from '../../tenancy/context.js';
import { startEvents, stopEvents, lastHealth } from './events.js';
import { buildSegments, liveAgent, AgentTurnError, type AgentImageInput, type HoldOptions } from '../agent.js';
import type { ToolInsertion } from '../hooks.js';
import type { Message } from '@sanctum/shared';
import {
  RuntimeError, discover, health, cancelTurn, createThread, renameThread, listThreads, listMessages, startTurn, streamTurn, steerTurn,
  uploadAttachment, type InputItem, type RuntimeMessage, type RuntimeThread,
} from './client.js';

export type Platform = 'web' | 'discord' | 'telegram' | 'api';
export interface RuntimeUsage { inputTokens?: number; outputTokens?: number; contextTokens?: number; contextLimit?: number }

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
  /** Called with what the runtime says the turn used, and the model it named. */
  onUsage?: (usage: RuntimeUsage, model: string) => void;
}

/** A stream that dropped: resume attempts (with `resume`), or history checks (without). */
const RECOVERY_TRIES = 5;
const RECOVERY_WAIT_MS = 2_000;

// ── Thread mapping ─────────────────────────────────────────────────────────
// The runtime makes thread ids. One pair of keys links a display thread to its runtime thread, both ways.

const runtimeKey = (local: string) => `external.thread.${local}`;
const localKey = (runtime: string) => `external.local.${runtime}`;

export const localThreadOf = (runtime: string): string | null => {
  const local = getConfig(localKey(runtime));
  return local && getThread(local) ? local : null;
};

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
  registry.broadcast({ type: 'message_updated', message: getMessage(messageId)! }); // every open surface sees unsent, queued, delivered
}

/** A steering input reached the model. Idempotent: delivered stays delivered, and nothing is ever sent again for it. */
export function markDelivered(inputId: string): void {
  const ext = (getMessage(inputId)?.metadata as any)?.external;
  if (ext?.steer && ext.steer !== 'delivered') setExternalMeta(inputId, { ...ext, steer: 'delivered' });
}

/** Is this runtime message already in the display copy? A person's message by the id the app sent it under (its turnId,
 *  or the inputId of a steer: one id space), anything by the runtime's message id, a reply by its turn. */
function cached(local: string, m: RuntimeMessage): boolean {
  if (m.role === 'person' && m.turnId && getMessage(m.turnId)) return true;
  const row = getDb().prepare(`SELECT 1 FROM messages WHERE thread_id = ? AND (json_extract(metadata, '$.external.id') = ?
    OR (role = 'companion' AND ? IS NOT NULL AND json_extract(metadata, '$.external.turnId') = ?)) LIMIT 1`)
    .get(local, m.id, m.turnId ?? null, m.turnId ?? null);
  return !!row;
}

/** The display thread for a runtime thread: made when new, renamed when its title changed. Every open surface hears it. */
export function upsertLocalThread(t: Pick<RuntimeThread, 'id' | 'title' | 'createdAt'>): string {
  const local = localThreadOf(t.id);
  if (!local) {
    const thread = createLocalThread({ name: t.title || 'Conversation', type: 'named', createdAt: t.createdAt || new Date().toISOString() });
    link(thread.id, t.id);
    registry.broadcast({ type: 'thread_created', thread });
    return thread.id;
  }
  if (t.title && getThread(local)!.name !== t.title) {
    getDb().prepare('UPDATE threads SET name = ? WHERE id = ?').run(t.title, local);
    registry.broadcast({ type: 'thread_updated', thread: threadToSummary(getThread(local)!) });
  }
  return local;
}

/** Add a runtime message to the display copy unless it is there already. Returns it when it was added. */
export function cacheRuntimeMessage(local: string, m: RuntimeMessage) {
  if (!m.text?.trim() || cached(local, m)) return null; // an empty reply row only marks a turn that ended with no words
  const message = createMessage({
    id: randomUUID(), threadId: local, role: m.role === 'person' ? 'user' : m.role, content: m.text,
    metadata: { external: { id: m.id, ...(m.turnId ? { turnId: m.turnId } : {}), ...(m.partial ? { partial: true } : {}) } },
    createdAt: m.createdAt,
  });
  registry.broadcast({ type: 'message', message });
  return message;
}

/** Bring the runtime's threads, and the newest messages of each that changed, into the display cache. */
export async function syncThreads(): Promise<void> {
  let cursor: string | null = null;
  for (let pages = 0; pages < 5; pages++) {
    const p = await listThreads(cursor);
    for (const t of p.items) {
      const local = upsertLocalThread(t);
      if (getConfig(`external.synced.${t.id}`) === t.updatedAt) continue;
      const msgs = await listMessages(t.id);
      for (const m of [...msgs.items].reverse()) cacheRuntimeMessage(local, m);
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

/** How a waiting message is sent again, by the surface it came from. The app's own is built in; Telegram and Discord register
 *  theirs when they start, so the reply goes back to the conversation the message came from. A surface that is not running
 *  leaves its messages waiting. */
export type Redeliver = (m: Message, images: AgentImageInput[] | undefined) => Promise<void>;
const redeliveryLocal = tenantLocal<Map<string, Redeliver>>(() => new Map());
export function registerRedelivery(platform: Platform, fn: Redeliver): void {
  redeliveryLocal.get().set(platform, fn);
  // A surface that starts after the runtime answered: what waited for it goes now.
  if (activeProviderName() === 'external' && unsentMessages().length) void resendUnsent().catch(() => {});
}

const resendInApp: Redeliver = async (m, images) => {
  const thread = getThread(m.thread_id)!;
  await liveAgent()?.processMessage(thread.id, m.content, { name: thread.name, type: thread.type }, { platform: 'web', messageId: m.id, ...(images?.length ? { images } : {}) });
};

export async function resendUnsent(): Promise<void> {
  for (const id of unsentMessages()) {
    const m = getMessage(id);
    if (!m || !getThread(m.thread_id) || (m.metadata as any)?.external?.unsent !== true) continue; // another pass took it
    const send = m.platform === 'web' || m.platform === 'api' ? resendInApp : redeliveryLocal.get().get(m.platform);
    if (!send) continue;
    setExternalMeta(m.id, null);
    const meta = (m.metadata ?? {}) as Record<string, any>;
    const images = Array.isArray(meta.attachments) ? meta.attachments.map((a: any) => ({ fileId: a.fileId, filename: a.filename, contentType: a.contentType })) : undefined;
    await send(m, images).catch(err => console.warn(`[external] resend of ${m.id} failed: ${err.message}`));
  }
}

function notSent(t: ExternalTurn, turnId: string, err: unknown): string {
  const e = err instanceof RuntimeError ? err : new RuntimeError(0, 'unreachable', String((err as Error)?.message ?? err), true);
  console.warn(`[external] turn ${turnId} not sent: ${e.code}: ${e.message}`);
  if (t.kind === 'wake') return '';
  if (t.messageId && (e.retryable || e.code === 'config_error')) {
    // Kept, marked unsent, sent again under the same id: when the runtime answers, or (a configuration error) at the
    // next start once the configuration is put right. A held turn (Discord) gets no reply now: its reply goes later.
    setExternalMeta(t.messageId, { turnId, unsent: true });
    if (e.code === 'config_error') {
      postSystemLine(t.threadId, `not sent: the external runtime is not configured (${e.message}). It is kept and goes once that is fixed and the app restarts.`, 'brain_notice', { external: 'config_error' }, { registry });
    } else {
      postSystemLine(t.threadId, 'not sent yet: the runtime did not answer. It goes as soon as it does.', 'brain_notice', { external: 'unsent' }, { registry });
      scheduleResend();
    }
  } else if (t.hold) {
    throw new AgentTurnError(e.code === 'unreachable' ? 'runtime_unreachable' : 'runtime_refused');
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

/** The envelope: who, where, when, and the voice tone the person's message carried (kept on the message, so a resend has it). */
function envelopeFor(kind: 'chat' | 'wake', platform: Platform, messageId?: string): Record<string, unknown> {
  const prosody = messageId ? (getMessage(messageId)?.metadata as any)?.prosody : undefined;
  return {
    sender: kind === 'wake' ? 'system' : 'person',
    channel: CHANNEL[platform],
    sentAt: new Date().toISOString(),
    timezone: getSanctumConfig().identity.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    ...(prosody && typeof prosody === 'object' && Object.keys(prosody).length ? { tone: prosody } : {}),
  };
}

/** The turn being streamed now, per tenant: steering goes into it, and the live events leave its reply to the stream. */
const activeLocal = tenantLocal<{ threadId: string; turnId: string; platform: Platform } | null>(() => null);
export const isStreamingTurn = (turnId: string): boolean => activeLocal.get()?.turnId === turnId;

/** A message sent into a thread while its turn runs, from the same surface, goes into that turn when the runtime steers
 *  (`steer`). Returns false when it should be a turn of its own instead (no steering, another thread, or the turn ended
 *  first): it is then sent under the same id, which the runtime treats as the same input. */
export async function steerExternal(o: { threadId: string; messageId: string; content: string; images?: AgentImageInput[]; platform: Platform }): Promise<boolean> {
  const active = activeLocal.get();
  if (!active || active.threadId !== o.threadId || active.platform !== o.platform) return false;
  let capabilities: string[];
  try { capabilities = (await discover()).capabilities; } catch { return false; }
  if (!capabilities.includes('steer')) return false;
  const t = { ...o, kind: 'chat' as const, signal: new AbortController().signal };
  try {
    const r = await steerTurn(active.turnId, { inputId: o.messageId, input: await inputFor(t, capabilities), envelope: envelopeFor('chat', o.platform, o.messageId) });
    const ext = (getMessage(o.messageId)?.metadata as any)?.external;
    if (ext?.steer !== 'delivered') setExternalMeta(o.messageId, { inputId: o.messageId, turnId: active.turnId, steer: r.status === 'delivered' ? 'delivered' : 'queued' });
    return true;
  } catch (err) {
    if (err instanceof RuntimeError && err.code === 'turn_ended') return false;
    notSent(t, o.messageId, err);
    return true;
  }
}

export async function runExternalTurn(t: ExternalTurn): Promise<string> {
  const turnId = t.messageId ?? randomUUID();
  let runtimeThread: string;
  let capabilities: string[];
  try {
    capabilities = (await discover()).capabilities;
    // One scheduler per companion: a runtime with autonomy schedules itself, and the app's check-ins stand down.
    if (t.kind === 'wake' && capabilities.includes('autonomy')) return '';
    runtimeThread = await runtimeThreadFor(t.threadId);
    await startTurn(runtimeThread, { turnId, kind: t.kind, input: await inputFor(t, capabilities), envelope: envelopeFor(t.kind, t.platform, t.messageId) });
  } catch (err) {
    return notSent(t, turnId, err);
  }

  const streamMsgId = randomUUID();
  const show = !t.hold;
  activeLocal.set({ threadId: t.threadId, turnId, platform: t.platform });
  let model = '';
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
      case 'turn.started':
        model = typeof d.model === 'string' ? d.model : '';
        break;
      case 'usage':
        t.onUsage?.(d, model);
        break;
      case 'input.delivered':
        markDelivered(String(d.inputId));
        break;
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
    graceTimer = setTimeout(() => streamAc.abort(), (getSanctumConfig().agent.external?.cancel_grace_seconds ?? 10) * 1000);
  };
  if (t.signal.aborted) onStop(); else t.signal.addEventListener('abort', onStop, { once: true });

  let reopen = capabilities.includes('resume'); // until the runtime says the live turn is gone (410): then history
  let lastId: string | undefined;
  try {
    for (let attempt = 0; !end && attempt <= RECOVERY_TRIES && !streamAc.signal.aborted; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, RECOVERY_WAIT_MS));
      if (attempt === 0 || reopen) {
        // Without resume a stream is never reopened: the events would replay onto what is already shown.
        try {
          for await (const ev of streamTurn(turnId, streamAc.signal, attempt > 0 ? lastId : undefined)) {
            if (ev.id) lastId = ev.id;
            handle(ev.event, ev.data);
            if (end) break;
          }
        } catch (err) {
          if (streamAc.signal.aborted) break;
          if (err instanceof RuntimeError && err.status === 410) reopen = false;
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
    if (activeLocal.get()?.turnId === turnId) activeLocal.set(null);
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
    if (d.capabilities.includes('events')) startEvents();
  } catch (err) {
    const config = err instanceof RuntimeError && err.code === 'config_error';
    (config ? console.error : console.warn)(`[external] ${(err as Error).message}`);
    if (!config && unsentMessages().length) scheduleResend(); // a configuration error waits for the fix and a restart
  }
}

/** On shutdown: close the events stream and drop the retry timer. */
export function stopExternalProvider(): void {
  stopEvents();
  const st = retryLocal.get();
  if (st.timer) clearTimeout(st.timer);
  st.timer = null;
}

/** What the settings and doctor show. */
export async function externalStatus(): Promise<Record<string, unknown>> {
  if (activeProviderName() !== 'external') return { provider: activeProviderName() };
  try {
    const d = await discover(true);
    return { provider: 'external', state: (await health()).status, runtime: d.runtime, capabilities: d.capabilities, unsent: unsentMessages().length, events: lastHealth() };
  } catch (err) {
    return { provider: 'external', state: err instanceof RuntimeError ? err.code : 'unreachable', error: (err as Error).message, unsent: unsentMessages().length };
  }
}
