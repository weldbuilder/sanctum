// What the real socket server does when a client sends too much, too big, or not JSON: a real server on a loopback port, a real client, no model, no network.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';

const h = vi.hoisted(() => ({ cfg: null as any }));
vi.mock('../config.js', async () => {
  const actual = await vi.importActual<typeof import('../config.js')>('../config.js');
  h.cfg = {
    identity: { user_name: 'Sam', companion_name: 'Echo', timezone: 'UTC' },
    integrations: { browser_url: '', mind_cloud: { enabled: false, mcp_url: '', mind_id: '' } },
    server: { host: '127.0.0.1', port: 3099, db_path: ':memory:' }, auth: { password: '' }, agent: { model: 'm', model_autonomous: '', cwd: '/tmp/home', app_write: true },
    cors: { origins: [] },
    voice: { enabled: true, elevenlabs_voice_id: '' },
    discord: actual.normalizeDiscordConfig({}, '/srv/home', { warn: () => {} }),
  };
  return { ...actual, getSanctumConfig: () => h.cfg };
});

import { initDb } from './db.js';
import { createWebSocketServer, RATE_LIMITED_REPLY_MS } from './ws.js';

const realSetTimeout = globalThis.setTimeout;
const agent = { getPresenceStatus: () => 'active' } as any;
let server: http.Server;
let wss: ReturnType<typeof createWebSocketServer>;
let port = 0;

beforeAll(async () => {
  process.env.AUTH_DEV_OPEN = 'true';
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  initDb(':memory:');
  server = http.createServer();
  wss = createWebSocketServer(server, agent);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  for (const c of wss.clients) c.terminate();
  wss.close();
  await new Promise<void>((ok) => server.close(() => ok()));
});

interface Sock { ws: WebSocket; got: any[]; closed: { code: number; reason: string } | null; send: (m: unknown) => void; raw: (s: string) => void; until: (pred: (m: any) => boolean, ms?: number) => Promise<any>; settle: () => Promise<void>; errors: (code: string) => any[] }
const sockets: Sock[] = [];
function dial(): Promise<Sock> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'http://localhost:5173' } });
  const got: any[] = [];
  const sock: Sock = {
    ws, got, closed: null,
    send: (m) => ws.send(JSON.stringify(m)),
    raw: (s) => ws.send(s),
    until: (pred, ms = 4000) => new Promise((ok, bad) => {
      const t0 = Date.now();
      const tick = () => { const hit = got.find(pred); if (hit) ok(hit); else if (Date.now() - t0 > ms) bad(new Error('timed out waiting for a message')); else realSetTimeout(tick, 5); };
      tick();
    }),
    // Over its allowance a socket gets no pong either, so wait for the server to drain what was sent: until no message has arrived for 150 ms.
    settle: async () => { let n = -1; while (n !== got.length) { n = got.length; await new Promise((ok) => realSetTimeout(ok, 150)); } },
    errors: (code) => got.filter((m) => m.type === 'error' && m.code === code),
  };
  ws.on('message', (d) => { got.push(JSON.parse(String(d))); });
  ws.on('error', () => {});
  ws.on('close', (code, reason) => { sock.closed = { code, reason: String(reason) }; });
  sockets.push(sock);
  return new Promise((ok, bad) => { ws.on('open', () => ok(sock)); ws.on('error', bad); });
}
async function connect(): Promise<Sock> { const s = await dial(); await s.until((m) => m.type === 'connected'); return s; }
afterEach(() => { for (const s of sockets.splice(0)) s.ws.terminate(); });

describe('a refused frame is answered at most once a second', () => {
  it('the constant is one second', () => { expect(RATE_LIMITED_REPLY_MS).toBe(1000); });

  it('a flood of frames over the general allowance draws one rate_limited reply, not one per frame', async () => {
    const s = await connect();
    for (let i = 0; i < 1000; i++) s.send({ type: 'request_status_nothing' });
    await s.settle();
    const told = s.errors('rate_limited').length;
    expect(told).toBeGreaterThanOrEqual(1);
    expect(told).toBeLessThanOrEqual(2); // 880 refused frames; a second boundary may fall inside the burst
  });

  it('the reply comes again after a second, so a client that keeps sending is still told', async () => {
    const s = await connect();
    for (let i = 0; i < 200; i++) s.send({ type: 'request_status_nothing' });
    await s.until((m) => m.type === 'error' && m.code === 'rate_limited');
    await new Promise((ok) => realSetTimeout(ok, RATE_LIMITED_REPLY_MS + 100));
    const before = s.errors('rate_limited').length;
    s.send({ type: 'request_status_nothing' });
    await s.until(() => s.errors('rate_limited').length > before);
  });

  it('invalid JSON is counted in the general allowance, and answered once a second', async () => {
    const s = await connect();
    for (let i = 0; i < 500; i++) s.raw('{not json');
    await s.settle();
    expect(s.errors('invalid_message').length).toBeGreaterThanOrEqual(1);
    expect(s.errors('invalid_message').length).toBeLessThanOrEqual(2);
    // After 120 of them the socket is over its allowance: that is counted, and told, once.
    expect(s.errors('rate_limited').length).toBeGreaterThanOrEqual(1);
    expect(s.errors('rate_limited').length).toBeLessThanOrEqual(2);
    // The frames that came after the junk are refused by the same allowance.
    const before = s.got.length;
    s.send({ type: 'ping' });
    await s.settle();
    expect(s.got.slice(before).some((m) => m.type === 'pong')).toBe(false);
  });

  it('too-large frames (over the app limit, under the payload cap) get one message_too_large reply a second', async () => {
    const s = await connect();
    const big = JSON.stringify({ type: 'message', content: 'x'.repeat(20 * 1024) });
    for (let i = 0; i < 100; i++) s.raw(big);
    await s.settle();
    expect(s.errors('message_too_large').length).toBeGreaterThanOrEqual(1);
    expect(s.errors('message_too_large').length).toBeLessThanOrEqual(2);
    expect(s.closed).toBeNull();
  });

  it('one socket being refused does not silence another', async () => {
    const noisy = await connect();
    const quiet = await connect();
    for (let i = 0; i < 300; i++) noisy.send({ type: 'request_status_nothing' });
    await noisy.until((m) => m.type === 'error' && m.code === 'rate_limited');
    quiet.send({ type: 'ping' });
    await quiet.until((m) => m.type === 'pong');
    for (let i = 0; i < 300; i++) quiet.send({ type: 'request_status_nothing' });
    await quiet.until((m) => m.type === 'error' && m.code === 'rate_limited');
  });
});
