// What Revien is asked: the message, then the recent exchange, within the cap.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let cfg: any;
vi.mock('../config.js', () => ({ getSanctumConfig: () => cfg, PROJECT_ROOT: '/tmp/test' }));
vi.mock('./embeddings.js', () => ({ embed: vi.fn().mockResolvedValue(new Float32Array(384)), vectorToBuffer: vi.fn().mockReturnValue(Buffer.alloc(384 * 4)) }));
vi.mock('./vector-cache.js', () => ({ cacheEmbedding: vi.fn(), removeEmbedding: vi.fn() }));
vi.mock('./local-recall.js', () => ({ localRecall: async () => '' }));

import { initDb, createThread, createMessage } from './db.js';
import { buildRecallQuery, RECALL_QUERY_MAX } from './recall-query.js';
import { recallForPrompt } from './revien.js';
import { resetInjected } from './memory-state.js';

let n = 0;
const say = (role: 'user' | 'companion' | 'system', content: string) => createMessage({ id: `m${++n}`, threadId: 't1', role, content, contentType: 'text', createdAt: new Date(1_700_000_000_000 + n * 1000).toISOString() });

beforeEach(() => {
  cfg = { revien: { enabled: true, url: 'http://127.0.0.1:7437', recall_limit: 6, timeout_ms: 2500 }, identity: {} };
  initDb(':memory:');
  createThread({ id: 't1', name: 'T', type: 'named', createdAt: new Date().toISOString() });
  n = 0;
  resetInjected();
});

describe('the query', () => {
  it('on the first turn of a thread is the message alone, exactly as before', () => {
    say('user', 'what colour was the lighthouse door');
    expect(buildRecallQuery('what colour was the lighthouse door', 't1')).toBe('what colour was the lighthouse door');
    expect(buildRecallQuery('  padded  ', 'a-thread-with-nothing')).toBe('padded');
    expect(buildRecallQuery('no thread given')).toBe('no thread given');
  });

  it('a short reply pulls the exchange in: the message first, then the companion\'s previous reply, then the previous user message', () => {
    say('user', 'should we repaint the lighthouse door this spring?');
    say('companion', 'Blue, like the sea at dusk, or the old green?');
    say('user', 'yes, that one');
    expect(buildRecallQuery('yes, that one', 't1')).toBe('yes, that one\n\nBlue, like the sea at dusk, or the old green?\n\nshould we repaint the lighthouse door this spring?');
  });

  it('works when the message has not been saved yet', () => {
    say('user', 'should we repaint the door?');
    say('companion', 'Blue or green?');
    expect(buildRecallQuery('the blue one', 't1')).toBe('the blue one\n\nBlue or green?\n\nshould we repaint the door?');
  });

  it('never includes system lines or removed messages', () => {
    say('user', 'earlier user line here');
    say('companion', 'earlier reply here');
    say('system', '[rolling summary — do not show]');
    say('user', 'ok');
    expect(buildRecallQuery('ok', 't1')).toBe('ok\n\nearlier reply here\n\nearlier user line here');
  });

  it('a long current message is kept whole and not crowded out; older text is clipped to what is left of the cap', () => {
    say('user', 'old question '.repeat(100));
    say('companion', 'old answer '.repeat(100));
    const current = 'x'.repeat(1700);
    say('user', current);
    const q = buildRecallQuery(current, 't1');
    expect(q.startsWith(current)).toBe(true);
    expect(q.length).toBeLessThanOrEqual(RECALL_QUERY_MAX);
    expect(q).toContain('old answer');
    const huge = 'y'.repeat(5000);
    expect(buildRecallQuery(huge, 't1')).toBe('y'.repeat(RECALL_QUERY_MAX));
  });

  it('shares the room between the older two, each clipped', () => {
    say('user', 'U'.repeat(3000));
    say('companion', 'C'.repeat(3000));
    const q = buildRecallQuery('short', 't1');
    const [cur, reply, user] = q.split('\n\n');
    expect(cur).toBe('short');
    expect(reply.length).toBeGreaterThan(500); expect(user.length).toBeGreaterThan(500);
    expect(q.length).toBeLessThanOrEqual(RECALL_QUERY_MAX);
  });
});

describe('what is sent to Revien', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results: [] }) }); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.unstubAllGlobals());
  const sent = () => JSON.parse(fetchMock.mock.calls[0][1].body);

  it('first turn: the body is the one main sends', async () => {
    say('user', 'the ferry time');
    await recallForPrompt('the ferry time', 't1');
    expect(sent()).toEqual({ query: 'the ferry time', top_n: 6 });
  });

  it('later turn: the recent exchange rides in the query, nothing else changes', async () => {
    say('user', 'when does the ferry leave?');
    say('companion', 'At nine, from the north jetty.');
    say('user', 'and the one after?');
    await recallForPrompt('and the one after?', 't1');
    expect(sent()).toEqual({ query: 'and the one after?\n\nAt nine, from the north jetty.\n\nwhen does the ferry leave?', top_n: 6 });
  });

  it('the recalled block never goes back into the query: only saved messages are read', async () => {
    say('user', 'a question about the ferry');
    say('companion', 'an answer about the ferry');
    await recallForPrompt('thanks, and the jetty?', 't1');
    expect(sent().query).not.toContain('[Memory');
  });
});

describe('when the turn\'s text differs from the saved message', () => {
  it('a Discord mention saved raw and framed with a name is still the current message: first turn is the text alone', () => {
    say('user', '<@123456> can you look at the lighthouse plan');
    expect(buildRecallQuery('@Echo can you look at the lighthouse plan', 't1')).toBe('@Echo can you look at the lighthouse plan');
  });
  it('a voice-tone line in front: the saved message is not added again, and the first turn is the text alone', () => {
    say('user', 'did the ferry leave yet');
    const turn = '[Voice tone — calm: 0.8]\ndid the ferry leave yet';
    expect(buildRecallQuery(turn, 't1')).toBe(turn);
  });

  it('a voice-tone line on a later turn: the previous exchange is added, the current message once', () => {
    say('user', 'when does the ferry leave?');
    say('companion', 'At nine.');
    say('user', 'and the next one');
    const turn = '[Voice tone — calm: 0.8]\nand the next one';
    expect(buildRecallQuery(turn, 't1')).toBe(`${turn}\n\nAt nine.\n\nwhen does the ferry leave?`);
  });

  it('a Discord batch framed for the model (the saved text is inside the turn): nothing is repeated', () => {
    say('user', 'first line of the batch\nsecond line of the batch');
    const turn = '[Discord #general, 2 messages]\nfirst line of the batch\nsecond line of the batch';
    expect(buildRecallQuery(turn, 't1')).toBe(turn);
  });

  it('a short earlier message is not mistaken for the current one just because the turn contains its letters', () => {
    say('user', 'ok');
    say('companion', 'Shall I book the ferry?');
    expect(buildRecallQuery('looks good, book it', 't1')).toBe('looks good, book it\n\nShall I book the ferry?\n\nok');
  });
});
