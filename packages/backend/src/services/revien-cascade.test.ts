// Archiving a turn also archives what Revien learned ONLY from it, over a fake Revien graph.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let cfg: any;
vi.mock('../config.js', () => ({ getSanctumConfig: () => cfg, PROJECT_ROOT: '/tmp/test' }));
vi.mock('./embeddings.js', () => ({ embed: vi.fn().mockResolvedValue(new Float32Array(384)), vectorToBuffer: vi.fn().mockReturnValue(Buffer.alloc(384 * 4)) }));
vi.mock('./vector-cache.js', () => ({ cacheEmbedding: vi.fn(), removeEmbedding: vi.fn() }));
vi.mock('./local-recall.js', () => ({ localRecall: async () => '' }));

import { initDb, getDb } from './db.js';
import { recordTurn, archiveTurnsForMessages, archiveTurnsForThread, flushPendingArchives, _resetTurnState } from './revien-turns.js';
import { cascadeTuning, _resetCascadeWindow } from './revien-cascade.js';
import { recordScratch } from './memory-scratch.js';

const cascadedNodes = (turnNodeId: string) => (getDb().prepare("SELECT node_id FROM revien_cascade WHERE turn_node_id = ? AND action = 'invalidated' ORDER BY at").all(turnNodeId) as Array<{ node_id: string }>).map((r) => r.node_id);

interface N { source_id?: string; node_type: string; pinned?: boolean; source_type?: string; origin_runtime?: string | null; origin_source?: string | null; metadata?: any; invalidated_at?: string | null }
const g = { nodes: new Map<string, N>(), edges: [] as Array<{ s: string; t: string; type: string }>, calls: [] as Array<{ method: string; path: string }>, down: false, failAfter: -1 };

const conv = (type: string, extra: Partial<N> = {}): N => ({ node_type: type, source_type: 'extracted', source_id: 'sanctum-mobile:t1:2026-01-01T00:00:00Z', origin_runtime: 'api', origin_source: 'live', ...extra });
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
  _resetCascadeWindow(); Object.assign(cascadeTuning, { paceMs: 0, readsPerWindow: 60, windowMs: 60_000, perTurnReads: 25, continueMs: 5 });
  g.nodes.clear(); g.edges = []; g.calls = []; g.down = false; g.failAfter = -1;
  vi.stubGlobal('fetch', fake);
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // two turns, A and B, each with a context node; "only-a" is learned only from A, "shared" from both
  add('ctxA', { node_type: 'context', source_type: 'extracted', origin_runtime: 'api', origin_source: 'live' });
  add('ctxB', { node_type: 'context', source_type: 'extracted', origin_runtime: 'api', origin_source: 'live' });
  add('only-a', conv('fact')); link('only-a', 'ctxA', 'related_to');
  add('shared', conv('fact')); link('shared', 'ctxA', 'related_to'); link('shared', 'ctxB', 'related_to');
  add('only-b', conv('preference')); link('only-b', 'ctxB', 'related_to');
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

  it('never touches a pinned, curated, skill or non-conversation node', async () => {
    add('pinned', conv('fact', { pinned: true })); link('pinned', 'ctxA', 'related_to');
    add('curated', conv('decision', { metadata: { curated: true } })); link('curated', 'ctxA', 'decided_in');
    add('skill', conv('skill')); link('skill', 'ctxA', 'related_to');
    add('derived', conv('fact', { source_type: 'derived' })); link('derived', 'ctxA', 'related_to');
    archiveTurnsForMessages(['uA']);
    await settle();
    for (const id of ['pinned', 'curated', 'skill', 'derived']) expect(live(id)).toBe(true);
    expect(live('only-a')).toBe(false);
  });

  it('a node another client created (even one declaring api/live) is never archived, with or without its own context, and a node of ours that another client\'s live context also holds is kept', async () => {
    add('theirs', conv('fact', { source_id: 'some-other-tool:session-1' })); link('theirs', 'ctxA', 'related_to');   // merged into our turn, theirs by creation
    add('theirs-alone', conv('fact', { source_id: 'other:2' }));                                                     // no context of ours at all
    add('theirs-ctx', { node_type: 'context', source_id: 'other:3', origin_runtime: 'api', origin_source: 'live' });
    add('theirs-own-ctx', conv('fact', { source_id: 'other:3' })); link('theirs-own-ctx', 'theirs-ctx', 'related_to'); link('theirs-own-ctx', 'ctxA', 'related_to');
    add('ours-but-shared', conv('fact')); link('ours-but-shared', 'ctxA', 'related_to'); link('ours-but-shared', 'theirs-ctx', 'related_to'); // another client's live context holds it
    archiveTurnsForMessages(['uA']);
    await settle();
    for (const id of ['theirs', 'theirs-alone', 'theirs-own-ctx', 'ours-but-shared']) expect(live(id)).toBe(true);
    expect(g.calls.filter((c) => c.method === 'POST').map((c) => c.path)).not.toContain('/v1/nodes/theirs/invalidate');
    expect(getDb().prepare("SELECT reason FROM revien_cascade WHERE node_id = 'ours-but-shared'").all()).toEqual([{ reason: 'held_by_other_source' }]);
    expect(live('only-a')).toBe(false);
  });

  it('leaves names and topics alone (a claim is archived, an entity or topic is kept and recorded as such)', async () => {
    add('a-name', conv('entity')); link('a-name', 'ctxA');
    add('a-topic', conv('topic')); link('a-topic', 'ctxA', 'related_to');
    archiveTurnsForMessages(['uA']);
    await settle();
    expect(live('a-name')).toBe(true); expect(live('a-topic')).toBe(true);
    expect(live('only-a')).toBe(false);
    expect(getDb().prepare("SELECT node_id, action, reason FROM revien_cascade WHERE reason = 'entity_or_topic' ORDER BY node_id").all()).toEqual([
      { node_id: 'a-name', action: 'kept', reason: 'entity_or_topic' }, { node_id: 'a-topic', action: 'kept', reason: 'entity_or_topic' },
    ]);
    expect(g.calls.some((c) => c.path === '/v1/nodes/a-name')).toBe(false); // decided without a read
  });

  it('claims of every kind the list names are reached: fact, preference, decision, action, event', async () => {
    for (const t of ['fact', 'preference', 'decision', 'action', 'event']) { add(`t-${t}`, conv(t)); link(`t-${t}`, 'ctxA', 'related_to'); }
    archiveTurnsForMessages(['uA']);
    await settle();
    for (const t of ['fact', 'preference', 'decision', 'action', 'event']) expect(live(`t-${t}`)).toBe(false);
  });

  it('a node whose other holder is already archived, or missing from Revien, counts as learned only from this turn', async () => {
    archiveTurnsForMessages(['uB']); // B is archived first (it is dead to the app though A has not been)
    await settle();
    add('gone-holder', conv('fact')); link('gone-holder', 'ctxA', 'related_to'); link('gone-holder', 'ctxGone', 'related_to'); // ctxGone does not exist
    getDb().prepare('DELETE FROM revien_cascade_state').run();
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
    recordScratch([{ nodeId: 'only-a', text: 'a fact learned only from a' }, { nodeId: 'shared', text: 'a shared fact stays' }, { nodeId: 'ctxA', text: 'the stored turn a' }]);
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

  it('is bounded by a rate and continues: a small read window still finishes, a few nodes at a time', async () => {
    for (let i = 0; i < 6; i++) { add(`many${i}`, conv('fact')); link(`many${i}`, 'ctxA', 'related_to'); }
    Object.assign(cascadeTuning, { readsPerWindow: 4, windowMs: 40, continueMs: 5 });
    archiveTurnsForMessages(['uA']);
    await new Promise((r) => setTimeout(r, 600));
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

describe('a thread of many turns that share a fact with a live turn elsewhere', () => {
  const TURNS = 120;
  const gets = () => g.calls.filter((c) => c.method === 'GET').length;
  const doneTurns = () => (getDb().prepare('SELECT COUNT(*) AS n FROM revien_cascade_state').get() as { n: number }).n;
  const until = async (fn: () => boolean, ms = 4000) => { const t = Date.now(); while (!fn() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 10)); };

  function bigThread() {
    add('ctxLive', { node_type: 'context', source_id: 'sanctum-mobile:other:1' });
    recordTurn({ nodeId: 'ctxLive', threadId: 'other-thread', userMessageId: 'uL', companionMessageId: 'cL' });
    add('shared-fact', conv('fact')); link('shared-fact', 'ctxLive', 'related_to');
    for (let i = 0; i < TURNS; i++) {
      add(`ctx${i}`, { node_type: 'context', source_id: `sanctum-mobile:big:${i}` });
      recordTurn({ nodeId: `ctx${i}`, threadId: 'big', userMessageId: `bu${i}`, companionMessageId: `bc${i}` });
      add(`own${i}`, conv('fact')); link(`own${i}`, `ctx${i}`, 'related_to');
      link('shared-fact', `ctx${i}`, 'related_to');
    }
  }

  it('finishes within a bounded number of reads, keeps the shared fact, and archives each turn\'s own claim', async () => {
    bigThread();
    Object.assign(cascadeTuning, { readsPerWindow: 60, windowMs: 25, continueMs: 5 });
    archiveTurnsForThread('big');
    await until(() => doneTurns() >= TURNS);
    expect(doneTurns()).toBe(TURNS);
    expect(live('shared-fact')).toBe(true);
    for (let i = 0; i < TURNS; i++) expect(live(`own${i}`)).toBe(false);
    expect(live('ctxLive')).toBe(true);
    // one read of each turn's context and of each own claim, plus the shared fact once per run (a node is not cached across runs, so a
    // change to its holders is never missed): bounded, and never the 60-reads-and-no-progress loop
    expect(gets()).toBeLessThanOrEqual(TURNS * 2 + 20);
    console.info(`[test] 120-turn thread: ${gets()} reads`);
    const readsAfter = gets();
    await flushPendingArchives();
    await new Promise((r) => setTimeout(r, 50));
    expect(gets()).toBe(readsAfter); // a later run has nothing left to read
  });

  it('a later independent archive is not starved behind it', async () => {
    bigThread();
    add('ctxZ', { node_type: 'context', source_id: 'sanctum-mobile:z:1' });
    recordTurn({ nodeId: 'ctxZ', threadId: 'zthread', userMessageId: 'uZ', companionMessageId: 'cZ' });
    add('z-only', conv('fact')); link('z-only', 'ctxZ', 'related_to');
    Object.assign(cascadeTuning, { readsPerWindow: 60, windowMs: 25, continueMs: 5 });
    archiveTurnsForThread('big');
    archiveTurnsForMessages(['uZ']);
    await until(() => doneTurns() >= TURNS + 1);
    expect(live('z-only')).toBe(false);
    expect(gets()).toBeLessThanOrEqual((TURNS + 1) * 2 + 20);
  });

  it('a turn with more candidates than its share yields to the next and comes back', async () => {
    for (let i = 0; i < 40; i++) { add(`c${i}`, conv('fact')); link(`c${i}`, 'ctxA', 'related_to'); }
    Object.assign(cascadeTuning, { perTurnReads: 10, readsPerWindow: 500, windowMs: 60_000, continueMs: 5 });
    archiveTurnsForMessages(['uA']);
    archiveTurnsForMessages(['uB']);
    await until(() => doneTurns() >= 2);
    expect(live('only-b')).toBe(false);
    for (let i = 0; i < 40; i++) expect(live(`c${i}`)).toBe(false);
  });
});
