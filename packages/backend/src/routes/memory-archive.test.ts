// Removing a message or a thread archives the Revien node of the turn (soft-invalidate), never deletes; a Revien that is down
// never stops the removal, and the archive goes out on the next successful Revien call.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const h = vi.hoisted(() => ({ down: false, calls: [] as Array<{ url: string; method: string; body: any }> }));

vi.mock('../services/embeddings.js', () => ({ embed: vi.fn().mockResolvedValue(new Float32Array(384)), vectorToBuffer: vi.fn().mockReturnValue(Buffer.alloc(384 * 4)) }));
vi.mock('../services/vector-cache.js', () => ({ cacheEmbedding: vi.fn(), removeEmbedding: vi.fn() }));
vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  const cfg = {
    identity: { companion_name: 'Echo', user_name: 'Sam', timezone: 'UTC' },
    agent: { cwd: '/tmp' },
    revien: { enabled: true, url: 'http://revien.test', recall_limit: 6, timeout_ms: 500 },
    hooks: { safe_write_prefixes: [], workspace_root: '', vault_path: '', extra_write_paths: [] },
    integrations: {}, server: {},
  };
  return { ...actual, getSanctumConfig: () => cfg };
});
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() };
});

import router from './api.js';
import { initDb, getDb, createThread, createMessage } from '../services/db.js';
import { recordTurn, flushPendingArchives, _resetTurnState } from '../services/revien-turns.js';
import { ingestTurn } from '../services/revien.js';
import { cascadeTuning } from '../services/revien-cascade.js';

let server: Server;
let base = '';
const realFetch = globalThis.fetch;
const processMessage = vi.fn(async () => 'ok');
const app = express();
app.use(express.json());
app.locals.agentService = { processMessage };
app.use('/api', router);

beforeAll(async () => {
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });
beforeEach(() => {
  h.down = false; h.calls = []; processMessage.mockClear(); _resetTurnState(); cascadeTuning.paceMs = 0;
  initDb(':memory:');
  vi.stubGlobal('fetch', async (url: any, init?: any) => {
    const u = String(url);
    if (!u.startsWith('http://revien.test')) return realFetch(url, init);
    if ((init?.method ?? 'GET') === 'GET') return { ok: false, status: 404, json: async () => ({}) } as any; // the cascade's read: not counted here
    h.calls.push({ url: u, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : undefined });
    if (h.down) throw new Error('ECONNREFUSED');
    return { ok: true, status: 200, json: async () => ({ status: 'invalidated' }) } as any;
  });
});
afterEach(() => { vi.stubGlobal('fetch', realFetch); });

function seed() {
  createThread({ id: 't1', name: 'Talk', type: 'named', createdAt: new Date().toISOString() });
  const mk = (id: string, role: 'user' | 'companion', content: string) => createMessage({ id, threadId: 't1', role, content, contentType: 'text', createdAt: new Date().toISOString() });
  mk('u1', 'user', 'hi Echo'); mk('c1', 'companion', 'hello Sam');
  mk('u2', 'user', 'the lighthouse'); mk('c2', 'companion', 'what about it');
  recordTurn({ nodeId: 'node-1', threadId: 't1', userMessageId: 'u1', companionMessageId: 'c1' });
  recordTurn({ nodeId: 'node-2', threadId: 't1', userMessageId: 'u2', companionMessageId: 'c2' });
}
const tick = () => new Promise((r) => setTimeout(r, 30));
const archived = () => (getDb().prepare('SELECT node_id FROM revien_turns WHERE archived_at IS NOT NULL ORDER BY node_id').all() as any[]).map((r) => r.node_id);

describe('archive, never delete', () => {
  it('deleting a message archives the one turn node that holds it, by either of its messages', async () => {
    seed();
    expect((await fetch(`${base}/messages/c1`, { method: 'DELETE' })).status).toBe(200);
    await tick();
    expect(h.calls).toEqual([{ url: 'http://revien.test/v1/nodes/node-1/invalidate', method: 'POST', body: { reason: 'removed in Sanctum', construct_id: 'sanctum' } }]);
    expect(archived()).toEqual(['node-1']);
    await fetch(`${base}/messages/u2`, { method: 'DELETE' });
    await tick();
    expect(h.calls.map((c) => c.url)).toEqual(['http://revien.test/v1/nodes/node-1/invalidate', 'http://revien.test/v1/nodes/node-2/invalidate']);
  });

  it('deleting a thread archives every node of the thread', async () => {
    seed();
    expect((await fetch(`${base}/threads/t1`, { method: 'DELETE' })).status).toBe(200);
    await tick();
    expect(h.calls.map((c) => c.url).sort()).toEqual(['http://revien.test/v1/nodes/node-1/invalidate', 'http://revien.test/v1/nodes/node-2/invalidate']);
    expect(archived()).toEqual(['node-1', 'node-2']);
  });

  it('regenerating archives the replaced reply\'s node and re-runs the turn on the same user message', async () => {
    seed();
    expect((await fetch(`${base}/messages/c2/regenerate`, { method: 'POST' })).status).toBe(200);
    await tick();
    expect(h.calls.map((c) => c.url)).toEqual(['http://revien.test/v1/nodes/node-2/invalidate']);
    expect(processMessage).toHaveBeenCalledWith('t1', 'the lighthouse', expect.anything(), { platform: 'web', userMessageId: 'u2' });
  });

  it('regenerating also archives the nodes of trailing messages the helper removes with the reply, never the trigger\'s earlier turns', async () => {
    seed();
    expect((await fetch(`${base}/messages/c1/regenerate`, { method: 'POST' })).status).toBe(200);
    await tick();
    expect(h.calls.map((c) => c.url).sort()).toEqual(['http://revien.test/v1/nodes/node-1/invalidate', 'http://revien.test/v1/nodes/node-2/invalidate']);
  });

  it('never calls a delete or forget route', async () => {
    seed();
    await fetch(`${base}/messages/c1`, { method: 'DELETE' });
    await fetch(`${base}/threads/t1`, { method: 'DELETE' });
    await tick();
    expect(h.calls.length).toBeGreaterThan(0);
    for (const c of h.calls) { expect(c.method).toBe('POST'); expect(c.url).toMatch(/\/v1\/nodes\/[^/]+\/invalidate$/); expect(c.url).not.toMatch(/forget|delete/); }
  });

  it('with Revien down the removal still succeeds, and the archive is sent on the next successful call', async () => {
    seed();
    h.down = true;
    const r = await fetch(`${base}/messages/c1`, { method: 'DELETE' });
    expect(r.status).toBe(200);
    await tick();
    expect(archived()).toEqual([]);
    const pending = getDb().prepare('SELECT node_id FROM revien_turns WHERE archive_requested_at IS NOT NULL AND archived_at IS NULL').all() as any[];
    expect(pending.map((p) => p.node_id)).toEqual(['node-1']);
    h.down = false; h.calls = [];
    await flushPendingArchives();
    expect(h.calls.map((c) => c.url)).toEqual(['http://revien.test/v1/nodes/node-1/invalidate']);
    expect(archived()).toEqual(['node-1']);
  });

  it('a node Revien no longer has (404) counts as done', async () => {
    seed();
    vi.stubGlobal('fetch', async (url: any, init?: any) => String(url).startsWith('http://revien.test') ? ({ ok: false, status: 404, json: async () => ({}) } as any) : realFetch(url, init));
    await fetch(`${base}/messages/c1`, { method: 'DELETE' });
    await tick();
    expect(archived()).toEqual(['node-1']);
  });
});

describe('a removal while the turn\'s ingest is still in flight', () => {
  const gate = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); return { p, open }; };
  const stubWithIngest = (g: Promise<void>, nodeId = 'late-node') => vi.stubGlobal('fetch', async (url: any, init?: any) => {
    const u = String(url);
    if (!u.startsWith('http://revien.test')) return realFetch(url, init);
    if ((init?.method ?? 'GET') === 'GET') return { ok: false, status: 404, json: async () => ({}) } as any;
    h.calls.push({ url: u, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : undefined });
    if (u.endsWith('/v1/ingest')) { await g; return { ok: true, status: 200, json: async () => ({ context_node_id: nodeId }) } as any; }
    return { ok: true, status: 200, json: async () => ({ status: 'invalidated' }) } as any;
  });
  const turn = () => ingestTurn({ threadId: 't1', user: 'hi Echo', assistant: 'hello Sam', userMessageId: 'u1', companionMessageId: 'c1' });

  it('delete, then the ingest returns: the node is archived on arrival', async () => {
    seed();
    const g = gate(); stubWithIngest(g.p);
    const pending = turn();
    await fetch(`${base}/messages/c1`, { method: 'DELETE' });
    g.open(); await pending; await tick();
    expect(h.calls.map((c) => c.url)).toContain('http://revien.test/v1/nodes/late-node/invalidate');
    expect(archived()).toContain('late-node');
  });

  it('regenerate, then the ingest returns: the old reply\'s node is archived on arrival', async () => {
    seed();
    const g = gate(); stubWithIngest(g.p);
    const pending = turn();
    await fetch(`${base}/messages/c1/regenerate`, { method: 'POST' });
    g.open(); await pending; await tick();
    expect(archived()).toContain('late-node');
  });

  it('a thread deleted meanwhile archives it too, and a turn nobody removed is left alone', async () => {
    seed();
    const g = gate(); stubWithIngest(g.p);
    const pending = turn();
    await fetch(`${base}/threads/t1`, { method: 'DELETE' });
    g.open(); await pending; await tick();
    expect(archived()).toContain('late-node');
    const g2 = gate(); g2.open(); stubWithIngest(g2.p, 'other-node');
    await ingestTurn({ threadId: 't9', user: 'a', assistant: 'b', userMessageId: 'ux', companionMessageId: 'cx' });
    await tick();
    expect(archived()).not.toContain('other-node');
    expect(getDb().prepare("SELECT archived_at FROM revien_turns WHERE thread_id = 't9'").all()).toEqual([{ archived_at: null }]);
  });
});

describe('the archive queue', () => {
  it('a request that arrives while a flush runs goes out in that flush, not five minutes later', async () => {
    seed();
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    vi.stubGlobal('fetch', async (url: any, init?: any) => {
      const u = String(url);
      if ((init?.method ?? 'GET') === 'GET') return { ok: false, status: 404, json: async () => ({}) } as any;
      h.calls.push({ url: u, method: 'POST', body: undefined });
      if (u.includes('node-1')) await slow;
      return { ok: true, status: 200, json: async () => ({}) } as any;
    });
    await fetch(`${base}/messages/c1`, { method: 'DELETE' }).catch(() => {});
    getDb().prepare('UPDATE revien_turns SET archive_requested_at = NULL, archived_at = NULL').run();
    const { archiveTurnsForMessages } = await import('../services/revien-turns.js');
    archiveTurnsForMessages(['c1']);           // starts a flush that waits on node-1
    await tick();
    archiveTurnsForMessages(['c2']);           // arrives mid-run
    release(); await tick(); await tick();
    expect(archived()).toEqual(['node-1', 'node-2']);
  });

  it('one node Revien refuses does not hold up the ones behind it, and it stays pending', async () => {
    seed();
    vi.stubGlobal('fetch', async (url: any, init?: any) => (init?.method ?? 'GET') === 'GET' ? ({ ok: false, status: 404, json: async () => ({}) } as any) : String(url).includes('node-1') ? ({ ok: false, status: 500, json: async () => ({}) } as any) : ({ ok: true, status: 200, json: async () => ({}) } as any));
    const { archiveTurnsForThread } = await import('../services/revien-turns.js');
    archiveTurnsForThread('t1');
    await tick(); await tick();
    expect(archived()).toEqual(['node-2']);
    expect((getDb().prepare('SELECT node_id FROM revien_turns WHERE archive_requested_at IS NOT NULL AND archived_at IS NULL').all() as any[]).map((r) => r.node_id)).toEqual(['node-1']);
  });

  it('a 401 stops the queue (no retry timer) until the status changes', async () => {
    seed();
    let calls = 0;
    vi.stubGlobal('fetch', async () => { calls++; return { ok: false, status: 401, json: async () => ({}) } as any; });
    const { archiveTurnsForThread, flushPendingArchives, resumeArchives } = await import('../services/revien-turns.js');
    archiveTurnsForThread('t1');
    await tick();
    expect(calls).toBe(1);               // stopped at the refusal
    await flushPendingArchives();
    expect(calls).toBe(1);               // and stays stopped
    vi.stubGlobal('fetch', async (_u: any, init?: any) => ((init?.method ?? 'GET') === 'GET' ? ({ ok: false, status: 404, json: async () => ({}) } as any) : ({ ok: true, status: 200, json: async () => ({}) } as any)));
    resumeArchives(); await tick(); await tick();
    expect(archived()).toEqual(['node-1', 'node-2']);
  });
});
