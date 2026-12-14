// Revien ingest, once per turn: a persistent record keyed on a stable source id, safe retries, and isolated mode.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let cfg: any;
vi.mock('../config.js', () => ({ getSanctumConfig: () => cfg }));
vi.mock('./local-recall.js', () => ({ localRecall: async () => '' }));

import { ingestTurn, recallForPrompt, turnSourceId, _resetRevienWarning } from './revien.js';
import { getDb, initDb } from './db.js';

const on = { enabled: true, url: 'http://127.0.0.1:7437', recall_limit: 6, timeout_ms: 2500 };
let fetchMock: ReturnType<typeof vi.fn>;
let dir = '';
const ok = () => ({ ok: true, json: async () => ({}) });
const sent = () => fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).source_id as string);
const rows = () => getDb().prepare('SELECT source_id, state, attempts, payload FROM memory_ingest ORDER BY created_at').all() as any[];
const turn = (messageId?: string, assistant = 'hello') => ({ threadId: 't1', user: 'hi', assistant, ...(messageId ? { messageId } : {}) });

beforeEach(() => {
  cfg = { revien: { ...on } };
  dir = mkdtempSync(join(tmpdir(), 'sanctum-ingest-'));
  initDb(join(dir, 'sanctum.db'));
  fetchMock = vi.fn().mockImplementation(async () => ok());
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  _resetRevienWarning();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

describe('one memory per turn', () => {
  it('the same message handed over twice, or twice at once, is sent once', async () => {
    await ingestTurn(turn('m1'));
    await ingestTurn(turn('m1'));
    await Promise.all([ingestTurn(turn('m2')), ingestTurn(turn('m2')), ingestTurn(turn('m2'))]);
    expect(sent()).toEqual(['sanctum-mobile:t1:companion:m1', 'sanctum-mobile:t1:companion:m2']);
    expect(rows().map((r) => [r.state, r.payload])).toEqual([['sent', null], ['sent', null]]);
  });

  it('the source id never comes from the clock: a turn with no message id is keyed on its text', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const a = turnSourceId(turn());
    vi.setSystemTime(Date.now() + 86_400_000);
    expect(turnSourceId(turn())).toBe(a);
    vi.useRealTimers();
    expect(turnSourceId(turn(undefined, 'another reply'))).not.toBe(a);
    await ingestTurn(turn());
    await ingestTurn(turn());
    expect(sent()).toEqual([a]);
  });
});

describe('a failed send is retried, never marked done early', () => {
  it('stays pending after a failure, is sent with its original time after a later turn gets through, and only then is marked sent', async () => {
    fetchMock.mockImplementationOnce(async () => { throw new Error('ECONNREFUSED'); });
    await ingestTurn(turn('m1'));
    expect(rows()).toMatchObject([{ state: 'pending', attempts: 1 }]);
    const firstTime = (getDb().prepare('SELECT created_at FROM memory_ingest').get() as any).created_at;
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 503, json: async () => ({}) })); // a non-OK answer is a failure too
    await ingestTurn(turn('m1'));
    expect(rows()).toMatchObject([{ state: 'pending', attempts: 2 }]);
    await ingestTurn(turn('m2'));
    expect(sent()).toEqual(['sanctum-mobile:t1:companion:m1', 'sanctum-mobile:t1:companion:m1', 'sanctum-mobile:t1:companion:m2', 'sanctum-mobile:t1:companion:m1']);
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body).timestamp).toBe(firstTime);
    expect(rows().map((r) => r.state)).toEqual(['sent', 'sent']);
  });

  it('a pending turn survives a restart and is sent once the daemon answers again', async () => {
    fetchMock.mockImplementationOnce(async () => { throw new Error('ECONNREFUSED'); });
    await ingestTurn(turn('m1'));
    initDb(join(dir, 'sanctum.db')); // the process comes back on the same database
    expect(rows()).toMatchObject([{ source_id: 'sanctum-mobile:t1:companion:m1', state: 'pending' }]);
    await ingestTurn(turn('m2'));
    expect(rows().map((r) => r.state)).toEqual(['sent', 'sent']);
  });
});

describe('isolated mode and existing installs', () => {
  it('an isolated install neither writes to nor reads a production daemon, and records nothing to send later; a daemon marked isolated is used', async () => {
    cfg = { isolated: true, revien: { ...on } };
    await ingestTurn(turn('m1'));
    expect(await recallForPrompt('anything')).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
    cfg = { isolated: true, revien: { ...on, isolated: true } };
    await ingestTurn(turn('m2'));
    expect(sent()).toEqual(['sanctum-mobile:t1:companion:m2']);
  });

  it('revien.ingest: false stops ingest anywhere; an existing install with neither key ingests as before', async () => {
    cfg = { revien: { ...on, ingest: false } };
    await ingestTurn(turn('m1'));
    expect(fetchMock).not.toHaveBeenCalled();
    cfg = { revien: { ...on } };
    await ingestTurn(turn('m1'));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ content: 'USER: hi\nASSISTANT: hello', content_type: 'conversation' });
  });
});
