// Archiving a turn also archives what Revien learned ONLY from it, over a fake Revien graph.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let cfg: any;
vi.mock('../config.js', () => ({ getSanctumConfig: () => cfg, PROJECT_ROOT: '/tmp/test' }));
vi.mock('./embeddings.js', () => ({ embed: vi.fn().mockResolvedValue(new Float32Array(384)), vectorToBuffer: vi.fn().mockReturnValue(Buffer.alloc(384 * 4)) }));
vi.mock('./vector-cache.js', () => ({ cacheEmbedding: vi.fn(), removeEmbedding: vi.fn() }));
vi.mock('./local-recall.js', () => ({ localRecall: async () => '' }));

import { initDb, getDb } from './db.js';
import { recordTurn, archiveTurnsForMessages, flushPendingArchives, _resetTurnState } from './revien-turns.js';
import { cascadedNodes, cascadeTuning } from './revien-cascade.js';
import { recordScratch } from './memory-scratch.js';

interface N { node_type: string; pinned?: boolean; source_type?: string; origin_runtime?: string | null; origin_source?: string | null; metadata?: any; invalidated_at?: string | null }
const g = { nodes: new Map<string, N>(), edges: [] as Array<{ s: string; t: string; type: string }>, calls: [] as Array<{ method: string; path: string }>, down: false, failAfter: -1 };

const conv = (type: string, extra: Partial<N> = {}): N => ({ node_type: type, source_type: 'extracted', origin_runtime: 'api', origin_source: 'live', ...extra });
const add = (id: string, n: N) => g.nodes.set(id, { invalidated_at: null, pinned: false, metadata: {}, ...n });
const link = (node: string, ctx: string, type = 'mentioned_by') => g.edges.push({ s: node, t: ctx, type });

function detail(id: string) {
  const n = g.nodes.get(id)!;
  const es = g.edges.filter((e) => e.s === id || e.t === id);
  return {
    node: { node_id: id, ...n },
    edges: es.map((e) => ({ source_node_id: e.s, target_node_id: e.t, edge_type: e.type, invalidated_at: null })),
    connected_nodes: es.map((e) => (e.s === id ? e.t : e.s)).filter((o) => g.nodes.has(o)).map((o) => ({ node_id: o, node_type: g.nodes.get(o)!.node_type })),
  };
}

const fake = async (url: any, init?: any) => {
  const u = new URL(String(url));
  const method = init?.method ?? 'GET';
  g.calls.push({ method, path: u.pathname });
  if (g.down) throw new Error('ECONNREFUSED');
  const inv = u.pathname.match(/^\/v1\/nodes\/([^/]+)\/invalidate$/);
  if (inv && method === 'POST') {
    if (g.failAfter === 0) throw new Error('ECONNREFUSED');
    if (g.failAfter > 0) g.failAfter--;
    const n = g.nodes.get(decodeURIComponent(inv[1]));
    if (!n) return { ok: false, status: 404, json: async () => ({}) } as any;
    n.invalidated_at ??= 'now';
    return { ok: true, status: 200, json: async () => ({ status: 'invalidated' }) } as any;
  }
  const get = u.pathname.match(/^\/v1\/nodes\/([^/]+)$/);
  if (get && method === 'GET') {
    const id = decodeURIComponent(get[1]);
    return g.nodes.has(id) ? ({ ok: true, status: 200, json: async () => detail(id) } as any) : ({ ok: false, status: 404, json: async () => ({}) } as any);
  }
  return { ok: false, status: 500, json: async () => ({}) } as any;
};

const live = (id: string) => !g.nodes.get(id)!.invalidated_at;
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 5)); };

beforeEach(() => {
  cfg = { revien: { enabled: true, url: 'http://revien.test', recall_limit: 6, timeout_ms: 500 }, identity: {} };
  initDb(':memory:');
  _resetTurnState();
  cascadeTuning.paceMs = 0; cascadeTuning.readsPerRun = 60; cascadeTuning.continueMs = 5;
  g.nodes.clear(); g.edges = []; g.calls = []; g.down = false; g.failAfter = -1;
  vi.stubGlobal('fetch', fake);
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // two turns, A and B, each with a context node; "only-a" is learned only from A, "shared" from both
  add('ctxA', { node_type: 'context', source_type: 'extracted', origin_runtime: 'api', origin_source: 'live' });
  add('ctxB', { node_type: 'context', source_type: 'extracted', origin_runtime: 'api', origin_source: 'live' });
  add('only-a', conv('fact')); link('only-a', 'ctxA', 'related_to');
  add('shared', conv('entity')); link('shared', 'ctxA'); link('shared', 'ctxB');
  add('only-b', conv('topic')); link('only-b', 'ctxB', 'related_to');
  recordTurn({ nodeId: 'ctxA', threadId: 't1', userMessageId: 'uA', companionMessageId: 'cA' });
  recordTurn({ nodeId: 'ctxB', threadId: 't1', userMessageId: 'uB', companionMessageId: 'cB' });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('what an archive reaches', () => {
  it('invalidates a fact learned only from the removed turn, keeps one a live turn also holds, and records exactly what it did', async () => {
    archiveTurnsForMessages(['uA']);
    await settle();
    expect(live('ctxA')).toBe(false);
    expect(live('only-a')).toBe(false);
    expect(live('shared')).toBe(true);
    expect(live('only-b')).toBe(true);
    expect(live('ctxB')).toBe(true);
    expect(cascadedNodes('ctxA')).toEqual(['only-a']);
    expect(getDb().prepare("SELECT node_id, action, reason FROM revien_cascade WHERE turn_node_id = 'ctxA' ORDER BY node_id").all()).toEqual([
      { node_id: 'only-a', action: 'invalidated', reason: 'only_this_turn' },
      { node_id: 'shared', action: 'kept', reason: 'held_by_live_turn' },
    ]);
  });

  it.each([['A then B', ['uA', 'uB']], ['B then A', ['uB', 'uA']]])('the shared node goes only after both holders are archived (%s)', async (_n, order) => {
    archiveTurnsForMessages([order[0]]);
    await settle();
    expect(live('shared')).toBe(true);           // the other holder is still live
    archiveTurnsForMessages([order[1]]);
    await settle();
    expect(live('shared')).toBe(false);
    expect(['only-a', 'only-b', 'shared'].every((id) => !live(id))).toBe(true);
    expect(cascadedNodes(order[1] === 'uA' ? 'ctxA' : 'ctxB')).toContain('shared');
  });

  it('both holders archived in one run also reach the shared node', async () => {
    archiveTurnsForMessages(['uA', 'uB']);
    await settle();
    expect(live('shared')).toBe(false);
  });

  it('never touches a pinned, curated, skill, vault or non-conversation node, or one with no conversation origin', async () => {
    add('pinned', conv('fact', { pinned: true })); link('pinned', 'ctxA', 'related_to');
    add('curated', conv('entity', { metadata: { curated: true } })); link('curated', 'ctxA');
    add('skill', conv('skill')); link('skill', 'ctxA', 'related_to');
    add('vault', conv('entity', { origin_runtime: 'obsidian', origin_source: 'vault' })); link('vault', 'ctxA');
    add('unknown-origin', conv('fact', { origin_runtime: null, origin_source: null })); link('unknown-origin', 'ctxA', 'related_to');
    add('derived', conv('fact', { source_type: 'derived' })); link('derived', 'ctxA', 'related_to');
    archiveTurnsForMessages(['uA']);
    await settle();
    for (const id of ['pinned', 'curated', 'skill', 'vault', 'unknown-origin', 'derived']) expect(live(id)).toBe(true);
    expect(live('only-a')).toBe(false);
  });

  it('a node whose other holder is already invalid or gone counts as learned only from this turn', async () => {
    g.nodes.get('ctxB')!.invalidated_at = 'earlier';
    add('gone-holder', conv('fact')); link('gone-holder', 'ctxA', 'related_to'); link('gone-holder', 'ctxGone', 'related_to'); // ctxGone does not exist
    archiveTurnsForMessages(['uA']);
    await settle();
    expect(live('shared')).toBe(false);
    expect(live('gone-holder')).toBe(false);
  });

  it('calls only the read route and the soft-invalidate route: never a delete or a forget', async () => {
    archiveTurnsForMessages(['uA', 'uB']);
    await settle();
    expect(g.calls.length).toBeGreaterThan(0);
    for (const c of g.calls) {
      expect(['GET', 'POST']).toContain(c.method);
      if (c.method === 'POST') expect(c.path).toMatch(/^\/v1\/nodes\/[^/]+\/invalidate$/);
      expect(c.path).not.toMatch(/forget|delete/);
    }
  });

  it('removes scratch lines of the cascaded nodes as well as the turn\'s own', async () => {
    recordScratch('revien', [{ nodeId: 'only-a', text: 'a fact learned only from a' }, { nodeId: 'shared', text: 'a shared fact stays' }, { nodeId: 'ctxA', text: 'the stored turn a' }]);
    archiveTurnsForMessages(['uA']);
    await settle();
    expect((getDb().prepare('SELECT node_id FROM memory_scratch ORDER BY id').all() as any[]).map((r) => r.node_id)).toEqual(['shared']);
  });

  it('Revien going down mid-cascade resumes later without invalidating twice', async () => {
    add('only-a2', conv('fact')); link('only-a2', 'ctxA', 'related_to');
    g.failAfter = 2; // ctxA itself, then one cascaded node, then the connection drops
    archiveTurnsForMessages(['uA']);
    await settle();
    expect(live('ctxA')).toBe(false);
    const done = cascadedNodes('ctxA');
    expect(done.length).toBeLessThan(2);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM revien_cascade_state').get()).toEqual({ n: 0 });
    g.failAfter = -1; g.calls = [];
    await flushPendingArchives();
    await settle();
    expect(live('only-a')).toBe(false); expect(live('only-a2')).toBe(false);
    expect(cascadedNodes('ctxA').sort()).toEqual(['only-a', 'only-a2']);
    const reinvalidated = g.calls.filter((c) => c.method === 'POST').map((c) => c.path);
    for (const d of done) expect(reinvalidated).not.toContain(`/v1/nodes/${d}/invalidate`);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM revien_cascade_state').get()).toEqual({ n: 1 });
  });

  it('is bounded per run and continues: a small read budget still finishes, a few nodes at a time', async () => {
    for (let i = 0; i < 6; i++) { add(`many${i}`, conv('fact')); link(`many${i}`, 'ctxA', 'related_to'); }
    cascadeTuning.readsPerRun = 4;
    archiveTurnsForMessages(['uA']);
    await new Promise((r) => setTimeout(r, 250));
    for (let i = 0; i < 6; i++) expect(live(`many${i}`)).toBe(false);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM revien_cascade WHERE action = ?').get('invalidated')).toEqual({ n: 7 });
  });

  it('a turn the app archives twice is not cascaded twice', async () => {
    archiveTurnsForMessages(['uA']);
    await settle();
    g.calls = [];
    await flushPendingArchives();
    expect(g.calls).toEqual([]);
  });

  it('a Revien that refuses (401) stops the cascade quietly and leaves it pending', async () => {
    vi.stubGlobal('fetch', async (url: any, init?: any) => String(url).includes('/invalidate') && init?.method === 'POST' && !String(url).includes('only-') ? ({ ok: true, status: 200, json: async () => ({}) } as any) : ({ ok: false, status: 401, json: async () => ({}) } as any));
    archiveTurnsForMessages(['uA']);
    await settle();
    expect(live('only-a')).toBe(true);
  });
});
