// Recall of the conversation you are in: said once per session, never what is still verbatim in the live window.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let cfg: any;
vi.mock('../config.js', () => ({ getSanctumConfig: () => cfg }));
vi.mock('./local-recall.js', () => ({ localRecall: async () => '' }));

import { recallForPrompt, ingestTurn, revienStatus, MEMORY_HEADER, _resetRevienWarning } from './revien.js';
import { markInjected, MAX_IDS_PER_THREAD } from './memory-state.js';

const on = { enabled: true, url: 'http://127.0.0.1:7437', recall_limit: 3, timeout_ms: 2500 };
let fetchMock: ReturnType<typeof vi.fn>;
const answer = (results: any[]) => fetchMock.mockResolvedValue({ ok: true, json: async () => ({ results, semantic_active: true, semantic_note: null }) });
const node = (id: string, content: string) => ({ node_id: id, content, label: '', recorded_at: null });

beforeEach(() => {
  cfg = { revien: { ...on }, agent: { local_recall: false } };
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  _resetRevienWarning();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('first turn', () => {
  it('is what main sent and what main returned', async () => {
    answer([node('n1', 'USER: the ferry\nASSISTANT: nine sharp'), node('n2', 'a plain fact')]);
    expect(await recallForPrompt('the ferry', 't1')).toBe('- USER: the ferry ASSISTANT: nine sharp\n- a plain fact');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ query: 'the ferry', top_n: 3 }); // as on main
    expect(MEMORY_HEADER).toContain('[Memory');
  });
});

// A harness session that keeps the block in its context; each test resumes a session of its own.
let sid = 0;
const once = (session?: string) => ({ once: { session, said: [] as string[] } });
/** A turn in `session` that finished: what it carried is now held there (what the adapter does at the end of the turn). */
const turnIn = async (session: string, q: string, thread = 't1') => {
  const o = once(session);
  const out = await recallForPrompt(q, thread, o);
  markInjected(thread, session, o.once.said);
  return out;
};

describe('a prompt rebuilt every turn (rolling)', () => {
  it('is given the same node again on the next turn, at the plain recall_limit', async () => {
    answer([node('n1', 'fact one that is long enough')]);
    expect(await recallForPrompt('q', 't1')).toBe('- fact one that is long enough');
    expect(await recallForPrompt('q', 't1')).toBe('- fact one that is long enough');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).top_n).toBe(3);
  });
});

describe('inject once (a session that keeps the block)', () => {
  const S = () => `S${sid}`;
  beforeEach(() => { sid++; });

  it('a node the resumed session already holds is not put in again, and the room it leaves is asked for', async () => {
    answer([node('n1', 'fact one that is long enough'), node('n2', 'fact two that is long enough')]);
    expect(await turnIn(S(), 'q')).toBe('- fact one that is long enough\n- fact two that is long enough');
    answer([node('n1', 'fact one that is long enough'), node('n3', 'fact three that is long enough')]);
    expect(await turnIn(S(), 'q again')).toBe('- fact three that is long enough');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).top_n).toBe(5); // 3 + the 2 already injected
  });

  it('is per thread: another thread still gets the node', async () => {
    answer([node('n1', 'fact one that is long enough')]);
    await turnIn(S(), 'q');
    expect(await turnIn(S(), 'q', 't2')).toBe('- fact one that is long enough');
  });

  it('a new session, or another one, holds nothing; a recall alone marks nothing', async () => {
    answer([node('n1', 'fact one that is long enough')]);
    await turnIn(S(), 'q');
    expect(await turnIn(S(), 'q')).toBe('');
    expect(await recallForPrompt('q', 't1', once())).toBe('- fact one that is long enough');
    expect(await recallForPrompt('q', 't1', once(`${S()}-other`))).toBe('- fact one that is long enough');
    expect(await recallForPrompt('q', 't2', once(S()))).toBe('- fact one that is long enough');
    expect(await recallForPrompt('q', 't2', once(S()))).toBe('- fact one that is long enough');
  });

  it('remembers at most the last 200 nodes of a thread', async () => {
    const many = Array.from({ length: MAX_IDS_PER_THREAD + 1 }, (_, i) => node(`n${i}`, `fact number ${i} long enough`));
    cfg.revien.recall_limit = 300;
    answer(many);
    await turnIn(S(), 'q');
    answer([node('n0', 'fact number 0 long enough'), node(`n${MAX_IDS_PER_THREAD}`, 'newest fact long enough')]);
    expect(await turnIn(S(), 'q')).toBe('- fact number 0 long enough'); // the oldest was forgotten, the newest is kept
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

describe('revienStatus', () => {
  const warns = () => vi.spyOn(console, 'warn').mockImplementation(() => {});
  it('starts ok, goes degraded when recall runs without its semantic index, and says why', async () => {
    const warn = warns();
    expect(revienStatus().state).toBe('ok');
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ results: [], semantic_active: false, semantic_note: 'embedding model not loaded' }) });
    await recallForPrompt('q', 't1');
    await recallForPrompt('q again', 't1');
    expect(revienStatus()).toMatchObject({ state: 'degraded', note: 'embedding model not loaded' });
    expect(revienStatus().at).not.toBe('');
    expect(warn).toHaveBeenCalledTimes(1); // once for the change, not per turn
  });

  it('goes down when Revien does not answer, back to ok when it does, and logs each change once', async () => {
    const warn = warns();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    await recallForPrompt('q', 't1'); await recallForPrompt('q2', 't1');
    expect(revienStatus()).toMatchObject({ state: 'down' });
    expect(warn).toHaveBeenCalledTimes(1);
    answer([]);
    await recallForPrompt('q3', 't1');
    expect(revienStatus().state).toBe('ok');
    expect(log).toHaveBeenCalledWith('[revien] recall is back to normal');
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    await recallForPrompt('q4', 't1');
    expect(warn).toHaveBeenCalledTimes(2); // a second outage is a new change
  });

  it('degraded to ok is logged as back to normal; an HTTP error counts as down', async () => {
    warns();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ results: [], semantic_active: false, semantic_note: null }) });
    await recallForPrompt('q', 't1');
    expect(revienStatus().note).toContain('without its semantic index');
    answer([]);
    await recallForPrompt('q', 't1');
    expect(revienStatus().state).toBe('ok');
    expect(log).toHaveBeenCalledWith('[revien] recall is back to normal');
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    await recallForPrompt('q', 't1');
    expect(revienStatus().state).toBe('down');
  });
});

describe('a remote Revien that refuses for lack of a token (401/403)', () => {
  it('is degraded with its own note, logged once, not down and back every turn; the next accepted call logs the recovery', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchMock.mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    await recallForPrompt('q', 't1'); await recallForPrompt('q', 't1');
    expect(revienStatus()).toMatchObject({ state: 'degraded', note: 'Revien refused the request; it needs a pairing token' });
    expect(warn).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValue({ ok: false, status: 403, json: async () => ({}) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b' });
    expect(revienStatus().state).toBe('degraded');
    expect(warn).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ context_node_id: 'n9' }) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b' });
    expect(revienStatus().state).toBe('ok');
    expect(log).toHaveBeenCalledWith('[revien] recall is back to normal');
  });

  it('a successful ingest brings a down Revien back, and says so', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    await recallForPrompt('q', 't1');
    expect(revienStatus().state).toBe('down');
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    await ingestTurn({ threadId: 't1', user: 'a', assistant: 'b' });
    expect(revienStatus().state).toBe('ok');
    expect(log).toHaveBeenCalledWith('[revien] recall is back to normal');
  });
});
