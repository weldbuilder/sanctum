// A local stand-in for an external runtime, for tests. It follows docs/EXTERNAL-RUNTIME.md and adds no behaviour of its own:
// what a turn says is scripted by the test, and the knobs only reproduce what the contract allows (missing capabilities,
// a dropped connection, a refused token, an unreachable address).
import http from 'node:http';
import type { AddressInfo } from 'node:net';

type Ev = [event: string, data: Record<string, unknown>];

export interface FakeRuntime {
  url: string;
  token: string;
  api: string[];
  capabilities: string[];
  /** What the next turns say, in order. Default: "Hello there." in two deltas. */
  script: (turnId: string, input: any[]) => Ev[];
  /** Close the first stream connection of each turn after this many events (a dropped connection). */
  dropAfter: number | null;
  /** Stop after the first event and wait for a cancel. */
  waitForCancel: boolean;
  /** Answer turn starts with a network failure (the socket is destroyed). */
  refuseTurns: number;
  /** While set, a turn's stream stops after its first event until this resolves (a turn still running). */
  hold: Promise<void> | null;
  /** Do not answer at all (a runtime that hangs). */
  stall: boolean;
  /** A turn's stream, once opened, answers 410 when opened again (the runtime restarted and no longer holds it live). */
  forgetLiveTurns: boolean;
  /** Take a cancel and say nothing back. */
  ignoreCancel: boolean;
  /** Steering inputs by inputId (`steer`): repeated ids are the same input. */
  inputs: Map<string, { turnId: string; body: any; status: 'queued' | 'delivered' }>;
  /** The `/v1/events` log; `emit` adds one and sends it to every open listener. Events before `replayFrom` are forgotten. */
  events: Array<{ id: number; ev: Ev }>;
  replayFrom: number;
  emit(event: string, data: Record<string, unknown>): void;
  /** Drop every open `/v1/events` connection. */
  dropListeners(): void;
  threads: Array<{ id: string; title: string; createdAt: string; updatedAt: string }>;
  messages: Record<string, any[]>;
  turns: Map<string, { threadId: string; body: any; events: Ev[]; done: boolean; cancel?: () => void; starts: number }>;
  uploads: Array<{ ref: string; name: string; mime: string; size: number }>;
  requests: Array<{ method: string; path: string; auth?: string; api?: string; lastEventId?: string; body?: any }>;
  close(): Promise<void>;
}

const now = () => new Date().toISOString();

export async function startFakeRuntime(): Promise<FakeRuntime> {
  let seq = 0;
  const listeners = new Set<http.ServerResponse>();
  const writeEv = (res: http.ServerResponse, id: number, [event, data]: Ev) => res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const rt: FakeRuntime = {
    url: '', token: 'tok-runtime', api: ['1'], capabilities: ['chat', 'threads', 'attachments'],
    script: () => [['text.delta', { text: 'Hello' }], ['text.delta', { text: ' there.' }], ['turn.completed', { text: 'Hello there.' }]],
    dropAfter: null, waitForCancel: false, refuseTurns: 0, hold: null, stall: false, ignoreCancel: false, forgetLiveTurns: false,
    threads: [], messages: {}, turns: new Map(), uploads: [], requests: [], inputs: new Map(), events: [], replayFrom: 1,
    emit: (event, data) => {
      const e = { id: rt.events.length + 1, ev: [event, data] as Ev };
      rt.events.push(e);
      for (const res of listeners) writeEv(res, e.id, e.ev);
    },
    dropListeners: () => { for (const res of listeners) res.socket?.destroy(); listeners.clear(); },
    close: async () => { rt.dropListeners(); server.closeAllConnections?.(); await new Promise<void>(r => server.close(() => r())); },
  };

  const send = (res: http.ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const err = (res: http.ServerResponse, status: number, code: string, retryable = false) => send(res, status, { error: { code, message: code, retryable } });

  const finish = (turnId: string, ev: Ev) => {
    const t = rt.turns.get(turnId)!;
    t.done = true;
    const text = (ev[1].text as string) ?? '';
    rt.messages[t.threadId].unshift({ id: `m${++seq}`, role: 'companion', text, createdAt: now(), turnId, ...(ev[0] === 'turn.failed' ? { partial: true } : {}) });
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      const path = url.pathname;
      const raw = Buffer.concat(chunks);
      const body = req.headers['content-type']?.includes('json') && raw.length ? JSON.parse(raw.toString()) : null;
      rt.requests.push({ method: req.method!, path, auth: req.headers.authorization, api: req.headers['sanctum-api'] as string, lastEventId: req.headers['last-event-id'] as string | undefined, body });
      if (rt.stall) return;

      if (path === '/.well-known/sanctum-runtime') return send(res, 200, { api: rt.api, runtime: { name: 'fake', version: '0' }, capabilities: rt.capabilities });
      if (req.headers.authorization !== `Bearer ${rt.token}`) return err(res, 401, 'unauthorized');
      if (path === '/v1/health') return send(res, 200, { status: 'ok' });

      if (path === '/v1/threads' && req.method === 'GET') {
        const limit = Number(url.searchParams.get('limit') ?? 50), start = Number(url.searchParams.get('cursor') ?? 0);
        const items = [...rt.threads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(start, start + limit);
        return send(res, 200, { items, nextCursor: start + limit < rt.threads.length ? String(start + limit) : null });
      }
      if (path === '/v1/threads' && req.method === 'POST') {
        const t = { id: `rt-${++seq}`, title: body?.title ?? '', createdAt: now(), updatedAt: now() };
        rt.threads.push(t);
        rt.messages[t.id] = [];
        return send(res, 201, t);
      }
      let m = path.match(/^\/v1\/threads\/([^/]+)$/);
      if (m && req.method === 'PATCH') {
        const t = rt.threads.find(x => x.id === decodeURIComponent(m![1]));
        if (!t) return err(res, 404, 'not_found');
        t.title = body.title;
        t.updatedAt = now();
        return send(res, 200, t);
      }
      m = path.match(/^\/v1\/threads\/([^/]+)\/messages$/);
      if (m) {
        const list = rt.messages[decodeURIComponent(m[1])];
        return list ? send(res, 200, { items: list, nextCursor: null }) : err(res, 404, 'not_found');
      }
      if (path === '/v1/attachments' && req.method === 'POST') {
        const name = /filename="([^"]+)"/.exec(raw.toString('latin1'))?.[1] ?? 'file';
        const mime = /Content-Type: ([^\r\n]+)/.exec(raw.toString('latin1'))?.[1] ?? 'application/octet-stream';
        const up = { ref: `att-${++seq}`, name, mime, size: raw.length };
        rt.uploads.push(up);
        return send(res, 201, up);
      }
      m = path.match(/^\/v1\/threads\/([^/]+)\/turns$/);
      if (m && req.method === 'POST') {
        if (rt.refuseTurns > 0) { rt.refuseTurns--; req.socket.destroy(); return; }
        const threadId = decodeURIComponent(m[1]);
        if (!rt.messages[threadId]) return err(res, 404, 'not_found');
        const known = rt.turns.get(body.turnId);
        if (known) { known.starts++; return send(res, 202, { turnId: body.turnId, status: 'accepted' }); } // idempotent
        rt.messages[threadId].unshift({ id: `m${++seq}`, role: 'person', text: body.input.find((i: any) => i.type === 'text')?.text ?? '', createdAt: now(), turnId: body.turnId });
        rt.turns.set(body.turnId, { threadId, body, events: rt.script(body.turnId, body.input), done: false, starts: 1 });
        return send(res, 202, { turnId: body.turnId, status: 'accepted' });
      }
      m = path.match(/^\/v1\/turns\/([^/]+)\/cancel$/);
      if (m) { if (!rt.ignoreCancel) rt.turns.get(decodeURIComponent(m[1]))?.cancel?.(); return send(res, 202, {}); }
      m = path.match(/^\/v1\/turns\/([^/]+)\/input$/);
      if (m && req.method === 'POST' && rt.capabilities.includes('steer')) {
        const turnId = decodeURIComponent(m[1]);
        const t = rt.turns.get(turnId);
        if (!t) return err(res, 404, 'not_found');
        const known = rt.inputs.get(body.inputId);
        if (known) return send(res, 202, { inputId: body.inputId, status: known.status }); // the same input: same answer, no second delivery
        if (t.done) return err(res, 409, 'turn_ended');
        rt.inputs.set(body.inputId, { turnId, body, status: 'queued' });
        rt.messages[t.threadId].unshift({ id: `m${++seq}`, role: 'person', text: body.input.find((i: any) => i.type === 'text')?.text ?? '', createdAt: now(), turnId: body.inputId });
        // Delivered at the model's next step: just before the turn's last event.
        t.events.splice(t.events.length - 1, 0, ['input.delivered', { inputId: body.inputId }]);
        return send(res, 202, { inputId: body.inputId, status: 'queued' });
      }
      if (path === '/v1/events' && rt.capabilities.includes('events')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const last = Number(req.headers['last-event-id'] ?? 0);
        if (last && last < rt.replayFrom - 1) writeEv(res, rt.events.length, ['sync.required', {}]); // cannot replay that far back
        else for (const e of rt.events) if (e.id > last && e.id >= rt.replayFrom) writeEv(res, e.id, e.ev);
        listeners.add(res);
        res.on('close', () => listeners.delete(res));
        return;
      }
      m = path.match(/^\/v1\/turns\/([^/]+)\/stream$/);
      if (m) {
        const turnId = decodeURIComponent(m[1]);
        const t = rt.turns.get(turnId);
        if (!t) return err(res, 404, 'not_found');
        if (rt.forgetLiveTurns && (t as any).connected) return err(res, 410, 'gone');
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const resume = rt.capabilities.includes('resume');
        const from = resume ? Number(req.headers['last-event-id'] ?? 0) : 0;
        const firstConnect = !(t as any).connected;
        (t as any).connected = true;
        const write = (i: number, [event, data]: Ev) => res.write(`${resume ? `id: ${i + 1}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        if (rt.waitForCancel && !t.done) {
          write(0, t.events[0]);
          t.cancel = () => {
            const partial = String(t.events[0][1].text ?? '');
            const ev: Ev = ['turn.failed', { code: 'cancelled', message: 'cancelled', retryable: false, text: partial }];
            finish(turnId, ev);
            write(1, ev);
            res.end();
          };
          return;
        }
        if (rt.hold && !t.done) {
          // A turn still running: its first event now, the rest once the test lets it finish.
          write(0, t.events[0]);
          void rt.hold.then(() => {
            for (let i = 1; i < t.events.length; i++) write(i, t.events[i]);
            finish(turnId, t.events[t.events.length - 1]);
            res.end();
          });
          return;
        }
        for (let i = from; i < t.events.length; i++) {
          if (firstConnect && rt.dropAfter !== null && i - from >= rt.dropAfter) {
            // The connection drops; the runtime still finishes the turn on its side.
            const last = t.events[t.events.length - 1];
            if (!t.done) finish(turnId, last);
            setTimeout(() => res.socket?.destroy(), 50); // after what was written has gone out
            return;
          }
          write(i, t.events[i]);
        }
        const last = t.events[t.events.length - 1];
        if (!t.done) finish(turnId, last);
        res.end();
        return;
      }
      err(res, 404, 'not_found');
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  rt.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return rt;
}
