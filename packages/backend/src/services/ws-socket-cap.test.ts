// The cap on open sockets per person, through the real server: a real server on a loopback port, a real client, no model, no network.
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
import { createWebSocketServer, registry, MAX_SOCKETS_PER_USER, SOCKET_PROBE_MS, SOCKET_REFUSED_CODE } from './ws.js';
import { createWebSession } from './db.js';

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

interface Sock { ws: WebSocket; got: any[]; closed: { code: number; reason: string } | null; opened: boolean; send: (m: unknown) => void; until: (pred: (m: any) => boolean, ms?: number) => Promise<any>; connected: () => boolean; gone: (ms?: number) => Promise<void> }
const sockets: Sock[] = [];
interface DialOpts { silent?: boolean; cookie?: string }
/** Open a socket; resolves when it has either opened or failed. `silent`: never answers a ping (a connection whose network died without a close). */
function dial(o: DialOpts = {}): Promise<Sock> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'http://localhost:5173', ...(o.cookie ? { Cookie: o.cookie } : {}) }, autoPong: !o.silent });
  const got: any[] = [];
  const sock: Sock = {
    ws, got, closed: null, opened: false,
    send: (m) => ws.send(JSON.stringify(m)),
    until: (pred, ms = 6000) => new Promise((ok, bad) => {
      const t0 = Date.now();
      const tick = () => { const hit = got.find(pred); if (hit) ok(hit); else if (Date.now() - t0 > ms) bad(new Error('timed out waiting for a message')); else realSetTimeout(tick, 5); };
      tick();
    }),
    connected: () => got.some((m) => m.type === 'connected'),
    gone: (ms = 6000) => new Promise((ok, bad) => { const t0 = Date.now(); const tick = () => { if (sock.closed) ok(); else if (Date.now() - t0 > ms) bad(new Error('socket did not close')); else realSetTimeout(tick, 5); }; tick(); }),
  };
  ws.on('message', (d) => { got.push(JSON.parse(String(d))); });
  ws.on('error', () => {});
  ws.on('close', (code, reason) => { sock.closed = { code, reason: String(reason) }; });
  sockets.push(sock);
  return new Promise((ok) => { ws.on('open', () => { sock.opened = true; ok(sock); }); ws.on('error', () => ok(sock)); ws.on('unexpected-response', () => ok(sock)); });
}
/** Open a socket and wait for the answer: connected, or closed. */
async function join(o: DialOpts = {}): Promise<Sock> {
  const s = await dial(o);
  await new Promise<void>((ok) => { const t0 = Date.now(); const tick = () => { if (s.connected() || s.closed || Date.now() - t0 > 8000) ok(); else realSetTimeout(tick, 5); }; tick(); });
  return s;
}
const pause = (ms: number) => new Promise((ok) => realSetTimeout(ok, ms));
const waitUntil = async (f: () => boolean, ms = 6000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await pause(5); } };
afterEach(async () => {
  for (const s of sockets.splice(0)) s.ws.terminate();
  await waitUntil(() => registry.getCount() === 0);
});

describe('at most 12 sockets per person', () => {
  it('the 13th is refused with 1013, gets no connected message and is never registered; the first 12 are untouched', async () => {
    const first = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) first.push(await join());
    expect(first.every((s) => s.connected())).toBe(true);
    const extra = await join();
    await extra.gone();
    expect(extra.closed!.code).toBe(SOCKET_REFUSED_CODE);
    expect(extra.closed!.code).toBe(1013);
    expect(extra.closed!.reason).toMatch(/^[A-Za-z ]+$/);
    expect(extra.connected()).toBe(false);
    expect(extra.got).toEqual([]);
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
    for (const s of first) { expect(s.closed).toBeNull(); s.send({ type: 'ping' }); }
    for (const s of first) await s.until((m) => m.type === 'pong');
  });

  it('a slot is freed when a socket closes, and then the next one gets in', async () => {
    const first = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) first.push(await join());
    first[3].ws.close();
    await first[3].gone();
    await waitUntil(() => registry.getCount() === MAX_SOCKETS_PER_USER - 1);
    const next = await join();
    expect(next.connected()).toBe(true);
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('a slot is freed when the connection is destroyed (abrupt), and when the server terminates it', async () => {
    const first = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) first.push(await join());
    (first[0].ws as any)._socket.destroy();
    await waitUntil(() => registry.getCount() === MAX_SOCKETS_PER_USER - 1);
    const serverSide = [...wss.clients][1];
    serverSide.terminate();
    await waitUntil(() => registry.getCount() === MAX_SOCKETS_PER_USER - 2);
  });

  it('ghosts (sockets that never answer a ping) do not lock the person out: the 13th waits one probe, the ghosts are terminated and it gets in', async () => {
    const ghosts = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) ghosts.push(await join({ silent: true }));
    const t0 = Date.now();
    const next = await join();
    const took = Date.now() - t0;
    expect(next.connected()).toBe(true);
    expect(took).toBeGreaterThanOrEqual(SOCKET_PROBE_MS - 100);
    expect(took).toBeLessThan(SOCKET_PROBE_MS + 2500);
    for (const g of ghosts) await g.gone();
    expect(registry.getCount()).toBe(1);
  });

  it('live sockets are never reaped to make room: 12 that answer, a 13th that is refused after the probe, and all 12 still work', async () => {
    const first = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) first.push(await join());
    const extra = await join();
    await extra.gone();
    expect(extra.closed!.code).toBe(1013);
    for (const s of first) expect(s.closed).toBeNull();
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('a silent socket with an open recording is never terminated for this; the silent ones without one are', async () => {
    const ghosts = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) ghosts.push(await join({ silent: true }));
    ghosts[5].send({ type: 'voice_start', recordingId: 'rec1' });
    await pause(100);
    const next = await join();
    expect(next.connected()).toBe(true);
    for (let i = 0; i < ghosts.length; i++) {
      if (i === 5) expect(ghosts[i].closed).toBeNull();
      else await ghosts[i].gone();
    }
    expect(registry.getCount()).toBe(2);
  });

  it('twelve silent sockets that all hold a recording: the 13th is refused and not one of them is terminated', async () => {
    const ghosts = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) { const g = await join({ silent: true }); g.send({ type: 'voice_start', recordingId: `r${i}` }); ghosts.push(g); }
    await pause(100);
    const extra = await join();
    await extra.gone();
    expect(extra.closed!.code).toBe(1013);
    for (const g of ghosts) expect(g.closed).toBeNull();
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('a person who is not signed in cannot take a slot, however many times they try', async () => {
    h.cfg.auth.password = 'pw';
    delete process.env.AUTH_DEV_OPEN;
    try {
      const tries = [];
      for (let i = 0; i < 30; i++) tries.push(dial());
      await Promise.all(tries);
      await pause(200);
      expect(registry.getCount()).toBe(0);
      createWebSession({ id: 'sess1', token: 'tok1', createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600_000).toISOString() });
      const mine = [];
      for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) mine.push(await join({ cookie: 'sanctum_session=tok1' }));
      expect(mine.every((s) => s.connected())).toBe(true);
    } finally {
      h.cfg.auth.password = '';
      process.env.AUTH_DEV_OPEN = 'true';
    }
  });
});

describe('a reconnect storm', () => {
  it('40 sockets connecting at the same moment: exactly 12 get in and 28 are refused with 1013', async () => {
    const all = await Promise.all(Array.from({ length: 40 }, () => dial()));
    await waitUntil(() => all.every((s) => s.connected() || s.closed));
    expect(all.filter((s) => s.connected()).length).toBe(MAX_SOCKETS_PER_USER);
    const refused = all.filter((s) => s.closed);
    expect(refused.length).toBe(40 - MAX_SOCKETS_PER_USER);
    expect(refused.every((s) => s.closed!.code === 1013 && !s.connected())).toBe(true);
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('40 at once landing on a cap that holds 6 live sockets: 6 more get in', async () => {
    for (let i = 0; i < 6; i++) await join();
    const all = await Promise.all(Array.from({ length: 40 }, () => dial()));
    await waitUntil(() => all.every((s) => s.connected() || s.closed));
    expect(all.filter((s) => s.connected()).length).toBe(6);
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('40 at once landing on a cap full of ghosts: the ghosts are reaped by one shared probe and 12 of the 40 get in', async () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ silent: true });
    const all = await Promise.all(Array.from({ length: 40 }, () => dial()));
    await waitUntil(() => all.every((s) => s.connected() || s.closed));
    expect(all.filter((s) => s.connected()).length).toBe(MAX_SOCKETS_PER_USER);
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('clean closes, abrupt drops and half-open drops, in turn, never accumulate: the next person in always gets a place', async () => {
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 20; i++) { const s = await join(); s.ws.close(); }
      for (let i = 0; i < 20; i++) { const s = await join(); (s.ws as any)._socket.destroy(); }
      await waitUntil(() => registry.getCount() <= 1);
    }
    // half-open: the client stops answering and the network is silent; the old sockets stay on the server until reaped
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) { const s = await join({ silent: true }); (s.ws as any)._socket.pause(); }
    const person = await join();
    expect(person.connected()).toBe(true);
    expect(registry.getCount()).toBe(1);
  });

  it('a phone that reconnects every 300 ms with the old sockets half-open is never refused', async () => {
    let refusedFor = 0;
    for (let i = 0; i < 16; i++) {
      const s = await join({ silent: true });
      if (!s.connected()) refusedFor++;
      await pause(300);
    }
    expect(refusedFor).toBe(0);
    expect(registry.getCount()).toBeLessThanOrEqual(MAX_SOCKETS_PER_USER);
  });
});
