// The Story Shelf's two doors through the real api router: the companion's is internal-only with its writes behind the app-write gate,
// the person's needs a session, and every limit is refused with a sentence.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const h = vi.hoisted(() => { process.env.INTERNAL_TOKEN = 'test-internal-token'; return { appWrite: true, authed: true }; });
vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  const cfg = { identity: { companion_name: 'Echo', user_name: 'Sam', timezone: 'UTC' }, agent: { get app_write() { return h.appWrite; } }, hooks: { safe_write_prefixes: [] }, integrations: {}, server: {} };
  return { ...actual, getSanctumConfig: () => cfg };
});
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/auth.js')>('../middleware/auth.js');
  return { ...actual, authMiddleware: (_req: unknown, res: any, next: () => void) => (h.authed ? next() : res.status(401).json({ error: 'unauthorized' })) };
});

import router from './api.js';
import { initDb } from '../services/db.js';

let server: Server;
let base = '';
const turns: string[] = [];
const app = express();
app.use(express.json());
app.locals.agentService = { processMessage: async (_t: string, prompt: string) => { turns.push(prompt); return 'ok'; } };
app.use('/api', router);

beforeAll(async () => {
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });
beforeEach(() => { initDb(':memory:'); h.appWrite = true; h.authed = true; turns.length = 0; });

const call = async (method: string, path: string, body?: unknown, token = true) => {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': 'test-internal-token' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: (await r.json()) as any };
};
const BOOK = { title: 'The Night Market', genre: 'cozy gothic', bible: 'The stalls move at night.' };
const shelve = async () => (await call('POST', '/internal/shelf/books', BOOK)).json.book.id as string;

describe('the companion\'s door', () => {
  it('is internal-only: no token is a 404, as for every internal route', async () => {
    expect((await call('GET', '/internal/shelf', undefined, false)).status).toBe(404);
    expect((await call('POST', '/internal/shelf/books', BOOK, false)).status).toBe(404);
  });

  it('writes pass the app-write gate: with app_write off, shelving, a scene and finishing are each 403; reading still works', async () => {
    const id = await shelve();
    h.appWrite = false;
    for (const [path, body] of [['/internal/shelf/books', BOOK], [`/internal/shelf/books/${id}/scene`, { text: 'A page.' }], [`/internal/shelf/books/${id}/finish`, {}]] as const) {
      const r = await call('POST', path, body);
      expect(r.status, path).toBe(403);
      expect(r.json.error).toBe('app_write_off');
    }
    expect((await call('GET', `/internal/shelf/books/${id}`)).json.book).toMatchObject({ title: 'The Night Market', pages: [] });
  });

  it('shelves a book, writes a scene and finishes it, and the person reads each step', async () => {
    const id = await shelve();
    expect((await call('POST', `/internal/shelf/books/${id}/scene`, { text: 'The gate is open.', choices: ['Go in'] })).status).toBe(201);
    expect((await call('POST', `/internal/shelf/books/${id}/finish`)).json.book).toMatchObject({ status: 'finished', awaiting: 'nothing' });
    expect((await call('GET', '/story-shelf', undefined, false)).json.books).toMatchObject([{ id, status: 'finished', sceneCount: 1 }]);
  });
});

describe('the person\'s door', () => {
  it('needs a session: 401 without one on every route', async () => {
    const id = await shelve();
    h.authed = false;
    for (const [method, path] of [['GET', '/story-shelf'], ['GET', `/story-shelf/books/${id}`], ['POST', `/story-shelf/books/${id}/begin`], ['POST', `/story-shelf/books/${id}/move`]]) {
      expect((await call(method, path, method === 'POST' ? {} : undefined, false)).status, path).toBe(401);
    }
    expect(turns).toEqual([]);
  });

  it('Begin asks for the opening (202) and a move goes in; a refusal is a sentence', async () => {
    const id = await shelve();
    expect((await call('POST', `/story-shelf/books/${id}/begin`, {}, false)).status).toBe(202);
    expect(turns).toHaveLength(1);
    await call('POST', `/internal/shelf/books/${id}/scene`, { text: 'The gate is open.', choices: ['Go in'] });
    const move = await call('POST', `/story-shelf/books/${id}/move`, { choiceId: 'c1' }, false);
    expect(move.status).toBe(202);
    expect(move.json.book.pages.at(-1)).toMatchObject({ kind: 'move', text: 'Go in' });
    expect(await call('POST', `/story-shelf/books/${id}/move`, { choiceId: 'c1' }, false)).toEqual({ status: 409, json: { error: 'Your move is already in; the next page answers it.' } });
    expect((await call('GET', '/story-shelf/books/nope', undefined, false)).status).toBe(404);
  });
});

describe('with the companion\'s write permission off', () => {
  it('Begin and a move are refused up front with a sentence, and no turn starts', async () => {
    const id = await shelve();
    await call('POST', `/internal/shelf/books/${id}/scene`, { text: 'The gate is open.', choices: ['Go in'] });
    h.appWrite = false;
    for (const [path, body] of [[`/story-shelf/books/${id}/begin`, {}], [`/story-shelf/books/${id}/move`, { choiceId: 'c1' }]] as const) {
      const r = await call('POST', path, body, false);
      expect(r.status, path).toBe(409);
      expect(r.json.error).toMatch(/^The companion's write permission is off/);
    }
    expect(turns).toEqual([]);
    expect((await call('GET', `/story-shelf/books/${id}`, undefined, false)).json.book.pages).toHaveLength(1); // the move did not go in
  });
});

describe('input limits, each refused with a sentence', () => {
  const long = (n: number) => 'x'.repeat(n);
  it.each([
    ['title', { ...BOOK, title: long(121) }],
    ['genre', { ...BOOK, genre: long(41) }],
    ['bible', { ...BOOK, bible: long(20001) }],
    ['blurb', { ...BOOK, blurb: long(601) }],
  ])('a book whose %s is too long', async (field, body) => {
    const r = await call('POST', '/internal/shelf/books', body);
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(new RegExp(`^${field} must be \\d+ characters or fewer \\(it was \\d+\\)\\.$`));
  });

  it.each([
    ['scene text', { text: long(12001) }, /^text must be 12000 characters or fewer/],
    ['seven choices', { text: 'A page.', choices: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }, /^A scene offers at most 6 choices \(it had 7\)\.$/],
    ['a long choice', { text: 'A page.', choices: [long(121)] }, /^choice 1 must be 120 characters or fewer/],
  ])('a scene with %s', async (_what, body, message) => {
    const id = await shelve();
    const r = await call('POST', `/internal/shelf/books/${id}/scene`, body);
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(message);
  });

  it('the person\'s own words', async () => {
    const id = await shelve();
    await call('POST', `/internal/shelf/books/${id}/scene`, { text: 'A page.' });
    const r = await call('POST', `/story-shelf/books/${id}/move`, { text: long(1001) }, false);
    expect(r).toEqual({ status: 400, json: { error: 'Your move must be 1000 characters or fewer (it was 1001).' } });
  });
});
