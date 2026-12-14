// The HTTP side of docs/EXTERNAL-RUNTIME.md: one function per endpoint Sanctum calls, and the SSE reader.
// Nothing here knows about threads in the app's database or the rooms; services/external/turn.ts does.
import { readFile } from 'node:fs/promises';
import { getSanctumConfig } from '../../config.js';
import { envFor, tenantLocal } from '../../tenancy/context.js';

export const API_MAJOR = '1';

/** A runtime error with the contract's error body, or a network failure (`status` 0). */
export class RuntimeError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryable: boolean) {
    super(message);
    this.name = 'RuntimeError';
  }
}

export interface Discovery { api: string[]; runtime: { name: string; version: string }; capabilities: string[] }
export interface Health { status: 'ok' | 'degraded' | 'down' | 'stopped'; detail?: string }
export interface RuntimeThread { id: string; title: string; createdAt: string; updatedAt: string }
export interface RuntimeMessage {
  id: string; role: 'person' | 'companion' | 'system'; text: string; createdAt: string;
  turnId?: string; partial?: boolean;
}
export type InputItem = { type: 'text'; text: string } | { type: 'file'; ref: string; name: string; mime: string };
export interface Page<T> { items: T[]; nextCursor: string | null }
export interface StreamEvent { event: string; id?: string; data: any }

function settings(): { url: string; token: string; tokenEnv: string; timeoutMs: number } {
  const ext = getSanctumConfig().agent.external;
  const tokenEnv = ext?.token_env || 'SANCTUM_RUNTIME_TOKEN';
  const token = envFor('the external runtime token')[tokenEnv] ?? '';
  return { url: (ext?.url ?? '').replace(/\/+$/, ''), token, tokenEnv, timeoutMs: (ext?.call_timeout_seconds || 60) * 1000 };
}

/** What is wrong with an external provider that was chosen, or null. The provider fails closed on it: no turn runs anywhere. */
export function configError(): string | null {
  const ext = getSanctumConfig().agent.external;
  const { url, token, tokenEnv } = settings();
  if (ext?.preview !== true) return 'agent.external.preview is not true: the external provider is in preview and must be turned on explicitly';
  if (!url) return 'agent.external.url is empty';
  if (!/^https?:\/\//.test(url)) return `agent.external.url must start with http:// or https:// (it is "${url}")`;
  if (!token) return `${tokenEnv} is not set in .env`;
  return null;
}

async function call(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<Response> {
  const bad = configError();
  if (bad) throw new RuntimeError(0, 'config_error', bad, false);
  const { url, token, timeoutMs } = settings();
  const headers = new Headers(init.headers);
  headers.set('Sanctum-Api', API_MAJOR);
  if (init.auth !== false) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    // A call that never answers would hold the turn queue: every call but a stream (which a stop ends) gives up (call_timeout_seconds).
    res = await fetch(url + path, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new RuntimeError(0, 'unreachable', `the runtime at ${url} did not answer (${(err as Error)?.message ?? err})`, true);
  }
  if (res.ok) return res;
  const body = await res.json().catch(() => null) as { error?: { code?: string; message?: string; retryable?: boolean } } | null;
  const e = body?.error;
  throw new RuntimeError(res.status, e?.code ?? `http_${res.status}`, e?.message ?? `the runtime answered ${res.status}`, e?.retryable ?? res.status >= 500);
}

const json = async <T>(path: string, init?: RequestInit & { auth?: boolean }): Promise<T> => (await call(path, init)).json() as Promise<T>;

// ── Discovery and health ───────────────────────────────────────────────────

/** The last good discovery, per tenant, so a turn does not ask every time. */
const discoveryLocal = tenantLocal<{ at: number; d: Discovery } | null>(() => null);
const DISCOVERY_TTL_MS = 60_000;

/** Discovery, then a health call that proves the token. Throws a RuntimeError whose message says which of
 *  wrong address, wrong token or incompatible it is. */
export async function discover(force = false): Promise<Discovery> {
  const hit = discoveryLocal.get();
  if (!force && hit && Date.now() - hit.at < DISCOVERY_TTL_MS) return hit.d;
  let d: Discovery;
  try {
    d = await json<Discovery>('/.well-known/sanctum-runtime', { auth: false });
  } catch (err) {
    if (err instanceof RuntimeError && err.status !== 0) throw new RuntimeError(err.status, 'wrong_address', `nothing at ${settings().url} speaks the Sanctum runtime contract (${err.message})`, false);
    throw err;
  }
  if (!Array.isArray(d?.api) || !d.api.includes(API_MAJOR)) {
    throw new RuntimeError(0, 'incompatible', `the runtime speaks API ${(d?.api ?? []).join(', ') || 'none'}; this Sanctum speaks ${API_MAJOR}`, false);
  }
  try {
    await health();
  } catch (err) {
    if (err instanceof RuntimeError && (err.status === 401 || err.status === 403)) throw new RuntimeError(err.status, 'wrong_token', `the runtime refused the token in ${getSanctumConfig().agent.external?.token_env || 'SANCTUM_RUNTIME_TOKEN'}`, false);
    throw err;
  }
  d = { ...d, capabilities: Array.isArray(d.capabilities) ? d.capabilities : [] };
  discoveryLocal.set({ at: Date.now(), d });
  return d;
}

export const health = (): Promise<Health> => json<Health>('/v1/health');

// ── Threads ────────────────────────────────────────────────────────────────

const page = (limit: number, cursor?: string | null) => `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
export const listThreads = (cursor?: string | null, limit = 50) => json<Page<RuntimeThread>>(`/v1/threads${page(limit, cursor)}`);
export const createThread = (title: string) => json<RuntimeThread>('/v1/threads', { method: 'POST', body: JSON.stringify({ title }) });
export const renameThread = (id: string, title: string) => json<RuntimeThread>(`/v1/threads/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ title }) });
export const listMessages = (threadId: string, cursor?: string | null, limit = 50) =>
  json<Page<RuntimeMessage>>(`/v1/threads/${encodeURIComponent(threadId)}/messages${page(limit, cursor)}`);

// ── Attachments ────────────────────────────────────────────────────────────

export async function uploadAttachment(path: string, name: string, mime: string): Promise<{ ref: string; name: string; mime: string }> {
  const form = new FormData();
  form.append('file', new Blob([await readFile(path)], { type: mime }), name);
  return json('/v1/attachments', { method: 'POST', body: form });
}

// ── Turns ──────────────────────────────────────────────────────────────────

export const startTurn = (threadId: string, body: { turnId: string; kind: 'chat' | 'wake'; input: InputItem[]; envelope: Record<string, unknown> }) =>
  json<{ turnId: string; status: string }>(`/v1/threads/${encodeURIComponent(threadId)}/turns`, { method: 'POST', body: JSON.stringify(body) });

/** Steering (`steer`): `inputId` is in the same id space as turn ids, so a repeat is the same input. */
export const steerTurn = (turnId: string, body: { inputId: string; input: InputItem[]; envelope: Record<string, unknown> }) =>
  json<{ inputId: string; status: 'queued' | 'delivered' }>(`/v1/turns/${encodeURIComponent(turnId)}/input`, { method: 'POST', body: JSON.stringify(body) });

export const cancelTurn = (turnId: string) => call(`/v1/turns/${encodeURIComponent(turnId)}/cancel`, { method: 'POST' }).then(() => undefined);

/** The turn's events as they arrive. Ends when the server closes the stream; throws on a dropped connection. */
export async function* streamTurn(turnId: string, signal: AbortSignal, lastEventId?: string): AsyncGenerator<StreamEvent> {
  const res = await call(`/v1/turns/${encodeURIComponent(turnId)}/stream`, { signal, headers: lastEventId ? { 'Last-Event-ID': lastEventId } : {} });
  yield* readSse(res.body!);
}

/** The runtime's own events (`events`), from just after `lastEventId` when given. */
export async function* streamEvents(signal: AbortSignal, lastEventId?: string): AsyncGenerator<StreamEvent> {
  const res = await call('/v1/events', { signal, headers: lastEventId ? { 'Last-Event-ID': lastEventId } : {} });
  yield* readSse(res.body!);
}

/** Server-Sent Events: blocks split by a blank line, `event:` / `id:` / `data:` fields; `data` is one JSON object. */
async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  let buf = '';
  const decoder = new TextDecoder();
  for await (const bytes of body as unknown as AsyncIterable<Uint8Array>) {
    // A CR at the very end may be half of a CRLF that the next chunk completes: it waits.
    buf = (buf + decoder.decode(bytes, { stream: true })).replace(/\r\n|\r(?!$)/g, '\n');
    let end: number;
    while ((end = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, end);
      buf = buf.slice(end + 2);
      let event = 'message', id: string | undefined, data = '';
      for (const line of block.split('\n')) {
        const i = line.indexOf(':');
        if (i <= 0) continue; // a comment (keep-alive) or a bare field
        const field = line.slice(0, i), value = line.slice(i + 1).replace(/^ /, '');
        if (field === 'event') event = value;
        else if (field === 'id') id = value;
        else if (field === 'data') data += (data ? '\n' : '') + value;
      }
      if (!data) continue;
      let parsed: unknown;
      try { parsed = JSON.parse(data); } catch { continue; } // a malformed event is skipped, not fatal
      yield { event, id, data: parsed };
    }
  }
}
