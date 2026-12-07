// getMessagesAround: the window the phone layout's search jump loads, and GET /api/threads/:id/messages?around=.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

vi.mock('./embeddings.js', () => ({ embed: vi.fn().mockResolvedValue(new Float32Array(384)), vectorToBuffer: vi.fn().mockReturnValue(Buffer.alloc(384 * 4)) }));
vi.mock('./vector-cache.js', () => ({ cacheEmbedding: vi.fn(), removeEmbedding: vi.fn() }));
vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  const cfg = { identity: { companion_name: 'Echo', user_name: 'Sam', timezone: 'UTC' }, agent: { cwd: '/tmp/around-test' }, hooks: { safe_write_prefixes: [] }, integrations: {}, server: { db_path: ':memory:' } };
  return { ...actual, getSanctumConfig: () => cfg };
});
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() };
});

import router from '../routes/api.js';
import { initDb, createThread, createMessage, getMessagesAround, softDeleteMessage } from './db.js';

let server: Server;
let base = '';
const app = express();
app.use(express.json());
app.use('/api', router);

const ids = (list: Array<{ id: string }> | null) => (list ?? []).map((m) => m.id);

beforeAll(async () => {
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });
beforeEach(() => {
  initDb(':memory:');
  createThread({ id: 't1', name: 'One', type: 'named', createdAt: '2026-01-01T00:00:00Z' });
  createThread({ id: 't2', name: 'Two', type: 'named', createdAt: '2026-01-01T00:00:00Z' });
  for (let i = 1; i <= 30; i++) createMessage({ id: `m${i}`, threadId: 't1', role: i % 2 ? 'user' : 'companion', content: `message ${i}`, createdAt: `2026-01-01T00:00:${String(i).padStart(2, '0')}Z` });
  createMessage({ id: 'other', threadId: 't2', role: 'user', content: 'elsewhere', createdAt: '2026-01-01T01:00:00Z' });
});

describe('getMessagesAround', () => {
  it('centres a window on the message, chronological, the message in it', () => {
    const w = getMessagesAround('t1', 'm15', 5);
    expect(ids(w)).toEqual(['m13', 'm14', 'm15', 'm16', 'm17']);
  });

  it('near the start it takes what is there and fills the rest from after', () => {
    expect(ids(getMessagesAround('t1', 'm2', 7))).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);
    expect(ids(getMessagesAround('t1', 'm1', 3))).toEqual(['m1', 'm2', 'm3']);
  });

  it('near the end it stops at the newest message, and takes the rest from before', () => {
    expect(ids(getMessagesAround('t1', 'm30', 5))).toEqual(['m26', 'm27', 'm28', 'm29', 'm30']);
  });

  it('skips deleted rows, and a deleted anchor still centres by its place in the sequence', () => {
    softDeleteMessage('m14', '2026-01-02T00:00:00Z');
    expect(ids(getMessagesAround('t1', 'm15', 5))).toEqual(['m12', 'm13', 'm15', 'm16', 'm17']);
    softDeleteMessage('m15', '2026-01-02T00:00:00Z');
    expect(ids(getMessagesAround('t1', 'm15', 5))).toEqual(['m12', 'm13', 'm16', 'm17', 'm18']);
  });

  it('is null for a message that is not in that thread, or not there at all', () => {
    expect(getMessagesAround('t1', 'other', 5)).toBeNull();
    expect(getMessagesAround('t1', 'nope', 5)).toBeNull();
  });
});

describe('GET /api/threads/:id/messages', () => {
  it('?around= answers the window; a message from another thread is a 404', async () => {
    const ok = await fetch(`${base}/threads/t1/messages?around=m15&limit=5`);
    expect(ok.status).toBe(200);
    expect(ids(((await ok.json()) as any).messages)).toEqual(['m13', 'm14', 'm15', 'm16', 'm17']);
    expect((await fetch(`${base}/threads/t1/messages?around=other`)).status).toBe(404);
  });

  it('without around it is the newest page as it always was, and before= still pages back', async () => {
    const newest = ids(((await (await fetch(`${base}/threads/t1/messages?limit=3`)).json()) as any).messages);
    expect(newest).toEqual(['m28', 'm29', 'm30']);
    const older = ids(((await (await fetch(`${base}/threads/t1/messages?before=m28&limit=2`)).json()) as any).messages);
    expect(older).toEqual(['m26', 'm27']);
  });
});
