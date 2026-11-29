// Every finished turn's Revien node id is kept with the ids of the two messages it holds.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let cfg: any;
vi.mock('../config.js', () => ({ getSanctumConfig: () => cfg, PROJECT_ROOT: '/tmp/test' }));
vi.mock('./embeddings.js', () => ({ embed: vi.fn().mockResolvedValue(new Float32Array(384)), vectorToBuffer: vi.fn().mockReturnValue(Buffer.alloc(384 * 4)) }));
vi.mock('./vector-cache.js', () => ({ cacheEmbedding: vi.fn(), removeEmbedding: vi.fn() }));
vi.mock('./local-recall.js', () => ({ localRecall: async () => '' }));

import { ingestTurn, _resetRevienWarning } from './revien.js';
import { initDb, getDb } from './db.js';

const on = { enabled: true, url: 'http://127.0.0.1:7437', recall_limit: 6, timeout_ms: 2500 };
let fetchMock: ReturnType<typeof vi.fn>;
const rows = () => getDb().prepare('SELECT * FROM revien_turns').all() as any[];

beforeEach(() => {
  cfg = { revien: { ...on }, identity: {} };
  initDb(':memory:');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  _resetRevienWarning();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the turn\'s node id', () => {
  it('is stored with the thread and both message ids, and the response is returned', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ context_node_id: 'node-abc', nodes_created: 3 }) });
    const res = await ingestTurn({ threadId: 't1', user: 'hi Echo', assistant: 'hello Sam', userMessageId: 'u1', companionMessageId: 'c1' });
    expect(res).toMatchObject({ context_node_id: 'node-abc' });
    expect(rows()).toEqual([expect.objectContaining({ node_id: 'node-abc', thread_id: 't1', user_message_id: 'u1', companion_message_id: 'c1', archived_at: null })]);
  });

  it('is not stored when Revien refused the capture (suppressed) or sent no id', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ context_node_id: 'n-x', suppressed: true }) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b', userMessageId: 'u1' });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b', userMessageId: 'u1' });
    expect(rows()).toEqual([]);
  });

  it('a failed ingest stores nothing and returns nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b' })).toBeUndefined();
    expect(rows()).toEqual([]);
  });

  it('keeps one row per node even when the same id comes back twice', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ context_node_id: 'node-1' }) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b', userMessageId: 'u1' });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b', userMessageId: 'u1' });
    expect(rows()).toHaveLength(1);
  });
});

describe('a pending archive rides the next successful Revien call', () => {
  it('is sent after a recall that Revien answered', async () => {
    const { recallForPrompt } = await import('./revien.js');
    const { archiveTurnsForMessages } = await import('./revien-turns.js');
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ context_node_id: 'node-1' }) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b', userMessageId: 'u1' });
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    archiveTurnsForMessages(['u1']);
    await new Promise((r) => setTimeout(r, 10));
    expect(rows()[0].archived_at).toBeNull();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ results: [] }) });
    await recallForPrompt('anything at all');
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock.mock.calls.map((c) => c[0])).toContain('http://127.0.0.1:7437/v1/nodes/node-1/invalidate');
    expect(rows()[0].archived_at).not.toBeNull();
  });
});

describe('what an ingest says about itself', () => {
  it('declares only values Revien accepts: an api caller, a live capture stamped at save time, the thread as the session', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ context_node_id: 'n1' }) });
    await ingestTurn({ threadId: 'thr-1', user: 'hi Echo', assistant: 'hello Sam', userMessageId: 'u1', companionMessageId: 'c1', platform: 'telegram' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:7437/v1/ingest');
    const body = JSON.parse(init.body);
    const { source_id, timestamp, ...rest } = body;
    expect(source_id).toMatch(/^sanctum-mobile:thr-1:/);
    expect(timestamp).toBe(source_id.split('sanctum-mobile:thr-1:')[1]);
    expect(rest).toEqual({
      content: 'USER: hi Echo\nASSISTANT: hello Sam',
      content_type: 'conversation',
      timestamp_source: 'capture',
      origin_runtime: 'api',
      origin_source: 'live',
      session_key: 'thr-1',
      metadata: { app: 'sanctum', platform: 'telegram' },
    });
  });

  it('says web when the turn names no surface, and sends no project_key', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    await ingestTurn({ threadId: 't', user: 'a', assistant: 'b' });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.metadata).toEqual({ app: 'sanctum', platform: 'web' });
    expect('project_key' in body).toBe(false);
  });
});

describe('a thread\'s session changing', () => {
  it('forgets which nodes were put into its prompts, and a turn that keeps the same session does not', async () => {
    const { createThread, updateThreadSession } = await import('./db.js');
    const { markInjected, wasInjected } = await import('./memory-state.js');
    createThread({ id: 'th', name: 'T', type: 'named', createdAt: new Date().toISOString() });
    updateThreadSession('th', 's1');
    markInjected('th', ['n1']);
    updateThreadSession('th', 's1');
    expect(wasInjected('th', 'n1')).toBe(true);
    updateThreadSession('th', 's2');
    expect(wasInjected('th', 'n1')).toBe(false);
  });
});

describe('recall answers 200 while writes are refused (403)', () => {
  it('five turns make one log line, one status change and no repeated archive attempt; an accepted ingest clears it', async () => {
    const { recallForPrompt, revienStatus } = await import('./revien.js');
    const { archiveTurnsForMessages, _resetTurnState } = await import('./revien-turns.js');
    _resetTurnState();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ context_node_id: 'node-1' }) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b', userMessageId: 'u1' });
    archiveTurnsForMessages(['u1']);   // pending archive (the stub below answers 200 only to /recall, 403 to the rest)
    await new Promise((r) => setTimeout(r, 10));
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => String(url).endsWith('/v1/recall') ? ({ ok: true, json: async () => ({ results: [], semantic_active: true }) }) : ({ ok: false, status: 403, json: async () => ({}) }));
    const changes: string[] = [];
    for (let i = 0; i < 5; i++) {
      await recallForPrompt(`question number ${i}`, 't1');
      await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b' });
      changes.push(`${revienStatus().state}:${revienStatus().note}`);
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(new Set(changes).size).toBe(1);
    expect(changes[0]).toBe('degraded:Revien refused the request; it needs a pairing token');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalledWith('[revien] recall is back to normal');
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes('/invalidate'))).toHaveLength(1); // tried once, refused, never re-sent while refused
    // an accepted ingest clears it, once, and the archive goes
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ context_node_id: 'node-2' }) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b' });
    await new Promise((r) => setTimeout(r, 20));
    expect(revienStatus().state).toBe('ok');
    expect(log).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes('/node-1/invalidate'))).toHaveLength(1);
  });
});
