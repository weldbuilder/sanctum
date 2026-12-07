// The cap on open sockets per person, through the real server: a real server on a loopback port, a real client, no model, no network.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import http from 'node:http';
import net from 'node:net';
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

import { SOCKET_REFUSED_CODE } from '@sanctum/shared';
import { initDb } from './db.js';
import { createWebSocketServer, registry, MAX_SOCKETS_PER_USER, MAX_WAITING_NEWCOMERS, SOCKET_PROBE_MS, RATE_LIMITED_REPLY_MS, WS_MAX_PAYLOAD_BYTES, socketTuning } from './ws.js';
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

interface Sock { ws: WebSocket; got: any[]; closed: { code: number; reason: string; at: number } | null; opened: boolean; pings: number; send: (m: unknown) => void; until: (pred: (m: any) => boolean, ms?: number) => Promise<any>; connected: () => boolean; gone: (ms?: number) => Promise<void>; raw: (s: string) => void; settle: () => Promise<void>; errors: (code: string) => any[] }
const sockets: Sock[] = [];
interface DialOpts { silent?: boolean; cookie?: string; /** Answers every ping, but this many ms late (a slow link). */ lag?: number }
/** Open a socket; resolves when it has either opened or failed. `silent`: never answers a ping (a connection whose network died without a close). */
function dial(o: DialOpts = {}): Promise<Sock> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'http://localhost:5173', ...(o.cookie ? { Cookie: o.cookie } : {}) }, autoPong: !o.silent && o.lag === undefined });
  const got: any[] = [];
  const sock: Sock = {
    ws, got, closed: null, opened: false, pings: 0,
    send: (m) => ws.send(JSON.stringify(m)),
    raw: (s) => ws.send(s),
    // Over its allowance a socket gets no pong either, so wait for the server to drain what was sent: until no message has arrived for 150 ms.
    settle: async () => { let n = -1; while (n !== got.length) { n = got.length; await pause(150); } },
    errors: (code) => got.filter((m) => m.type === 'error' && m.code === code),
    until: (pred, ms = 6000) => new Promise((ok, bad) => {
      const t0 = Date.now();
      const tick = () => { const hit = got.find(pred); if (hit) ok(hit); else if (Date.now() - t0 > ms) bad(new Error('timed out waiting for a message')); else realSetTimeout(tick, 5); };
      tick();
    }),
    connected: () => got.some((m) => m.type === 'connected'),
    gone: (ms = 6000) => new Promise((ok, bad) => { const t0 = Date.now(); const tick = () => { if (sock.closed) ok(); else if (Date.now() - t0 > ms) bad(new Error('socket did not close')); else realSetTimeout(tick, 5); }; tick(); }),
  };
  ws.on('ping', () => { sock.pings++; if (o.lag !== undefined) setTimeout(() => { try { ws.pong(); } catch { /* closed */ } }, o.lag); });
  ws.on('message', (d) => { got.push(JSON.parse(String(d))); });
  ws.on('error', () => {});
  ws.on('close', (code, reason) => { sock.closed = { code, reason: String(reason), at: Date.now() }; });
  sockets.push(sock);
  return new Promise((ok) => { ws.on('open', () => { sock.opened = true; ok(sock); }); ws.on('error', () => ok(sock)); ws.on('unexpected-response', () => ok(sock)); });
}
/** Open a socket and wait for the answer: connected, or closed. */
async function join(o: DialOpts = {}): Promise<Sock> {
  const s = await dial(o);
  await new Promise<void>((ok) => { const t0 = Date.now(); const tick = () => { if (s.connected() || s.closed || Date.now() - t0 > 8000) ok(); else realSetTimeout(tick, 5); }; tick(); });
  return s;
}
beforeAll(() => { socketTuning.probeMs = 1500; });
afterAll(() => { socketTuning.probeMs = SOCKET_PROBE_MS; });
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
    expect(took).toBeGreaterThanOrEqual(socketTuning.probeMs - 100);
    expect(took).toBeLessThan(socketTuning.probeMs + 1500);
    for (const g of ghosts) await g.gone();
    expect(registry.getCount()).toBe(1);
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

  it('40 at once landing on a cap full of ghosts: the ghosts are reaped by one shared probe, and the few allowed to wait get in', async () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ silent: true });
    const all = await Promise.all(Array.from({ length: 40 }, () => dial()));
    await waitUntil(() => all.every((s) => s.connected() || s.closed));
    expect(all.filter((s) => s.connected()).length).toBe(MAX_WAITING_NEWCOMERS); // the ones that waited; the other 36 were refused at once and retry
    await waitUntil(() => registry.getCount() === MAX_WAITING_NEWCOMERS);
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
    await waitUntil(() => registry.getCount() === 1);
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

const serverSocks = () => [...wss.clients] as any[];

describe('a slow link is not a ghost', () => {
  it('the real patience is eight seconds', () => { expect(SOCKET_PROBE_MS).toBe(8000); });

  it('12 sockets that answer a ping 500 ms late: the newcomer is refused as soon as they have answered, and not one socket is touched, nor is its heartbeat flag cleared', async () => {
    const live = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) live.push(await join({ lag: 500 }));
    const t0 = Date.now();
    const pending = dial();
    await pause(150);
    expect(serverSocks().every((c) => c.isAlive === true)).toBe(true); // the probe leaves the heartbeat's flag alone
    const extra = await pending;
    await extra.gone();
    const took = Date.now() - t0;
    expect(extra.closed!.code).toBe(1013);
    expect(extra.connected()).toBe(false);
    expect(took).toBeGreaterThanOrEqual(450);
    expect(took).toBeLessThan(socketTuning.probeMs); // all answered: no waiting out the full patience
    for (const s of live) expect(s.closed).toBeNull();
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('12 sockets that answer later than the patience are ended, and the newcomer gets in after the patience, not before', async () => {
    const slow = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) slow.push(await join({ lag: 5000 }));
    const t0 = Date.now();
    const next = await join();
    const took = Date.now() - t0;
    expect(next.connected()).toBe(true);
    expect(took).toBeGreaterThanOrEqual(socketTuning.probeMs - 100);
    for (const s of slow) await s.gone();
  });

  it('11 live sockets and 1 ghost: only the ghost is ended', async () => {
    const live = [];
    for (let i = 0; i < 11; i++) live.push(await join());
    const ghost = await join({ silent: true });
    const next = await join();
    expect(next.connected()).toBe(true);
    await ghost.gone();
    for (const s of live) expect(s.closed).toBeNull();
  });

  it('a newcomer that has to wait is still connecting (it does not look connected, and cannot send anything) until it is told', async () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ lag: 700 });
    const pending = dial();
    const sock = sockets[sockets.length - 1];
    await pause(250);
    expect(sock.ws.readyState).toBe(WebSocket.CONNECTING);
    expect(sock.opened).toBe(false);
    await pending;
    await sock.gone();
    expect(sock.closed!.code).toBe(1013);
  });

  it('a socket with an open recording is never pinged for this, and never ended', async () => {
    const recording = await join({ silent: true });
    recording.send({ type: 'voice_start', recordingId: 'r1' });
    const others = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER - 1; i++) others.push(await join());
    await pause(100);
    const extra = await join();
    await extra.gone();
    expect(extra.closed!.code).toBe(1013);
    expect(recording.pings).toBe(0);
    expect(others.every((s) => s.pings === 1)).toBe(true);
    expect(recording.closed).toBeNull();
  });

  it('a socket the heartbeat has waited on for the patience is ended at once, one with a recording is not', async () => {
    const quiet = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) quiet.push(await join());
    const [a, b] = serverSocks().slice(0, 2);
    quiet[1].send({ type: 'voice_start', recordingId: 'r1' });
    await pause(100);
    for (const c of [a, b]) { c.isAlive = false; c.pingedAt = Date.now() - 60_000; }
    const t0 = Date.now();
    const next = await join();
    expect(next.connected()).toBe(true);
    expect(Date.now() - t0).toBeLessThan(500); // no probe wait: the heartbeat had already found it
    await quiet[0].gone();
    expect(quiet[1].closed).toBeNull(); // the one with the recording stays
    // and with no place left for another, a heartbeat-silent socket that holds a recording does not make one
    const more = await join();
    await more.gone();
    expect(more.closed!.code).toBe(1013);
    expect(quiet[1].closed).toBeNull();
  });

  it('only a few newcomers wait at once; the rest are refused straight away', async () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ lag: 700 });
    const t0 = Date.now();
    const all = await Promise.all(Array.from({ length: 10 }, () => dial()));
    await waitUntil(() => all.every((s) => s.closed), 5000);
    expect(all.every((s) => s.closed!.code === 1013)).toBe(true);
    const early = all.filter((s) => s.closed!.at - t0 < 350).length;
    expect(early).toBe(10 - MAX_WAITING_NEWCOMERS); // refused at once; the 4 that waited were told after the live sockets answered (about 700 ms)
    expect(MAX_WAITING_NEWCOMERS).toBe(4);
  });

  it('a silent socket that sends a recording frame while the probe waits has shown life, and is not ended when the wait is over', async () => {
    const live = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER - 1; i++) live.push(await join());
    const quiet = await join({ silent: true });
    const pending = dial();
    await pause(300);
    quiet.send({ type: 'voice_start', recordingId: 'late' });
    const extra = await pending;
    await extra.gone();
    expect(extra.closed!.code).toBe(1013);
    expect(quiet.closed).toBeNull();
    for (const s of live) expect(s.closed).toBeNull();
  });

  it('a silent socket whose recording is open when the probe ends is not ended (the open flag alone, with no frame from it)', async () => {
    const live = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER - 1; i++) live.push(await join());
    const quiet = await join({ silent: true });
    const pending = dial();
    await pause(300);
    serverSocks()[MAX_SOCKETS_PER_USER - 1].voice.open = true; // opened on the server side, not by a frame the probe would count as life
    const extra = await pending;
    await extra.gone();
    expect(extra.closed!.code).toBe(1013);
    expect(quiet.closed).toBeNull();
  });

  it('the heartbeat must have waited the whole patience before the reap ends a socket: not three quarters of it, and at once past it', async () => {
    const socks = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) socks.push(await join());
    const [young, old] = serverSocks().slice(0, 2);
    young.isAlive = false; young.pingedAt = Date.now() - socketTuning.probeMs * 0.75;
    const refused = await join(); // the probe: every socket answers, so nobody is ended and the newcomer is refused
    await refused.gone();
    expect(refused.closed!.code).toBe(1013);
    expect(socks[0].closed).toBeNull();
    old.isAlive = false; old.pingedAt = Date.now() - socketTuning.probeMs - 100;
    const next = await join();
    expect(next.connected()).toBe(true); // the reap ended it at once, no probe wait
    await socks[1].gone();
  });
});

describe('only when the places are full is anything ended', () => {
  it('below the cap, a socket the heartbeat has waited on for 20 s survives a newcomer connecting', async () => {
    const held = [];
    for (let i = 0; i < 5; i++) held.push(await join());
    const [stalled] = serverSocks();
    stalled.isAlive = false; stalled.pingedAt = Date.now() - 20_000;
    const next = await join();
    expect(next.connected()).toBe(true);
    await pause(200);
    for (const h of held) expect(h.closed).toBeNull();
    expect(registry.getCount()).toBe(6);
  });

  it('at the cap, a socket the heartbeat pinged just now is not ended (the patience applies), the newcomer is refused', async () => {
    const held = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) held.push(await join());
    const [a] = serverSocks();
    a.isAlive = false; a.pingedAt = Date.now();
    const extra = await join();
    await extra.gone();
    expect(extra.closed!.code).toBe(1013);
    for (const h of held) expect(h.closed).toBeNull();
  });

  it('any frame from a socket during the probe counts as alive, even if its pong never comes', async () => {
    const held = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) held.push(await join({ silent: true }));
    const pending = dial();
    await pause(300);
    for (const h of held) h.send({ type: 'ping' }); // the frames arrive; the pongs do not
    const extra = await pending;
    await extra.gone();
    expect(extra.closed!.code).toBe(1013);
    for (const h of held) expect(h.closed).toBeNull();
  });

  it('a socket that closes while it is being probed ends the wait at once', async () => {
    const ghosts = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) ghosts.push(await join({ silent: true }));
    socketTuning.probeMs = 3000;
    try {
      const t0 = Date.now();
      const pending = dial();
      await pause(200);
      for (const g of ghosts) g.ws.close();
      const next = await pending;
      await waitUntil(() => next.connected() || !!next.closed, 5000);
      expect(next.connected()).toBe(true);
      expect(Date.now() - t0).toBeLessThan(1500); // not the 3 s patience
    } finally { socketTuning.probeMs = 1500; }
  });

  it('probes leave no listeners behind on the sockets they probed', async () => {
    const live = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) live.push(await join());
    const counts = () => serverSocks().map((c) => ['pong', 'message', 'close'].map((e) => c.listenerCount(e)).join('/'));
    const before = counts();
    for (let i = 0; i < 8; i++) { const x = await join(); await x.gone(); }
    expect(counts()).toEqual(before);
  });

  it('the cap holds when several newcomers are told yes together: 9 live, 3 ghosts, 4 newcomers make 12, never 13', async () => {
    for (let i = 0; i < 9; i++) await join();
    for (let i = 0; i < 3; i++) await join({ silent: true });
    const crowd = await Promise.all(Array.from({ length: 4 }, () => dial()));
    await waitUntil(() => crowd.every((c) => c.connected() || c.closed), 8000);
    expect(registry.getCount()).toBeLessThanOrEqual(MAX_SOCKETS_PER_USER);
    expect(crowd.filter((c) => c.connected()).length).toBe(3);
    expect(crowd.filter((c) => c.closed && c.closed.code === 1013).length).toBe(1);
  });

  it('a newcomer that gives up while it waits frees its waiting place at once, and is never admitted afterwards', async () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ silent: true });
    const quitters = [];
    for (let i = 0; i < MAX_WAITING_NEWCOMERS; i++) { dial(); quitters.push(sockets[sockets.length - 1]); }
    await pause(250);
    for (const q of quitters) q.ws.terminate();
    await pause(100);
    const t0 = Date.now();
    const fifth = await join(); // would have been refused at once if the quitters still held the waiting places
    expect(fifth.connected()).toBe(true);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(socketTuning.probeMs - 500);
    await waitUntil(() => registry.getCount() === 1); // none of the quitters got in
  });

  /** A raw client that sends the upgrade request and nothing else. `extra` bytes are written in the same chunk as the request. */
  const rawWaiter = (extra = ''): Promise<net.Socket> => new Promise((ok) => {
    const c = net.connect(port, '127.0.0.1', () => {
      c.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: http://localhost:5173\r\n\r\n${extra}`);
      ok(c);
    });
    c.on('error', () => {});
    raws.push(c);
  });
  const raws: net.Socket[] = [];
  afterEach(() => { for (const c of raws.splice(0)) c.destroy(); });

  it('a waiter that hangs up by RST frees its waiting place at once', async () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ silent: true });
    const quitters = [];
    for (let i = 0; i < MAX_WAITING_NEWCOMERS; i++) quitters.push(await rawWaiter());
    await pause(250);
    for (const q of quitters) q.resetAndDestroy();
    await pause(100);
    const t0 = Date.now();
    const fifth = await join(); // refused at once if the quitters still held the waiting places
    expect(fifth.connected()).toBe(true);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(socketTuning.probeMs - 600);
    await waitUntil(() => registry.getCount() === 1);
  });

  it('the waiting count never goes negative: after waiters give up and the probe ends, the limit of 4 still holds', async () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ lag: 700 });
    for (let i = 0; i < MAX_WAITING_NEWCOMERS; i++) { dial(); }
    const quitters = sockets.slice(-MAX_WAITING_NEWCOMERS);
    await pause(100);
    for (const q of quitters) q.ws.terminate();
    await pause(1100); // the probe is over (the 12 answered at about 700 ms): each waiter has been released twice if it is released by both paths
    const t0 = Date.now();
    const all = await Promise.all(Array.from({ length: 10 }, () => dial()));
    await waitUntil(() => all.every((s) => s.closed), 5000);
    expect(all.filter((s) => s.closed!.at - t0 < 350).length).toBe(10 - MAX_WAITING_NEWCOMERS);
  });

  it('a waiter that sends bytes before the 101 is destroyed at once and its place freed', async () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ silent: true });
    const bad = await rawWaiter();
    let closedAt = 0; let reply = '';
    bad.on('data', (d) => { reply += String(d); });
    bad.on('close', () => { closedAt = Date.now(); });
    await pause(200);
    const t0 = Date.now();
    bad.write('x'.repeat(1000));
    await waitUntil(() => closedAt > 0, 2000);
    expect(closedAt - t0).toBeLessThan(500);
    expect(reply).toBe(''); // no HTTP answer: the connection is simply dropped
    // bytes in the same chunk as the request are early too
    const early = await rawWaiter('junk');
    let earlyClosed = false; early.on('close', () => { earlyClosed = true; });
    await waitUntil(() => earlyClosed, 2000);
    // and neither held a waiting place: four real newcomers can still wait
    const crowd = await Promise.all(Array.from({ length: MAX_WAITING_NEWCOMERS }, () => dial()));
    await waitUntil(() => crowd.every((c) => c.connected() || c.closed), 8000);
    expect(crowd.every((c) => c.connected())).toBe(true);
  });

  it('a normal client admitted after a wait, sending 5 frames in the same tick as it opens, gets all 5 answered', async () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ silent: true });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'http://localhost:5173' } });
    const pongs: number[] = [];
    ws.on('message', (d) => { if (JSON.parse(String(d)).type === 'pong') pongs.push(1); });
    ws.on('error', () => {});
    ws.on('open', () => { for (let i = 0; i < 5; i++) ws.send(JSON.stringify({ type: 'ping' })); });
    await waitUntil(() => pongs.length === 5, 6000);
    ws.terminate();
    expect(pongs).toHaveLength(5);
  });

  it('a socket admitted after a wait carries no leftover listeners from the wait', async () => {
    const direct = await join();
    const shape = () => { const c = serverSocks().slice(-1)[0]._socket; return ['data', 'end', 'close'].map((e) => c.listenerCount(e)).join('/'); };
    const directShape = shape();
    direct.ws.terminate();
    await waitUntil(() => registry.getCount() === 0);
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) await join({ silent: true });
    const waited = await join();
    expect(waited.connected()).toBe(true);
    expect(shape()).toBe(directShape);
  });
});


describe('a place is freed by the close event alone, in every order', () => {
  const full = async (o: DialOpts = {}) => { const a = []; for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) a.push(await join(o)); return a; };
  const open = () => serverSocks().filter((c) => c.readyState === WebSocket.OPEN).length;

  it('an error and then the close (a frame over the size limit): the place is freed once, and the next newcomer gets it', async () => {
    const socks = await full();
    socks[4].ws.send(JSON.stringify({ type: 'voice_audio', data: 'A'.repeat(WS_MAX_PAYLOAD_BYTES + 1) }));
    await socks[4].gone();
    expect(socks[4].closed!.code).toBe(1009);
    await waitUntil(() => registry.getCount() === MAX_SOCKETS_PER_USER - 1);
    expect((await join()).connected()).toBe(true);
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('the only socket errors and its peer goes silent: at once the person is not connected and the count is right', async () => {
    const only = await join();
    expect(registry.isUserConnected()).toBe(true);
    (only.ws as any)._socket.pause(); // reads nothing more, so it never answers the close
    only.send({ type: 'voice_audio', data: 'A'.repeat(WS_MAX_PAYLOAD_BYTES + 1) });
    await waitUntil(() => serverSocks()[0].readyState !== WebSocket.OPEN);
    expect(serverSocks()).toHaveLength(1); // still there, waiting for the close
    expect(registry.isUserConnected()).toBe(false);
    expect(registry.getCount()).toBe(0);
    expect(registry.hasConnections()).toBe(false);
  });

  it('a terminate whose close event has not run yet: the place counts as free at once, and the count settles to the right number', async () => {
    const socks = await full();
    (socks[3].ws as any)._socket.pause(); // the client reads nothing more, so no close handshake can finish
    serverSocks()[3].terminate();
    expect(registry.hasRoom('user')).toBe(true); // before any event has run
    expect((await join()).connected()).toBe(true);
    await waitUntil(() => registry.getCount() === MAX_SOCKETS_PER_USER);
    expect(open()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('a newcomer admitted in the same tick as a socket is terminated: never 13 open, and nothing is left over', async () => {
    const socks = await full();
    const arriving = dial();
    serverSocks()[0].terminate();
    const next = await arriving;
    await waitUntil(() => next.connected() || !!next.closed);
    expect(next.connected()).toBe(true);
    await waitUntil(() => registry.getCount() === MAX_SOCKETS_PER_USER);
    expect(open()).toBe(MAX_SOCKETS_PER_USER);
    expect(socks.filter((s) => s.closed).length).toBe(1);
  });

  it('a socket that holds a recording frees its place when it drops abruptly, and when the server terminates it', async () => {
    const socks = await full();
    socks[5].send({ type: 'voice_start', recordingId: 'r1' });
    socks[6].send({ type: 'voice_start', recordingId: 'r2' });
    await pause(100);
    (socks[5].ws as any)._socket.destroy();
    await waitUntil(() => registry.getCount() === MAX_SOCKETS_PER_USER - 1);
    serverSocks().find((c) => c.voice.open)!.terminate();
    await waitUntil(() => registry.getCount() === MAX_SOCKETS_PER_USER - 2);
    expect((await join()).connected() && (await join()).connected()).toBe(true);
    expect(registry.getCount()).toBe(MAX_SOCKETS_PER_USER);
  });

  it('the 30 s heartbeat ending a socket that never answers frees its place', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const server2 = http.createServer();
    const wss2 = createWebSocketServer(server2, agent);
    await new Promise<void>((ok) => server2.listen(0, '127.0.0.1', () => ok()));
    const mainPort = port;
    port = (server2.address() as AddressInfo).port;
    try {
      await join({ silent: true }); await join({ silent: true }); await join();
      expect(registry.getCount()).toBe(3);
      vi.advanceTimersByTime(30_000); // pings all three; only the live one answers
      await pause(100);
      vi.advanceTimersByTime(30_000); // ends the two that did not
      await waitUntil(() => registry.getCount() === 1);
      expect(registry.hasRoom('user')).toBe(true);
    } finally {
      vi.useRealTimers();
      port = mainPort;
      for (const c of wss2.clients) c.terminate();
      wss2.close();
      await new Promise<void>((ok) => server2.close(() => ok()));
    }
  });
});

describe('a refused frame is answered at most once a second', () => {
  it('the constant is one second', () => { expect(RATE_LIMITED_REPLY_MS).toBe(1000); });

  it('a flood of frames over the general allowance draws one rate_limited reply, not one per frame', async () => {
    const s = await join();
    for (let i = 0; i < 1000; i++) s.send({ type: 'request_status_nothing' });
    await s.settle();
    const told = s.errors('rate_limited').length;
    expect(told).toBeGreaterThanOrEqual(1);
    expect(told).toBeLessThanOrEqual(2); // 880 refused frames; a second boundary may fall inside the burst
  });

  it('the reply comes again after a second, so a client that keeps sending is still told', async () => {
    const s = await join();
    for (let i = 0; i < 200; i++) s.send({ type: 'request_status_nothing' });
    await s.until((m) => m.type === 'error' && m.code === 'rate_limited');
    await new Promise((ok) => realSetTimeout(ok, RATE_LIMITED_REPLY_MS + 100));
    const before = s.errors('rate_limited').length;
    s.send({ type: 'request_status_nothing' });
    await s.until(() => s.errors('rate_limited').length > before);
  });

  it('invalid JSON is counted in the general allowance, and answered once a second', async () => {
    const s = await join();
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
    const s = await join();
    const big = JSON.stringify({ type: 'message', content: 'x'.repeat(20 * 1024) });
    for (let i = 0; i < 100; i++) s.raw(big);
    await s.settle();
    expect(s.errors('message_too_large').length).toBeGreaterThanOrEqual(1);
    expect(s.errors('message_too_large').length).toBeLessThanOrEqual(2);
    expect(s.closed).toBeNull();
  });

  it('one socket being refused does not silence another', async () => {
    const noisy = await join();
    const quiet = await join();
    for (let i = 0; i < 300; i++) noisy.send({ type: 'request_status_nothing' });
    await noisy.until((m) => m.type === 'error' && m.code === 'rate_limited');
    quiet.send({ type: 'ping' });
    await quiet.until((m) => m.type === 'pong');
    for (let i = 0; i < 300; i++) quiet.send({ type: 'request_status_nothing' });
    await quiet.until((m) => m.type === 'error' && m.code === 'rate_limited');
  });
});

describe('the size of one frame', () => {
  const padded = (type: string, bytes: number, extra: object = {}) => {
    const base = JSON.stringify({ type, ...extra, data: '' });
    return JSON.stringify({ type, ...extra, data: 'A'.repeat(bytes - base.length) });
  };

  it('the payload cap is 1 MiB: twice the 512 KB voice chunk limit, the biggest legitimate frame', () => {
    expect(WS_MAX_PAYLOAD_BYTES).toBe(1024 * 1024);
  });

  it('a voice chunk of exactly 512 KB is taken (no reply, socket stays); a frame of 10 KB of another kind is taken', async () => {
    const s = await join();
    s.send({ type: 'voice_start', recordingId: 'r1' });
    s.raw(padded('voice_audio', 512 * 1024, { recordingId: 'r1' }));
    s.raw(padded('canvas_list', 10 * 1024));
    await s.settle();
    expect(s.errors('message_too_large')).toEqual([]);
    expect(s.closed).toBeNull();
  });

  it('a frame between the app limit and the cap gets message_too_large and the socket stays up', async () => {
    const s = await join();
    s.raw(padded('voice_audio', 600 * 1024));
    s.raw(padded('message', 900 * 1024));
    await s.until((m) => m.type === 'error' && m.code === 'message_too_large');
    await s.settle();
    expect(s.closed).toBeNull();
    s.send({ type: 'ping' });
    await s.until((m) => m.type === 'pong');
  });

  it('a frame over the cap closes that socket with 1009 and touches no other', async () => {
    const victim = await join();
    const other = await join();
    victim.raw(padded('voice_audio', WS_MAX_PAYLOAD_BYTES + 1));
    await victim.gone();
    expect(victim.closed!.code).toBe(1009);
    expect(other.closed).toBeNull();
    other.send({ type: 'ping' });
    await other.until((m) => m.type === 'pong');
    // the server is still taking new connections
    const again = await join();
    expect(again.closed).toBeNull();
  });

  it('a 5 MB frame is cut off at the cap (the server never holds the rest as one string)', async () => {
    const s = await join();
    s.raw(padded('message', 5 * 1024 * 1024));
    await s.gone();
    expect(s.closed!.code).toBe(1009);
  });
});
