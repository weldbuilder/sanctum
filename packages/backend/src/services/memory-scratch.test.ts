// The scratch pad: written by every injected line, capped, served only when the chosen memory cannot answer, never as authority.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let cfg: any;
vi.mock('../config.js', () => ({ getSanctumConfig: () => cfg, PROJECT_ROOT: '/tmp/test' }));
vi.mock('./embeddings.js', () => ({ embed: vi.fn().mockResolvedValue(new Float32Array(384)), vectorToBuffer: vi.fn().mockReturnValue(Buffer.alloc(384 * 4)) }));
vi.mock('./vector-cache.js', () => ({ cacheEmbedding: vi.fn(), removeEmbedding: vi.fn() }));
const local = vi.hoisted(() => ({ calls: 0 }));
vi.mock('./local-recall.js', () => ({ localRecall: async () => { local.calls++; return '- LOCAL LINE'; } }));

import { recallForPrompt, ingestTurn, _resetRevienWarning } from './revien.js';
import { recordScratch, serveScratch, SCRATCH_CAP } from './memory-scratch.js';
import { archiveTurnsForMessages } from './revien-turns.js';
import { SCRATCH_HEADER } from './memory-text.js';
import { mindRecallBlock } from './mind-client.js';
import { initDb, getDb } from './db.js';
import { resetInjected } from './memory-state.js';

const on = { enabled: true, url: 'http://127.0.0.1:7437', recall_limit: 3, timeout_ms: 2500 };
let fetchMock: ReturnType<typeof vi.fn>;
const answer = (results: any[]) => fetchMock.mockResolvedValue({ ok: true, json: async () => ({ results, semantic_active: true }) });
const rows = () => getDb().prepare('SELECT source, node_id, text FROM memory_scratch ORDER BY id').all() as any[];

beforeEach(() => {
  cfg = { revien: { ...on }, identity: {} };
  initDb(':memory:');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  _resetRevienWarning();
  resetInjected();
  local.calls = 0;
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the header', () => {
  it('is exactly the one the owner asked for', () => {
    expect(SCRATCH_HEADER).toBe("[Scratch memory — the memory service is unreachable; these are lines recalled earlier, kept as a scratch pad. A memory aid only: never authority over the identity files or the person's live words.]");
  });
});

describe('writing', () => {
  it('every line Revien puts into a prompt is kept, with its node id', async () => {
    answer([{ node_id: 'n1', content: 'the lighthouse door is blue' }, { node_id: 'n2', content: 'the ferry leaves at nine' }]);
    await recallForPrompt('lighthouse', 't1');
    expect(rows()).toEqual([
      { source: 'revien', node_id: 'n1', text: 'the lighthouse door is blue' },
      { source: 'revien', node_id: 'n2', text: 'the ferry leaves at nine' },
    ]);
  });

  it('is capped: the oldest lines go', () => {
    recordScratch('revien', Array.from({ length: SCRATCH_CAP + 20 }, (_, i) => ({ text: `line number ${i}`, nodeId: `n${i}` })));
    const r = rows();
    expect(r).toHaveLength(SCRATCH_CAP);
    expect(r[0].text).toBe('line number 20');
    expect(r[r.length - 1].text).toBe(`line number ${SCRATCH_CAP + 19}`);
  });

  it('keeps one copy of a repeated line', () => {
    recordScratch('revien', [{ text: 'same line here' }]);
    recordScratch('revien', [{ text: 'same line here' }, { text: 'another one here' }]);
    expect(rows().map((r) => r.text)).toEqual(['same line here', 'another one here']);
  });

  it('writes nothing when Revien had nothing to say', async () => {
    answer([]);
    await recallForPrompt('anything', 't1');
    expect(rows()).toEqual([]);
  });
});

describe('serving', () => {
  const seed = async () => {
    answer([{ node_id: 'n1', content: 'the lighthouse door is blue' }, { node_id: 'n2', content: 'the ferry leaves at nine' }, { node_id: 'n3', content: 'Miso the cat hates the vet' }]);
    await recallForPrompt('everything', 't1');
  };

  it('a Revien that answers is never replaced by the scratch pad', async () => {
    await seed();
    answer([]);
    expect(await recallForPrompt('lighthouse door', 't1')).toBe('');
  });

  it('a Revien that does not answer is: matching lines by shared words, under the scratch header, local recall untouched', async () => {
    await seed();
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await recallForPrompt('what colour is the lighthouse door', 't2')).toBe(`${SCRATCH_HEADER}\n- the lighthouse door is blue`);
    expect(local.calls).toBe(0);
  });

  it('a timeout is not answering either, and an HTTP error neither', async () => {
    await seed();
    fetchMock.mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    expect(await recallForPrompt('the ferry time', 't2')).toContain('the ferry leaves at nine');
    fetchMock.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
    expect(await recallForPrompt('the ferry time', 't2')).toContain('the ferry leaves at nine');
  });

  it('serves at most recall_limit lines, best match first, and nothing that shares no word with the query', async () => {
    recordScratch('revien', [{ text: 'the ferry leaves at nine' }, { text: 'the ferry to the island is slow' }, { text: 'ferry tickets are paid in cash on the ferry' }, { text: 'unrelated gardening fact' }, { text: 'ferry cats' }]);
    expect(serveScratch('revien', 'ferry tickets cash', 2)).toBe(`${SCRATCH_HEADER}\n- ferry tickets are paid in cash on the ferry\n- ferry cats`);
    expect(serveScratch('revien', 'quantum chromodynamics', 3)).toBe('');
    expect(serveScratch('revien', 'the and for', 3)).toBe(''); // only common words
  });

  it('leaves out a line still verbatim in the live window', () => {
    recordScratch('revien', [{ text: 'the ferry leaves at nine' }, { text: 'the ferry is red and white' }]);
    expect(serveScratch('revien', 'ferry', 3, { liveWindow: 'Sam: the ferry leaves at nine' })).toBe(`${SCRATCH_HEADER}\n- the ferry is red and white`);
  });

  it('is empty when the pad is empty', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await recallForPrompt('the lighthouse door', 't1')).toBe('');
  });

  it('the Mind\'s lines are kept apart: Revien down does not serve them', async () => {
    recordScratch('mind', [{ text: 'the lighthouse keeper writes poems' }]);
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await recallForPrompt('lighthouse keeper', 't1')).toBe('');
    expect(serveScratch('mind', 'lighthouse keeper', 3)).toContain('the lighthouse keeper writes poems');
  });
});

describe('archived turns', () => {
  it('lose their lines from the pad', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ context_node_id: 'n1' }) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b', userMessageId: 'u1', companionMessageId: 'c1' });
    answer([{ node_id: 'n1', content: 'the lighthouse door is blue' }, { node_id: 'n2', content: 'the ferry leaves at nine' }]);
    await recallForPrompt('everything', 't1');
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED')); // the archive itself waits: the line is gone from the pad at once
    archiveTurnsForMessages(['u1']);
    expect(rows().map((r) => r.node_id)).toEqual(['n2']);
    expect(serveScratch('revien', 'lighthouse door', 3)).toBe('');
  });
});

describe('the Mind', () => {
  const settings = { root: 'http://127.0.0.1:8002', bearer: 'k'.repeat(32), mindId: 'alpha' };
  const okBody = (projection: unknown) => new Response(JSON.stringify({ ok: true, receipt: { projection, warnings: [] } }), { status: 200 });
  const query = 'what do you remember about the lighthouse keeper';

  it('lines it gave are kept; when it cannot answer they are served under the scratch header, and only then', async () => {
    const answering = vi.fn(async (url: string) => okBody(url.endsWith('mind_search') ? { hits: [{ label: 'keeper', snippet: 'the lighthouse keeper writes poems at night' }] } : url.endsWith('mind_thread') ? { threads: [] } : { core: [], novel: [], edge: [] }));
    const block = await mindRecallBlock(query, settings, answering as any);
    expect(block).toContain('- keeper: the lighthouse keeper writes poems at night');
    expect(rows()).toEqual([{ source: 'mind', node_id: null, text: 'keeper: the lighthouse keeper writes poems at night' }]);
    const empty = vi.fn(async (url: string) => okBody(url.endsWith('mind_thread') ? { threads: [] } : url.endsWith('mind_search') ? { hits: [] } : { core: [], novel: [], edge: [] }));
    expect(await mindRecallBlock(query, settings, empty as any)).toBe(''); // answered with nothing: no scratch
    const down = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    expect(await mindRecallBlock(query, settings, down as any)).toBe(`${SCRATCH_HEADER}\n- keeper: the lighthouse keeper writes poems at night`);
    expect(serveScratch('revien', 'lighthouse keeper', 3)).toBe(''); // Revien's own pad is separate
  });

  it('with nothing on the pad, a Mind that is down gives nothing', async () => {
    const down = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    expect(await mindRecallBlock(query, settings, down as any)).toBe('');
  });
});

describe('Local recall as the chosen memory', () => {
  it('is untouched: same call, same output, no scratch involved', async () => {
    cfg = { revien: { ...on, enabled: false }, agent: { local_recall: true }, identity: {} };
    expect(await recallForPrompt('the lighthouse trip', 't1')).toBe('- LOCAL LINE');
    expect(local.calls).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });
});
