// Recall of the conversation you are in: said once per session, never what is still verbatim in the live window.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let cfg: any;
vi.mock('../config.js', () => ({ getSanctumConfig: () => cfg }));
vi.mock('./local-recall.js', () => ({ localRecall: async () => '' }));

import { recallForPrompt, MEMORY_HEADER, _resetRevienWarning } from './revien.js';
import { resetInjected, MAX_IDS_PER_THREAD } from './memory-state.js';

const on = { enabled: true, url: 'http://127.0.0.1:7437', recall_limit: 3, timeout_ms: 2500 };
let fetchMock: ReturnType<typeof vi.fn>;
const answer = (results: any[]) => fetchMock.mockResolvedValue({ ok: true, json: async () => ({ results, semantic_active: true, semantic_note: null }) });
const node = (id: string, content: string) => ({ node_id: id, content, label: '', recorded_at: null });

beforeEach(() => {
  cfg = { revien: { ...on }, agent: { local_recall: false } };
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  _resetRevienWarning();
  resetInjected();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('first turn', () => {
  it('is what main sent and what main returned', async () => {
    answer([node('n1', 'USER: the ferry\nASSISTANT: nine sharp'), node('n2', 'a plain fact')]);
    expect(await recallForPrompt('the ferry', 't1')).toBe('- USER: the ferry ASSISTANT: nine sharp\n- a plain fact');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ query: 'the ferry', top_n: 3 });
    expect(MEMORY_HEADER).toContain('[Memory');
  });
});

describe('inject once', () => {
  it('a node already put into this thread is not put in again, and the room it leaves is asked for', async () => {
    answer([node('n1', 'fact one that is long enough'), node('n2', 'fact two that is long enough')]);
    expect(await recallForPrompt('q', 't1')).toBe('- fact one that is long enough\n- fact two that is long enough');
    answer([node('n1', 'fact one that is long enough'), node('n3', 'fact three that is long enough')]);
    expect(await recallForPrompt('q again', 't1')).toBe('- fact three that is long enough');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).top_n).toBe(5); // 3 + the 2 already injected
  });

  it('is per thread: another thread still gets the node', async () => {
    answer([node('n1', 'fact one that is long enough')]);
    await recallForPrompt('q', 't1');
    expect(await recallForPrompt('q', 't2')).toBe('- fact one that is long enough');
  });

  it('starts again when the thread\'s session resets', async () => {
    answer([node('n1', 'fact one that is long enough')]);
    await recallForPrompt('q', 't1');
    expect(await recallForPrompt('q', 't1')).toBe('');
    resetInjected('t1');
    expect(await recallForPrompt('q', 't1')).toBe('- fact one that is long enough');
  });

  it('remembers at most the last 200 nodes of a thread', async () => {
    const many = Array.from({ length: MAX_IDS_PER_THREAD + 1 }, (_, i) => node(`n${i}`, `fact number ${i} long enough`));
    cfg.revien.recall_limit = 300;
    answer(many);
    await recallForPrompt('q', 't1');
    answer([node('n0', 'fact number 0 long enough'), node(`n${MAX_IDS_PER_THREAD}`, 'newest fact long enough')]);
    expect(await recallForPrompt('q', 't1')).toBe('- fact number 0 long enough'); // the oldest was forgotten, the newest is kept
  });
});

describe('the live window', () => {
  const win = 'Sam: we should paint the lighthouse door blue\n\nEcho: blue, like the sea at dusk?\n\nCurrent: could we also repaint the gate';
  it('leaves out a line still in the window, and keeps an older line of the SAME thread that is not', async () => {
    answer([
      node('n1', 'USER: we should paint the lighthouse door blue\nASSISTANT: blue, like the sea at dusk?'),
      node('n2', 'USER: the ferry leaves at nine\nASSISTANT: noted, nine sharp'),
    ]);
    const out = await recallForPrompt('paint the gate', 't1', { liveWindow: win });
    expect(out).toBe('- USER: the ferry leaves at nine ASSISTANT: noted, nine sharp');
  });

  it('a line skipped for the window may be recalled later, once it has left it', async () => {
    answer([node('n1', 'USER: we should paint the lighthouse door blue\nASSISTANT: blue, like the sea at dusk?')]);
    expect(await recallForPrompt('q', 't1', { liveWindow: win })).toBe('');
    expect(await recallForPrompt('q', 't1', { liveWindow: 'something else entirely' })).toContain('lighthouse door blue');
  });
});
