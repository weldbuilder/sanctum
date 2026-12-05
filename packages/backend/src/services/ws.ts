import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage, Server as HTTPServer } from 'http';
import { parse as parseCookie } from 'cookie';
import crypto from 'crypto';
import { updateBlocking, UPDATE_BLOCK_NOTICE } from './update-block.js';
import type {
  ClientMessage,
  ServerMessage,
  Canvas,
  Thread,
  ThreadSummary,
} from '@sanctum/shared';
import {
  getDb,
  getWebSession,
  createMessage,
  getMessages,
  markMessagesRead,
  listThreads,
  getThread,
  createThread,
  updateThreadActivity,
  getTodayThread,
  getCurrentDailyThread,
  createCanvas,
  getCanvas,
  listCanvases,
  updateCanvasContent,
  updateCanvasTitle,
  deleteCanvas,
  addReaction,
  removeReaction,
  pinThread,
  unpinThread,
  threadToSummary,
} from './db.js';
import { AgentService, getActiveMessageId } from './agent.js';
import { Orchestrator } from './orchestrator.js';
import type { VoiceService } from './voice.js';
import { bindVoiceRecording, voiceTuning, type VoiceRecording } from './voice-recording.js';
import type { DiscordService } from './discord/index.js';
import type { TelegramService } from './telegram/index.js';
import { getSanctumConfig, boundOrigin } from '../config.js';
import { buildCommandRegistry, handleCommand } from './commands.js';
import { bindTenant, currentTenant, runInTenant, tenancyEnabled, tenantLocal, type TenantRuntime } from '../tenancy/context.js';
import { householdCompanion, isReservedHost, requestHost, resolveTenant, splitCompanionPath } from '../tenancy/resolve.js';
import { companionPath, householdMode, housePassword, houseSessions } from '../tenancy/house.js';

function getAllowedOrigins(): string[] {
  const config = getSanctumConfig();
  const port = config.server.port;
  const origins = new Set<string>([
    'http://localhost:5173',
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    'capacitor://localhost',
    'tauri://localhost',
  ]);
  // A server bound straight to a Tailscale or LAN address: the address people
  // open in the browser is an origin too. Without it every upgrade was a
  // silent 403 and the room just said "disconnected".
  const bound = boundOrigin(config.server);
  if (bound) origins.add(bound);
  for (const o of config.cors.origins) {
    origins.add(o);
  }
  // Tenant mode: the page of the tenant being upgraded is served from one of ITS hosts, so those hosts (and only those) are origins. Another
  // tenant's host is not, which is what keeps B's page from opening a socket to A's host.
  const rt = currentTenant();
  if (rt) for (const h of rt.hosts) { origins.add(`https://${h}`); origins.add(`http://${h}`); }
  return Array.from(origins);
}

const MAX_TEXT_MESSAGE_SIZE = 10 * 1024; // 10KB for text messages
const MAX_VOICE_MESSAGE_SIZE = 512 * 1024; // 512KB for voice audio chunks
/**
 * The most the socket library will accept in ONE frame before it closes that socket with 1009, without reading the rest. Its own default is 100 MiB,
 * and every frame was turned into a string and parsed before the checks above. The largest frame anything legitimate sends is a voice chunk, which
 * the app itself caps at 512 KB (MAX_VOICE_MESSAGE_SIZE; the real rooms and phone chunks are 4 to 21 KB: 250 ms and 1 s of opus). Every other frame
 * (messages, reads, reactions) is capped at 10 KB. This is twice the largest, so a frame between the app's limit and this still gets the
 * `message_too_large` reply and keeps its socket.
 */
export const WS_MAX_PAYLOAD_BYTES = 2 * MAX_VOICE_MESSAGE_SIZE;
// The per-recording voice limits (idle time, bytes, chunks, length, frames a minute) live in voice-recording.ts, which this module uses for every socket.
export { VOICE_IDLE_MS, MAX_RECORDING_BYTES, VOICE_MAX_MS, MAX_RECORDING_CHUNKS, VOICE_FRAMES_PER_MIN, SOCKET_AUDIO_BUDGET_BYTES, MAX_TRANSCRIPTIONS_IN_FLIGHT, PROCESS_AUDIO_BUDGET_BYTES, VOICE_TRANSCRIBE_TIMEOUT_MS } from './voice-recording.js';
/**
 * A socket that is refusing frames (too many, too big, not JSON) tells the client so at most once per this many ms, per kind of refusal; the
 * other refused frames are dropped without a word. One reply per refused frame turned a flood of frames into a flood of replies (20,000 frames
 * drew 19,892 replies and kept the server busy for 30 s).
 */
export const RATE_LIMITED_REPLY_MS = 1000;

/**
 * Open sockets one person may hold at a time (per registry: per tenant in tenant mode, per companion in household mode). The 13th is refused with
 * close code 1013 and is never registered. Twelve is every window and device a person realistically has open, with room to spare; it exists so
 * a reconnect loop gone wrong, or a script holding the person's cookie, cannot grow the server's sockets without end. Every one of these sockets
 * passed the origin and session checks first, so a visitor who is not signed in cannot take a slot.
 */
export const MAX_SOCKETS_PER_USER = 12;
/** Why the 13th is refused. Plain words; the rooms app words its own sentence from the close code. */
export const SOCKET_REFUSED_CODE = 1013;
export const SOCKET_REFUSED_REASON = 'Too many windows are open';
/**
 * A socket is taken for dead (and ended to make room) only on strong evidence, and a slow link is not dead: when a 13th connection arrives and
 * no place is free, the server pings the sockets that hold no recording and waits for their pongs. If every one answers (however slowly,
 * within this long) the newcomer is refused at once and no socket is touched. A socket still silent after this long, or one the ordinary 30 s
 * heartbeat has already been waiting on for this long, is ended. Eight seconds is the patience the phone's own liveness check gives, so a
 * link that works for the app works for the cap. The probe uses its own bookkeeping and never touches the heartbeat's `isAlive`.
 * When in doubt the newcomer is refused: that costs one retry, ending a live window costs the person their place.
 */
export const SOCKET_PROBE_MS = 8000;
/** The numbers read at run time; only tests change them. */
export const socketTuning = { probeMs: SOCKET_PROBE_MS };
/** Newcomers that may wait for a probe at the same time, per registry. Past this a newcomer is refused at once, so a flood of connections holds nothing. */
export const MAX_WAITING_NEWCOMERS = 4;
const COOKIE_NAME = 'sanctum_session';

interface ExtendedWebSocket extends WebSocket {
  isAlive: boolean;
  userId: string;
  voiceModeEnabled: boolean;
  voice: VoiceRecording;
  audioMimeType: string;
  deviceType: 'mobile' | 'desktop' | 'unknown';
  userAgent: string;
  tabVisible: boolean;
  messageCount: number;
  messageWindowStart: number;
  prosodyAbort: AbortController | null;
  /** When the heartbeat (or a probe) last pinged this socket; with `isAlive` false it says how long the socket has been silent. */
  pingedAt: number;
  /** Free this socket's slot now (close, error and terminate all call it). */
  release: () => void;
  /** When each kind of refusal (an error code) was last answered on this socket, for RATE_LIMITED_REPLY_MS. */
  refusedAt: Map<string, number>;
  /** Tenant mode: the tenant this socket was upgraded for. Set once at connection, never reassigned. */
  tenant?: TenantRuntime;
}

function parseDeviceType(ua: string): 'mobile' | 'desktop' | 'unknown' {
  if (!ua) return 'unknown';
  if (/iPhone|iPad|iPod|Android|Mobile|webOS|BlackBerry|Opera Mini|IEMobile/i.test(ua)) {
    return 'mobile';
  }
  if (/Mozilla|Chrome|Safari|Firefox|Edge|Opera/i.test(ua)) {
    return 'desktop';
  }
  return 'unknown';
}

class ConnectionRegistry {
  private connections = new Map<string, Set<ExtendedWebSocket>>();
  private _lastUserActivity: Date = new Date();
  private _lastUserWebActivity: Date = new Date(0);

  add(userId: string, ws: ExtendedWebSocket): void {
    if (!this.connections.has(userId)) {
      this.connections.set(userId, new Set());
    }
    this.connections.get(userId)!.add(ws);
    if (userId === 'user') {
      this._lastUserActivity = new Date();
      this._lastUserWebActivity = new Date();
    }
  }

  remove(userId: string, ws: ExtendedWebSocket): void {
    const userConnections = this.connections.get(userId);
    if (userConnections) {
      userConnections.delete(ws);
      if (userConnections.size === 0) {
        this.connections.delete(userId);
      }
    }
  }

  /** Sockets of this user that count against the cap: the open ones. A socket that is closing has already given its place up. */
  countOpen(userId: string): number {
    let n = 0;
    for (const ws of this.connections.get(userId) ?? []) if (ws.readyState === WebSocket.OPEN) n++;
    return n;
  }

  /**
   * Terminate this user's sockets that the ordinary heartbeat has been waiting on (pinged, no pong) for at least socketTuning.probeMs and that
   * hold no open recording, and free their slots at once. Only the heartbeat's own flags are read; a probe never sets them.
   */
  reapGhosts(userId: string, now = Date.now()): number {
    let reaped = 0;
    for (const ws of [...(this.connections.get(userId) ?? [])]) {
      if (ws.isAlive || now - ws.pingedAt < socketTuning.probeMs || ws.voice.open) continue;
      this.connections.get(userId)?.delete(ws);
      try { ws.terminate(); } catch { /* already gone */ }
      reaped++;
    }
    return reaped;
  }

  /** Is there a free place for this user? A plain count: nothing is ended to answer it. */
  hasRoom(userId: string): boolean {
    return this.countOpen(userId) < MAX_SOCKETS_PER_USER;
  }

  private probing: Promise<void> | null = null;
  private waiting = 0;
  /**
   * Ping every open socket of this user that holds no recording (a recording's socket is never pinged or ended for this). Resolves as soon as
   * every one has answered, or after socketTuning.probeMs, when the ones still silent are terminated and their places freed. One probe at a time
   * per registry; a crowd of connections arriving together shares it. It keeps its own list and listeners: the heartbeat's flags are not used.
   */
  probe(userId: string): Promise<void> {
    if (this.probing) return this.probing;
    const pending = new Set<ExtendedWebSocket>();
    for (const ws of this.connections.get(userId) ?? []) if (ws.readyState === WebSocket.OPEN && !ws.voice.open) pending.add(ws);
    if (pending.size === 0) return Promise.resolve();
    this.probing = new Promise<void>((ok) => {
      const cleanups: Array<() => void> = [];
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (): void => {
        if (timer) clearTimeout(timer);
        for (const c of cleanups) c();
        for (const ws of pending) {
          // Still silent, and still holds no recording (one may have started meanwhile).
          if (ws.voice.open) continue;
          this.connections.get(userId)?.delete(ws);
          try { ws.terminate(); } catch { /* already gone */ }
        }
        this.probing = null;
        ok();
      };
      for (const ws of [...pending]) {
        const answered = (): void => { pending.delete(ws); if (pending.size === 0) finish(); };
        // Any sign of life counts: a pong, or any frame the socket sent (a busy link may deliver one before the other), or it closing.
        ws.once('pong', answered);
        ws.once('message', answered);
        ws.once('close', answered);
        cleanups.push(() => { ws.off('pong', answered); ws.off('message', answered); ws.off('close', answered); });
        try { ws.ping(); } catch { pending.delete(ws); }
      }
      // (finish never runs inside this executor: `this.probing` is not assigned yet.)
      timer = setTimeout(finish, pending.size === 0 ? 0 : socketTuning.probeMs);
      timer.unref?.();
    });
    return this.probing;
  }

  /**
   * A place for a newcomer: at once if one is free. Only when the places are full is anything ended: first the sockets the heartbeat has already
   * waited on for the patience, then (if the newcomer may wait) the ones that stay silent through a probe. A newcomer that gives up (`abort`)
   * frees its waiting place at once.
   */
  async admit(userId: string, abort?: AbortSignal): Promise<boolean> {
    if (this.hasRoom(userId)) return true;
    this.reapGhosts(userId);
    if (this.hasRoom(userId)) return true;
    if (this.waiting >= MAX_WAITING_NEWCOMERS || abort?.aborted) return false;
    this.waiting++;
    let released = false;
    const release = (): void => { if (!released) { released = true; this.waiting--; } };
    abort?.addEventListener('abort', release, { once: true });
    try { await this.probe(userId); } finally { release(); abort?.removeEventListener('abort', release); }
    if (abort?.aborted) return false;
    return this.hasRoom(userId);
  }

  touchUserActivity(): void {
    this._lastUserActivity = new Date();
  }

  touchUserWebActivity(): void {
    this._lastUserWebActivity = new Date();
  }

  minutesSinceLastUserWebActivity(): number {
    return (Date.now() - this._lastUserWebActivity.getTime()) / 60000;
  }

  broadcast(message: ServerMessage): void {
    const messageStr = JSON.stringify(message);
    for (const connections of this.connections.values()) {
      for (const ws of connections) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(messageStr);
        }
      }
    }
  }

  broadcastExcept(excludeWs: WebSocket, message: ServerMessage): void {
    const messageStr = JSON.stringify(message);
    for (const connections of this.connections.values()) {
      for (const ws of connections) {
        if (ws !== excludeWs && ws.readyState === WebSocket.OPEN) {
          ws.send(messageStr);
        }
      }
    }
  }

  /** Close every socket this registry holds (a tenant being parked). The sockets remove themselves through their own close handlers. */
  closeAll(code: number, reason: string): number {
    let closed = 0;
    for (const connections of [...this.connections.values()]) {
      for (const ws of [...connections]) {
        try { ws.close(code, reason); closed++; } catch { /* already going away */ }
      }
    }
    return closed;
  }

  getCount(): number {
    let count = 0;
    for (const connections of this.connections.values()) {
      count += connections.size;
    }
    return count;
  }

  hasConnections(): boolean {
    return this.getCount() > 0;
  }

  isUserConnected(): boolean {
    const userConns = this.connections.get('user');
    return !!userConns && userConns.size > 0;
  }

  getLastUserActivity(): Date {
    return this._lastUserActivity;
  }

  minutesSinceLastUserActivity(): number {
    return (Date.now() - this._lastUserActivity.getTime()) / 60000;
  }

  getConnectionsForUser(userId: string): ExtendedWebSocket[] {
    const conns = this.connections.get(userId);
    if (!conns) return [];
    return Array.from(conns).filter(ws => ws.readyState === WebSocket.OPEN);
  }

  getUserDeviceType(): 'mobile' | 'desktop' | 'unknown' {
    const conns = this.getConnectionsForUser('user');
    if (conns.length === 0) return 'unknown';
    // Return device type of most recent connection (last in set)
    return conns[conns.length - 1].deviceType;
  }

  isUserTabVisible(): boolean {
    const conns = this.getConnectionsForUser('user');
    return conns.some(c => c.tabVisible);
  }

  getUserPresenceState(): 'active' | 'idle' | 'offline' {
    if (!this.isUserConnected()) return 'offline';
    if (!this.isUserTabVisible()) return 'idle';
    if (this.minutesSinceLastUserActivity() < 5) return 'active';
    return 'idle';
  }
}

// One registry per tenant in tenant mode (so a broadcast reaches that tenant's sockets and nobody else's), one for the process otherwise.
// `registry` stays ONE exported object whose methods delegate, so the modules that import it (and hold it) do not change.
const registryLocal = tenantLocal(() => new ConnectionRegistry());
const reg = (): ConnectionRegistry => registryLocal.get();

class RegistryFacade {
  add(userId: string, ws: ExtendedWebSocket): void { reg().add(userId, ws); }
  remove(userId: string, ws: ExtendedWebSocket): void { reg().remove(userId, ws); }
  countOpen(userId: string): number { return reg().countOpen(userId); }
  reapGhosts(userId: string): number { return reg().reapGhosts(userId); }
  probe(userId: string): Promise<void> { return reg().probe(userId); }
  hasRoom(userId: string): boolean { return reg().hasRoom(userId); }
  admit(userId: string, abort?: AbortSignal): Promise<boolean> { return reg().admit(userId, abort); }
  touchUserActivity(): void { reg().touchUserActivity(); }
  touchUserWebActivity(): void { reg().touchUserWebActivity(); }
  minutesSinceLastUserWebActivity(): number { return reg().minutesSinceLastUserWebActivity(); }
  broadcast(message: ServerMessage): void { reg().broadcast(message); }
  broadcastExcept(excludeWs: WebSocket, message: ServerMessage): void { reg().broadcastExcept(excludeWs, message); }
  getCount(): number { return reg().getCount(); }
  closeAll(code: number, reason: string): number { return reg().closeAll(code, reason); }
  hasConnections(): boolean { return reg().hasConnections(); }
  isUserConnected(): boolean { return reg().isUserConnected(); }
  getLastUserActivity(): Date { return reg().getLastUserActivity(); }
  minutesSinceLastUserActivity(): number { return reg().minutesSinceLastUserActivity(); }
  getConnectionsForUser(userId: string): ExtendedWebSocket[] { return reg().getConnectionsForUser(userId); }
  getUserDeviceType(): 'mobile' | 'desktop' | 'unknown' { return reg().getUserDeviceType(); }
  isUserTabVisible(): boolean { return reg().isUserTabVisible(); }
  getUserPresenceState(): 'active' | 'idle' | 'offline' { return reg().getUserPresenceState(); }
}
export const registry = new RegistryFacade();

function threadsToSummaries(threads: Thread[]): ThreadSummary[] {
  return threads.map(threadToSummary);
}

function sendError(ws: WebSocket, code: string, message: string): void {
  const msg: ServerMessage = { type: 'error', code, message };
  ws.send(JSON.stringify(msg));
}

/** Answer a REFUSED frame: at most one reply per RATE_LIMITED_REPLY_MS per code on this socket; any other refused frame is dropped silently. */
export function refuseFrame(ws: ExtendedWebSocket, code: string, message: string, now = Date.now()): void {
  const last = ws.refusedAt.get(code);
  if (last !== undefined && now - last < RATE_LIMITED_REPLY_MS) return;
  ws.refusedAt.set(code, now);
  if (ws.readyState === WebSocket.OPEN) sendError(ws, code, message);
}

// Per tenant in tenant mode (each tenant's own keys); the one module value otherwise.
const voiceLocal = tenantLocal<VoiceService | null>(() => null);
const voiceInstance = (): VoiceService | null => voiceLocal.get();

/** The current voice service (the tenant's own in tenant mode), or null. */
export function getVoiceService(): VoiceService | null { return voiceInstance(); }

/** True when any open socket for the user is in voice mode (the auto-TTS path already speaks the reply there). */
export function isVoiceModeActive(userId = 'user'): boolean {
  return registry.getConnectionsForUser(userId).some((c) => c.voiceModeEnabled);
}

export function setVoiceService(vs: VoiceService): void {
  voiceLocal.set(vs);
}

export interface GatewayServices {
  discord?: DiscordService | null;
  telegram?: TelegramService | null;
}

const gatewayLocal = tenantLocal<GatewayServices>(() => ({}));

export function setGatewayServices(services: GatewayServices): void {
  gatewayLocal.set(services);
}

export function createWebSocketServer(server: HTTPServer, agentService?: AgentService, orchestratorParam?: Orchestrator): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD_BYTES });
  // (Tenant mode: no process-level agent; each connection uses its own tenant's, below.)
  const processAgent = tenancyEnabled() ? null : (agentService ?? new AgentService());

  // The tenant a socket was upgraded for, carried from the upgrade to the connection handler. Never changes after that.
  const upgradedFor = new WeakMap<IncomingMessage, TenantRuntime>();

  // Handle upgrade
  server.on('upgrade', (request: IncomingMessage, socket, head) => {
    if (!tenancyEnabled()) { handleUpgrade(request, socket, head); return; }
    if (householdMode()) {
      // Household mode: the companion is the path prefix, `/c/<id>/ws` and nothing else (no host is read). The session cookie is the house's, checked in
      // handleUpgrade against the house store; the origin list is the same as ever (one host).
      const path = (request.url ?? '').split('?')[0];
      // HTTP refuses `//`, `..` and encoded slashes in the path (resolve.ts); the socket does too.
      if (/\/\/|\/\.\.?(\/|$)|\\|%2f|%5c/i.test(path)) { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
      const split = splitCompanionPath(path);
      if (!split || split.rest.replace(/\/+$/, '') !== '/ws') { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
      const found = householdCompanion(split.id);
      if (!found) { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
      if ('unavailable' in found) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
      upgradedFor.set(request, found.rt);
      runInTenant(found.rt, () => handleUpgrade(request, socket, head));
      return;
    }
    // Tenant mode: the tenant comes from the request's host (the same rule as HTTP: requestHost, never req.hostname), decided once here.
    // An unclaimed host with no default, or a host that belongs to a tenant that did not start, is not served.
    const host = requestHost(request.headers);
    if (isReservedHost(host)) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
    const rt = resolveTenant({ host });
    if (!rt) { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
    upgradedFor.set(request, rt);
    // The origin check, the session check (that tenant's database and password) and the handshake all run as that tenant.
    runInTenant(rt, () => handleUpgrade(request, socket, head));
  });

  function handleUpgrade(request: IncomingMessage, socket: import('stream').Duplex, head: Buffer): void {
    const origin = request.headers.origin;
    const allowedOrigins = getAllowedOrigins();

    // Origin check — every connection must carry an allowed origin. (No loopback
    // origin-exemption: behind cloudflared, public WS upgrades arrive FROM
    // loopback, so a source-IP exemption is a bypass. The browser sends a real
    // Origin; reject anything not on the allowlist regardless of source IP.)
    if (!origin || !allowedOrigins.includes(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    // Session check — required UNCONDITIONALLY (not gated on a password being
    // set). Mirrors the HTTP authMiddleware fail-closed posture: read the
    // password + AUTH_DEV_OPEN fresh each upgrade (config is loaded once, but
    // env is read live) so an un-configured app cannot be reached over WS.
    const appPassword = householdMode() ? housePassword() : getSanctumConfig().auth.password;
    // The local-dev escape hatch never applies in tenant mode (the same rule as middleware/auth.ts devOpen()): one process variable
    // must not open every tenant's socket.
    const devOpen = !tenancyEnabled() && process.env.AUTH_DEV_OPEN === 'true';

    if (!appPassword) {
      // FAIL CLOSED: no password → no valid session can exist → reject, unless
      // the explicit local-dev escape hatch is on.
      if (!devOpen) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
        socket.destroy();
        return;
      }
    } else {
      const cookieHeader = request.headers.cookie;
      if (!cookieHeader) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const cookies = parseCookie(cookieHeader);
      const sessionToken = cookies[COOKIE_NAME];

      if (!sessionToken) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const session = householdMode() ? houseSessions().get(sessionToken) : getWebSession(sessionToken);
      if (!session || new Date(session.expires_at) < new Date()) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    // The place is decided BEFORE the handshake completes: a newcomer that has to wait for the probe stays "connecting" (it cannot send anything,
    // and does not look connected) and then either gets its place or is told 1013. A refused socket is accepted only to be closed with that code.
    const proceed = (ok: boolean): void => {
      wss.handleUpgrade(request, socket, head, (ws) => {
        if (!ok) {
          ws.on('error', () => {});
          try { ws.close(SOCKET_REFUSED_CODE, SOCKET_REFUSED_REASON); } catch { ws.terminate(); }
          return;
        }
        wss.emit('connection', ws, request);
      });
    };
    if (registry.hasRoom('user')) { proceed(true); return; }
    const gone = new AbortController();
    // A compliant client sends nothing before the 101, so any byte from a waiting newcomer ends it (and frees its waiting place) at once: that also
    // bounds what a misbehaving one can make the server read to a single chunk. Listening also lets a hang-up (FIN or RST) be seen: an upgraded
    // socket is otherwise not read until the handshake completes, and the http server keeps its half open after a FIN, so end it ourselves.
    const hangUp = (): void => { gone.abort(); socket.destroy(); };
    const onClose = (): void => gone.abort();
    const settle = (): void => { socket.off('data', hangUp); socket.off('end', hangUp); socket.off('close', onClose); };
    socket.once('close', onClose);
    socket.on('end', hangUp);
    socket.on('data', hangUp);
    socket.on('error', () => {});
    if (head.length > 0) { hangUp(); return; }
    void registry.admit('user', gone.signal).then((ok) => { settle(); if (!gone.signal.aborted && !socket.destroyed) proceed(ok); }, () => { settle(); socket.destroy(); });
  }

  // Connection handler (tenant mode: entered as the tenant the upgrade resolved, whatever store the handshake callback runs in)
  wss.on('connection', (ws: WebSocket, request: IncomingMessage) => {
    const rt = upgradedFor.get(request);
    if (rt) runInTenant(rt, () => onConnection(ws, request, rt));
    else onConnection(ws, request, undefined);
  });

  function onConnection(ws: WebSocket, request: IncomingMessage, rt: TenantRuntime | undefined): void {
    const extWs = ws as ExtendedWebSocket;
    // Every listener below runs later, from the socket's own events, outside any store: bind each to this socket's tenant. Off: the function itself.
    const bind = <A extends unknown[], R>(fn: (...args: A) => R): ((...args: A) => R) => (rt ? bindTenant(rt, fn) : fn);
    const agent = (rt ? rt.services.agentService : processAgent) as AgentService;
    // Tenant mode: this tenant's own orchestrator (the createWebSocketServer parameter is the process's, absent in tenant mode).
    const orchestrator = (rt ? rt.services.orchestrator : orchestratorParam) as Orchestrator | undefined;
    extWs.isAlive = true;
    if (rt) extWs.tenant = rt;
    extWs.userId = 'user';
    extWs.voiceModeEnabled = false;
    extWs.voice = bindVoiceRecording(extWs); // ends and frees itself on close and error
    extWs.audioMimeType = 'audio/webm';
    extWs.userAgent = request.headers['user-agent'] || '';
    extWs.deviceType = parseDeviceType(extWs.userAgent);
    extWs.tabVisible = true;
    extWs.messageCount = 0;
    extWs.messageWindowStart = Date.now();
    extWs.prosodyAbort = null;
    extWs.refusedAt = new Map();

    extWs.pingedAt = 0;
    extWs.release = bind(() => registry.remove(extWs.userId, extWs));

    // The place was decided at the upgrade. Two upgrades that were both told yes in the same instant can still arrive here with only one place
    // left: the later one is refused here, so the cap holds however connections interleave.
    if (registry.countOpen(extWs.userId) >= MAX_SOCKETS_PER_USER) {
      extWs.on('error', () => {});
      try { extWs.close(SOCKET_REFUSED_CODE, SOCKET_REFUSED_REASON); } catch { extWs.terminate(); }
      return;
    }
    admitted();
    return;

    function admitted(): void {
    registry.add(extWs.userId, extWs);

    // Send connected message with thread list and status.
    // Ensure today's daily thread exists so the Daily tab always resolves.
    const today = getCurrentDailyThread();
    const threads = listThreads({ includeArchived: false });

    const connectedMsg: ServerMessage = {
      type: 'connected',
      sessionStatus: agent.getPresenceStatus(),
      threads: threadsToSummaries(threads),
      activeThreadId: today?.id ?? null,
      commands: buildCommandRegistry(),
    };
    extWs.send(JSON.stringify(connectedMsg));

    // Send canvas list
    const canvases = listCanvases();
    if (canvases.length > 0) {
      const canvasListMsg: ServerMessage = { type: 'canvas_list', canvases };
      extWs.send(JSON.stringify(canvasListMsg));
    }

    // Heartbeat
    extWs.on('pong', () => {
      extWs.isAlive = true;
    });

    // The general allowance: 120 frames in a minute (a fixed window). False when this frame is over it.
    const countGeneral = (): boolean => {
      const now = Date.now();
      if (now - extWs.messageWindowStart > 60000) {
        extWs.messageCount = 0;
        extWs.messageWindowStart = now;
      }
      extWs.messageCount++;
      return extWs.messageCount <= 120;
    };

    // Message handler
    extWs.on('message', bind(async (data: Buffer) => {
      try {
        // Peek at message type for size limit selection
        const rawMessage = data.toString();
        let msgType: string | undefined;
        let peekId: unknown;
        try {
          const peek = JSON.parse(rawMessage);
          msgType = peek?.type;
          peekId = peek?.recordingId;
        } catch {
          // Not JSON: counted like any other frame (a flood of them is limited), and answered at most once a second.
          if (!countGeneral()) refuseFrame(extWs, 'rate_limited', 'Too many messages');
          else refuseFrame(extWs, 'invalid_message', 'Invalid JSON');
          return;
        }

        // Voice frames have their own per-socket allowance, which a new voice_start does not reset. Audio frames come several a second, so
        // they count only there; start and stop are rare and count in both.
        // A stop is never refused by this allowance: it frees memory and ends the flow.
        if (typeof msgType === 'string' && msgType.startsWith('voice_') && msgType !== 'voice_mode' && msgType !== 'voice_interrupt' && msgType !== 'voice_stop') {
          if (!extWs.voice.allowFrame()) {
            // The open recording is missing frames now: a few are dropped, past that it ends with the true reason. Either way that is
            // the whole answer for an audio frame (no second 'rate_limited' on top).
            if (msgType === 'voice_audio' && extWs.voice.refusedForRate() !== 'none') return;
            refuseFrame(extWs, 'rate_limited', 'Too many messages');
            return;
          }
        }

        // A stop for the recording that is open is always taken, by either limit: it only ends work and frees memory. Any other stop is counted.
        const stopsOpenRecording = msgType === 'voice_stop' && extWs.voice.namesOpen(peekId);

        // Rate limit (120 msgs/min, exempt system messages)
        if (msgType !== 'pong' && msgType !== 'visibility' && msgType !== 'voice_audio' && !stopsOpenRecording) {
          if (!countGeneral()) {
            refuseFrame(extWs, 'rate_limited', 'Too many messages');
            return;
          }
        }

        const maxSize = msgType === 'voice_audio' ? MAX_VOICE_MESSAGE_SIZE : MAX_TEXT_MESSAGE_SIZE;
        if (data.length > maxSize) {
          refuseFrame(extWs, 'message_too_large', `Message exceeds ${maxSize / 1024}KB limit`);
          return;
        }

        const clientMsg = JSON.parse(rawMessage) as ClientMessage;
        if (!clientMsg || typeof clientMsg !== 'object') { refuseFrame(extWs, 'invalid_message', 'Invalid message'); return; }

        switch (clientMsg.type) {
          case 'ping':
            extWs.send(JSON.stringify({ type: 'pong' }));
            break;
          case 'message':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            await handleMessageSend(clientMsg, extWs, agent);
            break;
          case 'sync':
            handleSync(clientMsg, extWs);
            break;
          case 'read':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleRead(clientMsg);
            break;
          case 'switch_thread':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleSwitchThread(clientMsg, extWs);
            break;
          case 'create_thread':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleCreateThread(clientMsg);
            break;
          case 'request_status':
            handleRequestStatus(extWs, agent, orchestrator);
            break;
          case 'voice_start':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleVoiceStart(extWs, clientMsg);
            break;
          case 'voice_audio':
            handleVoiceAudio(extWs, clientMsg);
            break;
          case 'voice_stop':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            await handleVoiceStop(extWs, agent, clientMsg);
            break;
          case 'voice_mode':
            handleVoiceMode(extWs, clientMsg);
            break;
          case 'voice_interrupt':
            // Client wants to stop TTS playback — no server action needed
            break;
          case 'canvas_create':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleCanvasCreate(clientMsg, extWs);
            break;
          case 'canvas_update':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleCanvasUpdate(clientMsg, extWs);
            break;
          case 'canvas_update_title':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleCanvasUpdateTitle(clientMsg, extWs);
            break;
          case 'canvas_delete':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleCanvasDelete(clientMsg, extWs);
            break;
          case 'canvas_list':
            handleCanvasList(extWs);
            break;
          case 'add_reaction':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleAddReaction(clientMsg, extWs);
            break;
          case 'remove_reaction':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleRemoveReaction(clientMsg, extWs);
            break;
          case 'pin_thread':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handlePinThread(clientMsg);
            break;
          case 'unpin_thread':
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            handleUnpinThread(clientMsg);
            break;
          case 'visibility':
            extWs.tabVisible = clientMsg.visible;
            break;
          case 'stop_generation':
            agent.stopGeneration();
            break;
          case 'mcp_reconnect': {
            const result = await agent.reconnectMcpServer(clientMsg.serverName);
            if (result.success) {
              registry.broadcast({ type: 'mcp_status_updated', servers: agent.getMcpStatus() });
            } else {
              sendError(extWs, 'mcp_error', result.error || 'Reconnect failed');
            }
            break;
          }
          case 'mcp_toggle': {
            const result = await agent.toggleMcpServer(clientMsg.serverName, clientMsg.enabled);
            if (result.success) {
              registry.broadcast({ type: 'mcp_status_updated', servers: agent.getMcpStatus() });
            } else {
              sendError(extWs, 'mcp_error', result.error || 'Toggle failed');
            }
            break;
          }
          case 'rewind_files': {
            const result = await agent.rewindFiles(clientMsg.userMessageId, clientMsg.dryRun);
            const rewindMsg: import('@sanctum/shared').ServerMessage = {
              type: 'rewind_result',
              canRewind: result.canRewind,
              filesChanged: result.filesChanged,
              insertions: result.insertions,
              deletions: result.deletions,
              error: result.error,
            };
            extWs.send(JSON.stringify(rewindMsg));
            break;
          }
          case 'command': {
            registry.touchUserActivity();
            registry.touchUserWebActivity();
            const cmdResult = await handleCommand(
              clientMsg.name,
              clientMsg.args,
              clientMsg.threadId,
              { agent, orchestrator, registry },
            );
            extWs.send(JSON.stringify(cmdResult));

            // If command created/renamed a thread, broadcast updated list
            if (clientMsg.name === 'new' || clientMsg.name === 'rename') {
              const updatedThreads = listThreads({ includeArchived: false });
              registry.broadcast({ type: 'thread_list', threads: threadsToSummaries(updatedThreads) });
            }
            break;
          }
          default:
            console.warn('Unhandled message type:', (clientMsg as any).type);
        }
      } catch (error) {
        console.error('Error processing WebSocket message:', error);
        refuseFrame(extWs, 'invalid_message', 'Invalid message format');
      }
    }));

    extWs.on('close', bind(() => {
      if (extWs.prosodyAbort) {
        extWs.prosodyAbort.abort();
        extWs.prosodyAbort = null;
      }
      extWs.release();
    }));

    extWs.on('error', bind((error: Error) => {
      console.error('WebSocket error:', error);
      extWs.release();
    }));
    }
  }

  // Heartbeat interval — terminate dead connections every 30s
  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((ws) => {
      const extWs = ws as ExtendedWebSocket;
      if (!extWs.isAlive) {
        extWs.release?.();
        return extWs.terminate();
      }
      extWs.isAlive = false;
      extWs.pingedAt = Date.now();
      extWs.ping();
    });
  }, 30000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  return wss;
}

// --- Handlers ---

async function handleMessageSend(
  msg: Extract<ClientMessage, { type: 'message' }>,
  ws: ExtendedWebSocket,
  agentService: AgentService
): Promise<void> {
  // An in-app update is installing, building or restarting: say so, in one line, and take nothing in (the person re-sends when it is over).
  if (updateBlocking()) { sendError(ws, 'update_running', UPDATE_BLOCK_NOTICE); return; }
  const now = new Date().toISOString();
  const config = getSanctumConfig();

  // Resolve thread
  let thread: Thread | null = null;
  if (msg.threadId) {
    thread = getThread(msg.threadId);
  } else {
    // No explicit thread → today's deterministic daily thread (get-or-create).
    thread = getCurrentDailyThread();
  }

  if (!thread) {
    sendError(ws, 'thread_not_found', 'Thread not found');
    return;
  }

  // Normalize any attachments into a stable on-message shape BEFORE persisting.
  // The frontend bubble reads `message.metadata.attachments` to render
  // thumbnails / audio players / file chips, so the persisted user message must
  // carry the attachment array in a predictable form that survives reload (it is
  // stored in the message's metadata JSON column and replayed by
  // GET /api/threads/:id/messages). We keep all other metadata (e.g. prosody) intact.
  const rawAttachments = (msg.metadata as any)?.attachments as Array<{
    fileId: string; filename?: string; mimeType?: string; size?: number;
    url?: string; contentType?: string;
  }> | undefined;

  let persistMetadata: Record<string, unknown> | undefined = msg.metadata;
  if (rawAttachments && rawAttachments.length > 0) {
    const normalizedAttachments = rawAttachments.map(a => ({
      fileId: a.fileId,
      filename: a.filename ?? '',
      // contentType is the render kind the bubble switches on: image | audio | file
      contentType: (a.contentType as 'image' | 'audio' | 'file') ?? 'file',
      url: a.url ?? companionPath(`/api/files/${a.fileId}`),
      ...(a.mimeType ? { mimeType: a.mimeType } : {}),
      ...(typeof a.size === 'number' ? { size: a.size } : {}),
    }));
    persistMetadata = { ...(msg.metadata as Record<string, unknown>), attachments: normalizedAttachments };
  }

  // Store user's message
  const userMessage = createMessage({
    id: crypto.randomUUID(),
    threadId: thread.id,
    role: 'user',
    content: msg.content,
    contentType: msg.contentType || 'text',
    metadata: persistMetadata,
    replyToId: msg.replyToId,
    createdAt: now,
  });

  // Mark as delivered + read (companion's system received it and will process it)
  getDb().prepare('UPDATE messages SET delivered_at = ?, read_at = ? WHERE id = ?').run(now, now, userMessage.id);
  userMessage.delivered_at = now;
  userMessage.read_at = now;

  updateThreadActivity(thread.id, now, false);

  // Broadcast user's message to all devices (with delivery/read status)
  registry.broadcast({ type: 'message', message: userMessage });

  // Build agent prompt
  let agentPrompt = msg.content;

  // Attachments to surface to the model via a filepath note (+ Read tool),
  // resolved from uploaded fileIds inside the agent. Populated in the attachment
  // branches below; passed to processMessage which folds the path note into the
  // agent prompt. contentType rides along so the note labels image/audio/file.
  const agentImages: Array<{ fileId: string; filename?: string; contentType?: 'image' | 'audio' | 'file' }> = [];

  // Check for batched attachments (multiple files sent together)
  const batchAttachments = (msg.metadata as any)?.attachments as Array<{
    fileId: string; filename: string; mimeType: string; size: number;
    url: string; contentType: 'image' | 'audio' | 'file';
  }> | undefined;

  // Voice messages carry their recorded audio as an attachment for inline
  // playback, but the agent prompt must stay the spoken transcript (+prosody) —
  // NOT be rewritten into "X sent an audio file" framing. Detect and skip the
  // file-prompt rebuild for voice; the attachment is still persisted above.
  const isVoiceMessage = (msg.metadata as any)?.source === 'voice';

  if (batchAttachments && batchAttachments.length > 0 && !isVoiceMessage) {
    // NOTE: attachments are persisted on the parent user message's
    // metadata.attachments (normalized above) — the bubble renders them inline
    // from there. We deliberately do NOT create separate per-file messages
    // (that would double-render once the bubble reads metadata.attachments).

    // ALL attachment kinds (image / audio / file) are surfaced to the model the
    // same way: a filepath note injected into the agent prompt by
    // buildAttachmentNote (see agent.ts), pointing at each file's absolute
    // on-disk path with an instruction to Read it. We just collect the fileIds +
    // their kind here; the agent resolves the real paths and builds the note.
    for (const a of batchAttachments) {
      agentImages.push({ fileId: a.fileId, filename: a.filename, contentType: a.contentType });
    }

    // The agent prompt itself is just the user's typed message (or empty). The path
    // note is appended downstream — keeping it out of agentPrompt means it never
    // leaks into the persisted/displayed user message.
    agentPrompt = msg.content?.trim() ?? '';
  } else {
    // Single message (no batch) — handle non-text content types. Like the batch
    // path, image / audio / file all flow through the same filepath note: we push
    // the fileId + kind into agentImages and let buildAttachmentNote (agent.ts)
    // resolve the absolute path and tell the agent to Read it. agentPrompt stays
    // the user's typed message (or empty) so the path note never leaks into their bubble.
    const ct = msg.contentType || 'text';
    if (ct !== 'text' && msg.metadata) {
      const meta = msg.metadata as Record<string, unknown>;
      const fileId = meta.fileId as string | undefined;
      const filename = meta.filename as string | undefined;

      if (fileId && (ct === 'image' || ct === 'audio' || ct === 'file')) {
        agentImages.push({ fileId, filename, contentType: ct });
        agentPrompt = msg.content?.trim() ?? '';
      }
    }
  }

  // Prepend prosody tone context if present
  if (msg.metadata && typeof msg.metadata === 'object') {
    const prosody = (msg.metadata as Record<string, unknown>).prosody as Record<string, number> | undefined;
    if (prosody && Object.keys(prosody).length > 0) {
      const toneEntries = Object.entries(prosody)
        .map(([emotion, score]) => `${emotion}: ${score}`)
        .join(', ');
      agentPrompt = `[Voice tone — ${toneEntries}]\n${agentPrompt}`;
    }
  }

  // Process through agent — agent service handles streaming, DB storage, and broadcasting
  try {
    const agentResponse = await agentService.processMessage(
      thread.id,
      agentPrompt,
      { name: thread.name, type: thread.type },
      // The WebSocket is the owner's own session: say so, the plugin loader no longer assumes it.
      { platform: 'web', ...(agentImages.length > 0 && { images: agentImages }) },
    );
    updateThreadActivity(thread.id, new Date().toISOString(), true);

    // Auto-TTS: stream voice to any user connection with voice mode enabled
    const hasVoice = voiceInstance()?.canTTS;
    const responseLen = agentResponse?.length ?? 0;
    console.log(`[Voice] Auto-TTS check: hasVoice=${hasVoice}, responseLen=${responseLen}`);

    if (hasVoice && agentResponse) {
      const voiceConnections = registry.getConnectionsForUser('user')
        .filter(c => (c as ExtendedWebSocket).voiceModeEnabled);

      console.log(`[Voice] Voice mode connections: ${voiceConnections.length}`);

      if (voiceConnections.length > 0) {
        // Extract text for TTS from the agent response
        const ttsText = typeof agentResponse === 'string' ? agentResponse : String(agentResponse);
        if (ttsText.trim()) {
          console.log(`[Voice] Generating TTS for ${ttsText.length} chars`);
          const messageId = crypto.randomUUID();
          generateAndStreamTTS(ttsText, messageId, voiceConnections as ExtendedWebSocket[]).catch(err => {
            console.error('[Voice] Auto-TTS error:', err);
          });
        }
      }
    }
  } catch (error) {
    console.error('Agent processing error:', error);
    sendError(ws, 'agent_error', `${config.identity.companion_name} encountered an error processing your message`);
  }
}

function handleSync(
  msg: Extract<ClientMessage, { type: 'sync' }>,
  ws: ExtendedWebSocket
): void {
  // Fetch messages after the last seen sequence
  const messages = getMessages({
    threadId: msg.threadId,
    limit: 200,
  });

  // Filter to only messages after lastSeenSequence
  const missed = messages.filter(m => m.sequence > msg.lastSeenSequence);

  const response: ServerMessage = {
    type: 'sync_response',
    messages: missed,
  };
  ws.send(JSON.stringify(response));
}

function handleRead(
  msg: Extract<ClientMessage, { type: 'read' }>
): void {
  markMessagesRead(msg.threadId, msg.beforeId, new Date().toISOString());

  registry.broadcast({
    type: 'unread_update',
    threadId: msg.threadId,
    count: 0,
  });
}

function handleSwitchThread(
  msg: Extract<ClientMessage, { type: 'switch_thread' }>,
  ws: ExtendedWebSocket
): void {
  const messages = getMessages({ threadId: msg.threadId, limit: 50 });

  // Send messages as sync_response (same shape — batch of messages)
  const response: ServerMessage = {
    type: 'sync_response',
    messages,
  };
  ws.send(JSON.stringify(response));
}

function handleCreateThread(
  msg: Extract<ClientMessage, { type: 'create_thread' }>
): void {
  const thread = createThread({
    // No id → createThread derives `slug(name)-shortId()` (unique, readable).
    name: msg.name,
    type: 'named',
    createdAt: new Date().toISOString(),
    sessionType: 'v2',
  });

  registry.broadcast({ type: 'thread_created', thread });
}

async function handleRequestStatus(
  ws: ExtendedWebSocket,
  agent: AgentService,
  orchestrator?: Orchestrator
): Promise<void> {
  const mem = process.memoryUsage();
  const orchestratorTasks = orchestrator ? await orchestrator.getStatus() : [];
  const status: import('@sanctum/shared').SystemStatus = {
    uptime: process.uptime(),
    memoryUsage: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
    connections: registry.getCount(),
    userConnected: registry.isUserConnected(),
    minutesSinceActivity: registry.minutesSinceLastUserActivity(),
    presence: agent.getPresenceStatus(),
    agentProcessing: agent.isProcessing(),
    orchestratorTasks,
    mcpServers: agent.getMcpStatus(),
    queryQueue: { processing: agent.isProcessing(), depth: agent.getQueueDepth() },
  };

  // Append gateway stats if available
  const gatewayServices = gatewayLocal.get();
  if (gatewayServices.discord) {
    const ds = gatewayServices.discord.getStats();
    status.discord = {
      connected: ds.connected,
      guilds: ds.guilds,
      messagesProcessed: ds.messagesProcessed,
      errors: ds.errors,
      deferredPending: ds.deferredPending,
      username: ds.username,
    };
  }
  if (gatewayServices.telegram) {
    const ts = gatewayServices.telegram.getStats();
    status.telegram = {
      connected: ts.connected,
      messagesProcessed: ts.messagesProcessed,
      errors: ts.errors,
      restarts: ts.restarts,
    };
  }

  const msg: import('@sanctum/shared').ServerMessage = { type: 'system_status', status };
  ws.send(JSON.stringify(msg));
}

// --- Voice handlers ---

function handleVoiceStart(
  ws: ExtendedWebSocket,
  msg: Extract<ClientMessage, { type: 'voice_start' }>
): void {
  // A malformed recording id is refused: nothing starts.
  ws.voice.start(msg.recordingId);
  // The mimeType will be inferred from the first audio chunk or set by client
}

function handleVoiceAudio(
  ws: ExtendedWebSocket,
  msg: Extract<ClientMessage, { type: 'voice_audio' }>
): void {
  ws.voice.audio(msg.recordingId, Buffer.from(typeof msg.data === 'string' ? msg.data : '', 'base64'));
}

async function handleVoiceStop(
  ws: ExtendedWebSocket,
  agentService: AgentService,
  msg: Extract<ClientMessage, { type: 'voice_stop' }>
): Promise<void> {
  // A stop that does not name the open recording (a late one from an abandoned recording) changes nothing.
  const chunks = ws.voice.stop(msg.recordingId);
  if (!chunks) return;

  if (chunks.length === 0) {
    const statusMsg: ServerMessage = {
      type: 'transcription_status',
      status: 'error',
      error: 'No audio data received',
    };
    ws.send(JSON.stringify(statusMsg));
    return;
  }

  // One transcription at a time per socket: a recording finished while another is being transcribed waits its turn (room for one).
  // Its audio counts against the socket's budget until its turn is over. The audio is joined only when its turn comes.
  const total = chunks.reduce((n, c) => n + c.length, 0);
  ws.voice.inTurn(total, async () => {
    // Notify client that transcription is processing
    const processingMsg: ServerMessage = {
      type: 'transcription_status',
      status: 'processing',
    };
    ws.send(JSON.stringify(processingMsg));

    // Concatenate all chunks
    const audioBuffer = Buffer.concat(chunks);
    chunks.length = 0;

    const voiceServiceInstance = voiceInstance();
    if (!voiceServiceInstance?.canTranscribe) {
      const errorMsg: ServerMessage = {
        type: 'transcription_status',
        status: 'error',
        error: 'Transcription not configured — set GROQ_API_KEY in .env',
      };
      ws.send(JSON.stringify(errorMsg));
      return;
    }

    try {
      // Abort any previous prosody analysis and create new controller
      if (ws.prosodyAbort) ws.prosodyAbort.abort();
      const prosodyAbort = new AbortController();
      ws.prosodyAbort = prosodyAbort;

      // Fire Whisper + Hume in parallel — prosody is enrichment, not critical path
      // The provider gets VOICE_TRANSCRIBE_TIMEOUT_MS (voiceTuning.transcribeMs). Then the request is cancelled and this job lets go of the audio, whether or not the
      // service itself honours the signal.
      const give = new AbortController();
      const timer = setTimeout(() => { give.abort(); prosodyAbort.abort(); }, voiceTuning.transcribeMs);
      const timedOut = new Promise<never>((_, bad) => give.signal.addEventListener('abort', () => bad(new Error('Transcription timed out')), { once: true }));
      timedOut.catch(() => {});
      let transcript: string;
      let prosody: Record<string, number> | null;
      try {
      [transcript, prosody] = await Promise.race([timedOut, Promise.all([
        voiceServiceInstance.transcribe(audioBuffer, ws.audioMimeType, give.signal),
        voiceServiceInstance.canAnalyzeProsody
          ? voiceServiceInstance.analyzeProsody(audioBuffer, ws.audioMimeType, prosodyAbort.signal).catch(err => {
              if (err?.name === 'AbortError') return null;
              console.warn('[Voice] Prosody analysis failed (continuing):', err);
              return null;
            })
          : Promise.resolve(null),
      ])]);
      } finally { clearTimeout(timer); }

      ws.prosodyAbort = null;

      if (!transcript.trim()) {
        const emptyMsg: ServerMessage = {
          type: 'transcription_status',
          status: 'error',
          error: 'No speech detected',
        };
        ws.send(JSON.stringify(emptyMsg));
        return;
      }

      if (prosody) {
        console.log(`[Voice] Prosody detected: ${JSON.stringify(prosody)}`);
      }

      const completeMsg: ServerMessage = {
        type: 'transcription_status',
        status: 'complete',
        text: transcript,
        ...(prosody && { prosody }),
      };
      ws.send(JSON.stringify(completeMsg));

      // Route the transcript into the agent as a normal user message.
      // Reuses handleMessageSend so the transcript is stored, broadcast, and
      // (in voice mode) auto-TTS'd back — identical to a typed message.
      // Prosody rides in metadata so the voice-tone prepend in handleMessageSend fires.
      // the user's voice is STT-only by design — the recording is NOT embedded as audio.
      const voiceMetadata: Record<string, unknown> = { source: 'voice' };
      if (prosody) voiceMetadata.prosody = prosody;

      const voiceMessage: Extract<ClientMessage, { type: 'message' }> = {
        type: 'message',
        threadId: '', // empty → handleMessageSend resolves today's thread
        content: transcript,
        contentType: 'text',
        metadata: voiceMetadata,
      };
      // The transcription is done and its audio is no longer held: posting the text (and the agent's whole turn) runs outside the slot.
      return async () => {
        try {
          await handleMessageSend(voiceMessage, ws, agentService);
        } catch (error) {
          reportVoiceError(ws, error);
        }
      };
    } catch (error) {
      reportVoiceError(ws, error);
    }
  });
}

function reportVoiceError(ws: ExtendedWebSocket, error: unknown): void {
  // The detail stays in the server log. The client gets a reason it has a sentence for, never the provider's words.
  console.error('[Voice] Transcription error:', error);
  const errorMsg: ServerMessage = { type: 'transcription_status', status: 'error', error: 'Transcription failed', reason: 'failed' };
  try { ws.send(JSON.stringify(errorMsg)); } catch { /* the socket closed meanwhile */ }
}

function handleVoiceMode(
  ws: ExtendedWebSocket,
  msg: Extract<ClientMessage, { type: 'voice_mode' }>
): void {
  ws.voiceModeEnabled = msg.enabled;
  console.log(`[Voice] Voice mode ${msg.enabled ? 'enabled' : 'disabled'} for connection`);

  const ackMsg: ServerMessage = {
    type: 'voice_mode_ack',
    enabled: msg.enabled,
  };
  ws.send(JSON.stringify(ackMsg));
}

// --- Canvas handlers ---

function handleCanvasCreate(
  msg: Extract<ClientMessage, { type: 'canvas_create' }>,
  ws: ExtendedWebSocket
): void {
  const now = new Date().toISOString();
  const messageId = msg.threadId ? getActiveMessageId(msg.threadId) : null;
  const canvas = createCanvas({
    id: crypto.randomUUID(),
    threadId: msg.threadId || undefined,
    messageId,
    title: msg.title,
    contentType: msg.contentType || 'markdown',
    language: msg.language || undefined,
    createdBy: 'user',
    createdAt: now,
  });

  registry.broadcast({ type: 'canvas_created', canvas });
}

function handleCanvasUpdate(
  msg: Extract<ClientMessage, { type: 'canvas_update' }>,
  ws: ExtendedWebSocket
): void {
  const canvas = getCanvas(msg.canvasId);
  if (!canvas) {
    sendError(ws, 'canvas_not_found', 'Canvas not found');
    return;
  }

  const now = new Date().toISOString();
  const expected = typeof msg.version === 'number' ? msg.version : undefined;
  const written = updateCanvasContent(msg.canvasId, msg.content, now, expected);
  if (!written.ok) {
    // Someone else wrote since this client last read. Refuse, and hand the
    // sender the current row so it can reload instead of clobbering.
    const current = written.canvas ?? canvas;
    sendError(ws, 'canvas_conflict', 'Canvas changed elsewhere; reloaded the latest version');
    ws.send(JSON.stringify({
      type: 'canvas_updated',
      canvasId: current.id,
      content: current.content,
      updatedAt: current.updated_at,
      version: current.version,
    } satisfies ServerMessage));
    return;
  }

  // Broadcast to everyone except the sender (avoids cursor jump)
  registry.broadcastExcept(ws, {
    type: 'canvas_updated',
    canvasId: msg.canvasId,
    content: msg.content,
    updatedAt: now,
    version: written.version,
  });
}

function handleCanvasUpdateTitle(
  msg: Extract<ClientMessage, { type: 'canvas_update_title' }>,
  ws: ExtendedWebSocket
): void {
  const canvas = getCanvas(msg.canvasId);
  if (!canvas) {
    sendError(ws, 'canvas_not_found', 'Canvas not found');
    return;
  }

  const now = new Date().toISOString();
  updateCanvasTitle(msg.canvasId, msg.title, now);

  // Broadcast full canvas_created-like update isn't needed; clients can track title locally
  // But we need to notify other clients
  registry.broadcastExcept(ws, {
    type: 'canvas_updated',
    canvasId: msg.canvasId,
    content: canvas.content, // keep content unchanged
    updatedAt: now,
  });
}

function handleCanvasDelete(
  msg: Extract<ClientMessage, { type: 'canvas_delete' }>,
  ws: ExtendedWebSocket
): void {
  const deleted = deleteCanvas(msg.canvasId);
  if (!deleted) {
    sendError(ws, 'canvas_not_found', 'Canvas not found');
    return;
  }

  registry.broadcast({ type: 'canvas_deleted', canvasId: msg.canvasId });
}

function handleCanvasList(ws: ExtendedWebSocket): void {
  const canvases = listCanvases();
  const msg: ServerMessage = { type: 'canvas_list', canvases };
  ws.send(JSON.stringify(msg));
}

// --- Reaction handlers ---

function handleAddReaction(
  msg: Extract<ClientMessage, { type: 'add_reaction' }>,
  ws: ExtendedWebSocket
): void {
  addReaction(msg.messageId, msg.emoji, 'user');
  const now = new Date().toISOString();
  registry.broadcast({
    type: 'message_reaction_added',
    messageId: msg.messageId,
    emoji: msg.emoji,
    user: 'user',
    createdAt: now,
  });
}

function handleRemoveReaction(
  msg: Extract<ClientMessage, { type: 'remove_reaction' }>,
  ws: ExtendedWebSocket
): void {
  removeReaction(msg.messageId, msg.emoji, 'user');
  registry.broadcast({
    type: 'message_reaction_removed',
    messageId: msg.messageId,
    emoji: msg.emoji,
    user: 'user',
  });
}

// --- Pin/Unpin handlers ---

function handlePinThread(
  msg: Extract<ClientMessage, { type: 'pin_thread' }>
): void {
  pinThread(msg.threadId);
  const thread = getThread(msg.threadId);
  if (thread) {
    registry.broadcast({
      type: 'thread_updated',
      thread: threadToSummary(thread),
    });
  }
}

function handleUnpinThread(
  msg: Extract<ClientMessage, { type: 'unpin_thread' }>
): void {
  unpinThread(msg.threadId);
  const thread = getThread(msg.threadId);
  if (thread) {
    registry.broadcast({
      type: 'thread_updated',
      thread: threadToSummary(thread),
    });
  }
}

async function generateAndStreamTTS(
  text: string,
  messageId: string,
  connections: ExtendedWebSocket[]
): Promise<void> {
  const voiceServiceInstance = voiceInstance();
  if (!voiceServiceInstance) return;

  // Notify clients TTS is starting
  const startMsg = JSON.stringify({ type: 'tts_start', messageId } satisfies ServerMessage);
  for (const ws of connections) {
    if (ws.readyState === WebSocket.OPEN) ws.send(startMsg);
  }

  try {
    const audioBuffer = await voiceServiceInstance.generateTTS(text);
    const base64 = audioBuffer.toString('base64');

    // Send audio data — single chunk for now (streaming can be added later)
    const audioMsg = JSON.stringify({
      type: 'tts_audio',
      messageId,
      data: base64,
      final: true,
    } satisfies ServerMessage);

    for (const ws of connections) {
      if (ws.readyState === WebSocket.OPEN) ws.send(audioMsg);
    }
  } catch (error) {
    console.error('[Voice] TTS generation error:', error);
  }

  // Notify clients TTS is done
  const endMsg = JSON.stringify({ type: 'tts_end', messageId } satisfies ServerMessage);
  for (const ws of connections) {
    if (ws.readyState === WebSocket.OPEN) ws.send(endMsg);
  }
}
