// The external provider against a local runtime that follows docs/EXTERNAL-RUNTIME.md: real AgentService, real database
// (in memory), real HTTP. Recall, memory, the Mind and the harness router are spied on to prove the external turn never reaches them.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const h = vi.hoisted(() => ({ recall: 0, ingest: 0, mind: 0, routed: 0, file: '' }));
vi.mock('./revien.js', () => ({ MEMORY_HEADER: '[memory]', recallForPrompt: async () => { h.recall++; return ''; }, ingestTurn: async () => { h.ingest++; } }));
vi.mock('./mind-client.js', async (orig) => ({ ...(await orig<any>()), mindRecallBlock: async () => { h.mind++; return ''; }, prefetchMind: async () => { h.mind++; return ''; } }));
vi.mock('./providers/router.js', async (orig) => ({ ...(await orig<any>()), routedQuery: () => { h.routed++; throw new Error('the harness router must not run on external'); } }));
vi.mock('./embeddings.js', () => ({ embed: vi.fn().mockResolvedValue(new Float32Array(384)), vectorToBuffer: vi.fn().mockReturnValue(Buffer.alloc(384 * 4)) }));
vi.mock('./files.js', async (orig) => ({ ...(await orig<any>()), getFile: (id: string) => (id === 'f-1' ? { path: h.file, mimeType: 'text/plain', filename: 'notes.txt' } : null) }));

import { startFakeRuntime, type FakeRuntime } from '../test-helpers/fake-runtime.js';
import { loadConfig, getSanctumConfig, activeProviderName } from '../config.js';
import { initDb, createThread, createMessage, getMessage, getMessages, getConfig, getThread, getDb } from './db.js';
import { registry } from './ws.js';
import { discover, configError, RuntimeError } from './external/client.js';
import { syncThreads, resendUnsent, renameExternalThread, registerRedelivery } from './external/turn.js';
import { startEvents, stopEvents } from './external/events.js';
import { runGatedTurn } from './discord/turn.js';
import { embed } from './embeddings.js';
import { AgentService, registerAgentService } from './agent.js';

let rt: FakeRuntime;
let dir: string;
let sent: any[] = [];
const agent = new AgentService();


/** A person's message in the display cache, sent as the web socket sends it; `out` settles with the reply. */
function send(threadId: string, text: string, extra: Record<string, unknown> = {}): { id: string; out: Promise<string> } {
  const id = randomUUID();
  createMessage({ id, threadId, role: 'user', content: text, createdAt: new Date().toISOString() });
  return { id, out: agent.processMessage(threadId, text, { name: getThread(threadId)!.name, type: 'named' }, { platform: 'web', messageId: id, ...extra }) };
}
async function say(threadId: string, text: string, extra: Record<string, unknown> = {}): Promise<{ id: string; out: string }> {
  const { id, out } = send(threadId, text, extra);
  return { id, out: await out };
}
const ext = (id: string) => (getMessage(id)!.metadata as any)?.external;
const turnStarts = () => rt.requests.filter(r => r.method === 'POST' && /\/turns$/.test(r.path));
const newThread = (name = 'Conversation') => createThread({ id: `t-${randomUUID()}`, name, type: 'named', createdAt: new Date().toISOString() });
const ofType = (type: string) => sent.filter(m => m.type === type);
const companionIn = (threadId: string) => getMessages({ threadId, limit: 200 }).filter(m => m.role === 'companion');

beforeAll(async () => {
  delete process.env.AGENT_PROVIDER;
  rt = await startFakeRuntime();
  process.env.SANCTUM_RUNTIME_TOKEN = rt.token;
  dir = mkdtempSync(join(tmpdir(), 'sanctum-external-'));
  h.file = join(dir, 'notes.txt');
  writeFileSync(h.file, 'a note');
  writeFileSync(join(dir, 'sanctum.yaml'), [
    'identity:', '  companion_name: Echo', '  user_name: Sam', '  timezone: UTC',
    'agent:', `  cwd: ${dir}`, '  provider: external', '  external:', '    preview: true', `    url: ${rt.url}`, '',
  ].join('\n'));
  loadConfig(join(dir, 'sanctum.yaml'));
  initDb(':memory:');
  registerAgentService(agent);
  vi.spyOn(registry, 'broadcast').mockImplementation((m: any) => { sent.push(m); });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(async () => { await rt?.close(); });
beforeEach(async () => {
  sent = [];
  rt.requests = [];
  rt.capabilities = ['chat', 'threads', 'attachments'];
  rt.api = ['1'];
  rt.dropAfter = null;
  rt.waitForCancel = false;
  rt.refuseTurns = 0;
  rt.hold = null;
  rt.stall = false;
  rt.ignoreCancel = false;
  rt.forgetLiveTurns = false;
  rt.script = () => [['text.delta', { text: 'Hello' }], ['text.delta', { text: ' there.' }], ['turn.completed', { text: 'Hello there.' }]];
  getSanctumConfig().agent.external!.url = rt.url;
  await discover(true);
});

describe('fail closed', () => {
  it('stays external on a broken configuration: says so in the thread, keeps the message, and runs no turn anywhere', async () => {
    const cfg = getSanctumConfig().agent.external!;
    cfg.preview = false;
    expect(activeProviderName()).toBe('external');
    const t = newThread();
    const { id, out } = await say(t.id, 'hello');
    expect(out).toBe('');
    expect(ext(id)).toEqual({ turnId: id, unsent: true });
    const line = getMessages({ threadId: t.id, limit: 10 }).find(m => m.role === 'system')!;
    expect((line.metadata as any).external).toBe('config_error');
    expect(line.content).toContain('preview');
    expect(turnStarts()).toHaveLength(0);
    expect(h.routed).toBe(0);

    cfg.preview = true;
    cfg.url = 'runtime.local';
    expect(configError()).toMatch(/http:\/\//);
    cfg.url = '';
    expect(configError()).toMatch(/url is empty/);
    cfg.url = rt.url;
    expect(configError()).toBeNull();
    await resendUnsent();
    expect(ext(id)).toBeUndefined();
    expect(companionIn(t.id).map(m => m.content)).toEqual(['Hello there.']);
  });
});

describe('display search', () => {
  it('indexes the display copy only when display_search is on, and never hands it to memory', async () => {
    vi.mocked(embed).mockClear();
    const t = newThread();
    await say(t.id, 'a message that is long enough to index');
    await new Promise(r => setTimeout(r, 20));
    expect(embed).not.toHaveBeenCalled();
    getSanctumConfig().agent.external!.display_search = true;
    try {
      await say(t.id, 'another message long enough to index');
      await vi.waitFor(() => expect(embed).toHaveBeenCalled());
    } finally {
      getSanctumConfig().agent.external!.display_search = false;
    }
    expect(h.ingest).toBe(0);
  });
});

describe('discovery', () => {
  it('reads the capabilities and proves the token, speaking API 1', async () => {
    const d = await discover(true);
    expect(d.capabilities).toContain('chat');
    const healthCall = rt.requests.find(r => r.path === '/v1/health')!;
    expect(healthCall.auth).toBe(`Bearer ${rt.token}`);
    expect(healthCall.api).toBe('1');
  });

  const code = async (): Promise<string> => { try { await discover(true); return 'ok'; } catch (e) { return (e as RuntimeError).code; } };

  it('tells a wrong token, a wrong address, an incompatible runtime and an absent one apart', async () => {
    const token = rt.token;
    rt.token = 'other';
    expect(await code()).toBe('wrong_token');
    rt.token = token;
    getSanctumConfig().agent.external!.url = `${rt.url}/nothing-here`;
    expect(await code()).toBe('wrong_address');
    getSanctumConfig().agent.external!.url = rt.url;
    rt.api = ['2'];
    expect(await code()).toBe('incompatible');
    rt.api = ['1'];
    getSanctumConfig().agent.external!.url = 'http://127.0.0.1:9';
    expect(await code()).toBe('unreachable');
  });
});

describe('chat turn', () => {
  it('streams to the rooms, caches the reply, and sends only the words and an envelope to a runtime-made thread', async () => {
    const t = newThread('Plans');
    const { id, out } = await say(t.id, 'hi');
    expect(out).toBe('Hello there.');

    const runtimeId = getConfig(`external.thread.${t.id}`)!;
    expect(rt.threads.find(x => x.id === runtimeId)?.title).toBe('Plans');
    const body = rt.turns.get(id)!.body;
    expect(Object.keys(body).sort()).toEqual(['envelope', 'input', 'kind', 'turnId']);
    expect(body).toMatchObject({ turnId: id, kind: 'chat', input: [{ type: 'text', text: 'hi' }], envelope: { sender: 'person', channel: 'app', timezone: 'UTC' } });

    expect(ofType('stream_start')).toHaveLength(1);
    expect(ofType('stream_token').at(-1).token).toBe('Hello there.');
    const end = ofType('stream_end')[0];
    expect(end.final.content).toBe('Hello there.');
    expect(end.final.metadata.external).toEqual({ turnId: id });

    await say(t.id, 'again');
    expect(rt.threads.filter(x => x.title === 'Plans')).toHaveLength(1); // the mapping holds
    expect({ recall: h.recall, ingest: h.ingest, mind: h.mind, routed: h.routed }).toEqual({ recall: 0, ingest: 0, mind: 0, routed: 0 });
  });

  it('sends a check-in as a wake from the system, and none to a runtime that schedules itself', async () => {
    const t = newThread('Daily');
    await agent.processAutonomous(t.id, 'check in');
    const wake = [...rt.turns.values()].find(x => x.body.kind === 'wake')!;
    expect(wake.body.envelope.sender).toBe('system');

    rt.capabilities = ['chat', 'threads', 'autonomy'];
    await discover(true);
    const before = rt.turns.size;
    expect(await agent.processAutonomous(t.id, 'check in')).toBe('');
    expect(rt.turns.size).toBe(before);
  });
});

describe('thread sync', () => {
  it('brings runtime threads and messages into the cache once, and leaves the turns the app sent alone', async () => {
    rt.threads.push({ id: 'rt-from', title: 'From the runtime', createdAt: new Date().toISOString(), updatedAt: '2026-12-01T00:00:00.000Z' });
    rt.messages['rt-from'] = [
      { id: 'r2', role: 'companion', text: 'Answer', createdAt: '2026-12-01T00:00:02.000Z', turnId: 'tA' },
      { id: 'r1', role: 'person', text: 'Question', createdAt: '2026-12-01T00:00:01.000Z', turnId: 'tA' },
    ];
    const t = newThread('Mine');
    await say(t.id, 'hi');
    for (const x of rt.threads) x.updatedAt = new Date().toISOString();

    await syncThreads();
    const local = getConfig('external.local.rt-from')!;
    expect(getThread(local)?.name).toBe('From the runtime');
    expect(getMessages({ threadId: local, limit: 10 }).map(m => [m.role, m.content])).toEqual([['user', 'Question'], ['companion', 'Answer']]);
    expect(getMessages({ threadId: t.id, limit: 10 })).toHaveLength(2); // the app's own turn is already cached

    for (const x of rt.threads) x.updatedAt = new Date(Date.now() + 1000).toISOString();
    await syncThreads();
    expect(getMessages({ threadId: local, limit: 10 })).toHaveLength(2);
  });

  it('shows nothing for the empty reply row a turn leaves when it ended with no words', async () => {
    rt.threads.push({ id: 'rt-empty', title: 'Stopped early', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    rt.messages['rt-empty'] = [
      { id: 'e2', role: 'companion', text: '', partial: true, createdAt: '2026-12-01T00:00:02.000Z', turnId: 'tE' },
      { id: 'e1', role: 'person', text: 'Wait', createdAt: '2026-12-01T00:00:01.000Z', turnId: 'tE' },
    ];
    await syncThreads();
    expect(getMessages({ threadId: getConfig('external.local.rt-empty')!, limit: 10 }).map(m => m.content)).toEqual(['Wait']);
  });

  it('carries a rename to the runtime', async () => {
    const t = newThread('Old name');
    await say(t.id, 'hi');
    renameExternalThread(t.id, 'New name');
    await vi.waitFor(() => expect(rt.threads.find(x => x.id === getConfig(`external.thread.${t.id}`))?.title).toBe('New name'));
  });
});

describe('cancel', () => {
  it('asks the runtime to cancel and keeps the partial reply, marked partial', async () => {
    rt.waitForCancel = true;
    rt.script = () => [['text.delta', { text: 'Partial' }], ['text.delta', { text: ' rest' }], ['turn.completed', { text: 'Partial rest' }]];
    const t = newThread();
    const id = randomUUID();
    createMessage({ id, threadId: t.id, role: 'user', content: 'go', createdAt: new Date().toISOString() });
    const pending = agent.processMessage(t.id, 'go', { name: t.name, type: 'named' }, { platform: 'web', messageId: id });
    await vi.waitFor(() => expect(ofType('stream_token')).toHaveLength(1));
    expect(agent.stopGeneration()).toBe(true);
    expect(await pending).toBe('Partial');
    expect(rt.requests.some(r => r.path === `/v1/turns/${id}/cancel`)).toBe(true);
    const saved = companionIn(t.id)[0];
    expect(saved.content).toBe('Partial');
    expect((saved.metadata as any).external).toEqual({ turnId: id, partial: true });
  });
});

describe('attachments', () => {
  it('uploads first and sends only the ref', async () => {
    const t = newThread();
    const { id } = await say(t.id, 'see this', { images: [{ fileId: 'f-1', filename: 'notes.txt', contentType: 'file' }] });
    expect(rt.uploads).toHaveLength(1);
    expect(rt.turns.get(id)!.body.input).toEqual([{ type: 'text', text: 'see this' }, { type: 'file', ref: rt.uploads[0].ref, name: 'notes.txt', mime: 'text/plain' }]);
  });

  it('says so, and sends the words, when the runtime takes no attachments', async () => {
    rt.capabilities = ['chat', 'threads'];
    await discover(true);
    const t = newThread();
    const uploads = rt.uploads.length;
    const { id } = await say(t.id, 'see this', { images: [{ fileId: 'f-1', filename: 'notes.txt', contentType: 'file' }] });
    expect(rt.uploads).toHaveLength(uploads);
    expect(rt.turns.get(id)!.body.input).toEqual([{ type: 'text', text: 'see this' }]);
    expect(getMessages({ threadId: t.id, limit: 10 }).some(m => m.role === 'system' && m.content.includes('notes.txt was not sent'))).toBe(true);
  });
});

describe('unreachable', () => {
  it('keeps the message unsent and resends it under the same turnId, never to the fallback', async () => {
    const t = newThread();
    rt.refuseTurns = 1;
    const { id, out } = await say(t.id, 'are you there');
    expect(out).toBe('');
    expect((getMessage(id)!.metadata as any).external).toEqual({ turnId: id, unsent: true });
    expect(getMessages({ threadId: t.id, limit: 10 }).some(m => m.role === 'system' && m.content.startsWith('not sent yet'))).toBe(true);

    await resendUnsent();
    expect(rt.turns.get(id)?.starts).toBe(1);
    expect((getMessage(id)!.metadata as any)?.external).toBeUndefined();
    expect(companionIn(t.id).map(m => m.content)).toEqual(['Hello there.']);
    expect(h.routed).toBe(0);
  });

  it('a resent turn the runtime already has is the same turn: no second run, no second reply', async () => {
    const t = newThread();
    const { id } = await say(t.id, 'once');
    const meta = { ...(getMessage(id)!.metadata as any ?? {}), external: { turnId: id, unsent: true } };
    const { getDb } = await import('./db.js');
    getDb().prepare('UPDATE messages SET metadata = ? WHERE id = ?').run(JSON.stringify(meta), id);
    await resendUnsent();
    expect(rt.turns.get(id)!.starts).toBe(2);
    expect(rt.messages[getConfig(`external.thread.${t.id}`)!].filter(m => m.role === 'companion')).toHaveLength(1);
    expect(companionIn(t.id)).toHaveLength(1);
  });
});

describe('recovery', () => {
  it('resumes a dropped stream with Last-Event-ID when the runtime lists resume', async () => {
    rt.capabilities = ['chat', 'threads', 'resume'];
    rt.dropAfter = 1;
    await discover(true);
    const t = newThread();
    const { id, out } = await say(t.id, 'hi');
    expect(out).toBe('Hello there.');
    const streams = rt.requests.filter(r => r.path === `/v1/turns/${id}/stream`);
    expect(streams.map(s => s.lastEventId)).toEqual([undefined, '1']);
  });

  it('a stream the runtime no longer holds (410) is recovered from history, not reopened again', async () => {
    rt.capabilities = ['chat', 'threads', 'resume'];
    rt.dropAfter = 1;
    rt.forgetLiveTurns = true;
    await discover(true);
    const t = newThread();
    const { id, out } = await say(t.id, 'hi');
    expect(out).toBe('Hello there.');
    expect(rt.requests.filter(r => r.path === `/v1/turns/${id}/stream`)).toHaveLength(2);
  });

  it('without resume, reads the finished reply from history and never reopens the stream', async () => {
    rt.dropAfter = 1;
    const t = newThread();
    const { id, out } = await say(t.id, 'hi');
    expect(out).toBe('Hello there.');
    expect(rt.requests.filter(r => r.path === `/v1/turns/${id}/stream`)).toHaveLength(1);
    expect(companionIn(t.id).map(m => m.content)).toEqual(['Hello there.']);
  });
});

describe('stream events', () => {
  it('text.reset clears the draft, and tools show their detail, never their raw input or output', async () => {
    rt.script = () => [
      ['text.delta', { text: 'Draft' }],
      ['text.reset', {}],
      ['tool.started', { callId: 'c1', name: 'Read', detail: 'Read notes.md', input: { path: 'SECRET-INPUT' } }],
      ['tool.finished', { callId: 'c1', ok: true, detail: 'read 3 lines', output: 'SECRET-OUTPUT' }],
      ['text.delta', { text: 'Final' }],
      ['turn.completed', { text: 'Final' }],
    ];
    const t = newThread();
    const { out } = await say(t.id, 'hi');
    expect(out).toBe('Final');
    expect(ofType('stream_token').map(m => m.token)).toEqual(['Draft', '', 'Final']);
    expect(ofType('tool_use')[0]).toMatchObject({ toolId: 'c1', toolName: 'Read', input: 'Read notes.md' });
    expect(ofType('tool_result')[0]).toMatchObject({ toolId: 'c1', output: 'read 3 lines', isError: false });
    const saved = companionIn(t.id)[0];
    expect(saved.content).toBe('Final');
    expect(JSON.stringify([saved, sent])).not.toMatch(/SECRET/);
  });
});

describe('steering', () => {
  it('sends a message into the running turn once: queued, then delivered, never a second turn or a second copy', async () => {
    rt.capabilities = ['chat', 'threads', 'steer'];
    await discover(true);
    let release!: () => void;
    rt.hold = new Promise(r => { release = r; });
    const t = newThread();
    const first = send(t.id, 'look at the garden');
    await vi.waitFor(() => expect(ofType('stream_token')).toHaveLength(1));

    const second = await say(t.id, 'and the shed');
    expect(second.out).toBe('');
    expect(ext(second.id)).toEqual({ inputId: second.id, turnId: first.id, steer: 'queued' });
    expect(ofType('message_updated').at(-1).message.id).toBe(second.id);
    // The same input again (a retry): the runtime answers the same, and it is not delivered twice.
    await agent.processMessage(t.id, 'and the shed', { name: t.name, type: 'named' }, { platform: 'web', messageId: second.id });
    expect(rt.requests.filter(r => r.path === `/v1/turns/${first.id}/input`)).toHaveLength(2);
    expect(rt.inputs.size).toBe(1);

    release();
    expect(await first.out).toBe('Hello there.');
    expect(ext(second.id).steer).toBe('delivered');
    expect(rt.turns.has(second.id)).toBe(false);
    for (const x of rt.threads) x.updatedAt = new Date().toISOString();
    await syncThreads();
    expect(getMessages({ threadId: t.id, limit: 20 }).filter(m => m.content === 'and the shed')).toHaveLength(1);
  });

  it('a steer the runtime refuses because the turn ended becomes its own turn under the same id', async () => {
    rt.capabilities = ['chat', 'threads', 'steer'];
    await discover(true);
    let release!: () => void;
    rt.hold = new Promise(r => { release = r; });
    const t = newThread();
    const first = send(t.id, 'one');
    await vi.waitFor(() => expect(ofType('stream_token')).toHaveLength(1));
    rt.turns.get(first.id)!.done = true; // the runtime finished it just before the input arrived
    const second = send(t.id, 'two');
    await vi.waitFor(() => expect(rt.requests.some(r => r.path === `/v1/turns/${first.id}/input`)).toBe(true));
    release();
    await first.out;
    expect(await second.out).toBe('Hello there.');
    expect(rt.turns.get(second.id)!.starts).toBe(1);
    expect(rt.inputs.has(second.id)).toBe(false);
  });

  it('without steer, a message mid-turn waits for its own turn', async () => {
    let release!: () => void;
    rt.hold = new Promise(r => { release = r; });
    const t = newThread();
    const first = send(t.id, 'one');
    await vi.waitFor(() => expect(ofType('stream_token')).toHaveLength(1));
    const second = send(t.id, 'two');
    release();
    await first.out;
    expect(await second.out).toBe('Hello there.');
    expect(rt.requests.some(r => r.path.endsWith('/input'))).toBe(false);
  });
});

describe('live events', () => {
  it('adds what the runtime says unprompted once, everywhere, resumes from the last id, and syncs when it cannot replay', async () => {
    rt.capabilities = ['chat', 'threads', 'events'];
    await discover(true);
    const t = newThread();
    await say(t.id, 'hi');
    const runtimeId = getConfig(`external.thread.${t.id}`)!;
    const push = vi.spyOn(agent, 'pushReply').mockImplementation(() => {});
    const unprompted = { id: 'p1', role: 'companion', text: 'Thinking of you', createdAt: new Date().toISOString() };
    try {
      startEvents();
      rt.emit('message', { threadId: runtimeId, message: unprompted, notify: true });
      await vi.waitFor(() => expect(companionIn(t.id).map(m => m.content)).toContain('Thinking of you'));
      expect(ofType('message').some(m => m.message.content === 'Thinking of you')).toBe(true);
      expect(push).toHaveBeenCalledTimes(1);

      rt.dropListeners();
      rt.emit('message', { threadId: runtimeId, message: unprompted, notify: true }); // a repeat, replayed after the drop
      rt.emit('thread.updated', { id: runtimeId, title: 'Renamed there', createdAt: unprompted.createdAt });
      await vi.waitFor(() => expect(getThread(t.id)!.name).toBe('Renamed there'), { timeout: 5000 });
      expect(rt.requests.filter(r => r.path === '/v1/events').map(r => r.lastEventId)).toEqual([undefined, '1']);
      expect(companionIn(t.id).filter(m => m.content === 'Thinking of you')).toHaveLength(1);
      expect(push).toHaveBeenCalledTimes(1);

      stopEvents();
      rt.threads.push({ id: 'rt-later', title: 'Started elsewhere', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      rt.messages['rt-later'] = [];
      rt.emit('thread.updated', { id: 'rt-later', title: 'Started elsewhere' });
      rt.replayFrom = rt.events.length + 1; // the runtime no longer holds what the app missed
      startEvents();
      await vi.waitFor(() => expect(getConfig('external.local.rt-later')).toBeTruthy());
    } finally {
      stopEvents();
      push.mockRestore();
    }
  });
});

describe('other surfaces', () => {
  it('resends a waiting Telegram message through Telegram, and keeps a Discord one until Discord is running', async () => {
    const t = newThread();
    const meta = { name: t.name, type: 'named' as const };
    const tg = randomUUID(), dc = randomUUID();
    createMessage({ id: tg, threadId: t.id, role: 'user', content: 'from the phone', platform: 'telegram', createdAt: new Date().toISOString() });
    createMessage({ id: dc, threadId: t.id, role: 'user', content: 'from the server', platform: 'discord', createdAt: new Date().toISOString() });
    rt.refuseTurns = 2;
    expect(await agent.processMessage(t.id, 'from the phone', meta, { platform: 'telegram', messageId: tg })).toBe('');
    expect(await agent.processMessage(t.id, 'from the server', meta, { platform: 'discord', messageId: dc })).toBe('');

    const replies: string[] = [];
    registerRedelivery('telegram', async (m) => { replies.push(await agent.processMessage(m.thread_id, m.content, meta, { platform: 'telegram', messageId: m.id })); });
    await vi.waitFor(() => expect(replies).toEqual(['Hello there.']));
    expect(ext(tg)).toBeUndefined();
    expect(rt.turns.get(tg)!.starts).toBe(1);
    expect(ext(dc)).toEqual({ turnId: dc, unsent: true });
  });

  it('a Discord rewrite after a block is a new turn: only the first attempt carries the message id', async () => {
    const ids: unknown[] = [];
    let n = 0;
    await runGatedTurn({
      agent: { processMessage: async (_t: string, _c: string, _m: unknown, o: any) => { ids.push(o.messageId); return 'reply'; } } as any,
      threadId: 'x', content: 'hi', threadMeta: { name: 'x', type: 'named' }, platformContext: '', lane: 'owner', messageId: 'm-1',
      deliver: async () => (++n === 1 ? { sent: false, reason: 'word', hits: ['x'] } : { sent: true }) as any,
      onBlock: () => {},
    });
    expect(ids).toEqual(['m-1', undefined]);
  });
});

describe('voice tone', () => {
  it('sends the tone in the envelope, not in the words, and keeps it on a resend', async () => {
    const t = newThread();
    const id = randomUUID();
    createMessage({ id, threadId: t.id, role: 'user', content: 'hello', metadata: { prosody: { calm: 0.8, tired: 0.4 } }, createdAt: new Date().toISOString() });
    rt.refuseTurns = 1;
    await agent.processMessage(t.id, 'hello', { name: t.name, type: 'named' }, { platform: 'web', messageId: id });
    await resendUnsent();
    const bodies = turnStarts().map(r => r.body);
    expect(bodies).toHaveLength(2);
    for (const b of bodies) {
      expect(b.envelope.tone).toEqual({ calm: 0.8, tired: 0.4 });
      expect(b.input).toEqual([{ type: 'text', text: 'hello' }]);
    }
  });
});

describe('timeouts', () => {
  it('gives up on a hung runtime after call_timeout_seconds, and ends an unanswered cancel after cancel_grace_seconds', async () => {
    const cfg = getSanctumConfig().agent.external!;
    cfg.call_timeout_seconds = 0.2;
    cfg.cancel_grace_seconds = 0.2;
    try {
      rt.stall = true;
      const t0 = Date.now();
      await expect(discover(true)).rejects.toMatchObject({ code: 'unreachable' });
      expect(Date.now() - t0).toBeLessThan(2000);
      rt.stall = false;
      await discover(true);

      rt.waitForCancel = true;
      rt.ignoreCancel = true;
      rt.script = () => [['text.delta', { text: 'Partial' }], ['turn.completed', { text: 'Partial rest' }]];
      const t = newThread();
      const pending = send(t.id, 'go');
      await vi.waitFor(() => expect(ofType('stream_token')).toHaveLength(1));
      const t1 = Date.now();
      agent.stopGeneration();
      expect(await pending.out).toBe('Partial');
      expect(Date.now() - t1).toBeLessThan(2000);
    } finally {
      cfg.call_timeout_seconds = 60;
      cfg.cancel_grace_seconds = 10;
    }
  });
});

describe('usage', () => {
  const lastUsage = () => getDb().prepare('SELECT model, input_tokens, output_tokens FROM usage_log ORDER BY rowid DESC LIMIT 1').get();

  it('feeds the context meter and the usage log when the runtime reports usage', async () => {
    rt.script = () => [
      ['turn.started', { model: 'runtime-model' }],
      ['usage', { inputTokens: 1200, outputTokens: 80, contextTokens: 50000, contextLimit: 200000 }],
      ['text.delta', { text: 'Hi' }], ['turn.completed', { text: 'Hi' }],
    ];
    await say(newThread().id, 'hi');
    expect(ofType('context_usage').at(-1)).toMatchObject({ percentage: 25, tokensUsed: 50000, contextWindow: 200000 });
    expect(lastUsage()).toEqual({ model: 'runtime-model', input_tokens: 1200, output_tokens: 80 });
  });

  it('reports nothing when the runtime supplies none', async () => {
    const before = lastUsage();
    await say(newThread().id, 'hi');
    expect(ofType('context_usage')).toHaveLength(0);
    expect(lastUsage()).toEqual(before);
  });
});
