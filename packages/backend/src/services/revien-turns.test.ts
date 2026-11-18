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
