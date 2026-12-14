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
import { initDb, createThread, createMessage, getMessage, getMessages, getConfig, getThread } from './db.js';
import { registry } from './ws.js';
import { discover, RuntimeError } from './external/client.js';
import { syncThreads, resendUnsent, renameExternalThread } from './external/turn.js';
import { AgentService, registerAgentService } from './agent.js';

let rt: FakeRuntime;
let dir: string;
let sent: any[] = [];
const agent = new AgentService();


/** A person's message in the display cache, sent as the web socket sends it. */
async function say(threadId: string, text: string, extra: Record<string, unknown> = {}): Promise<{ id: string; out: string }> {
  const id = randomUUID();
  createMessage({ id, threadId, role: 'user', content: text, createdAt: new Date().toISOString() });
  const out = await agent.processMessage(threadId, text, { name: getThread(threadId)!.name, type: 'named' }, { platform: 'web', messageId: id, ...extra });
  return { id, out };
}
const newThread = (name = 'Plans') => createThread({ id: `t-${randomUUID()}`, name, type: 'named', createdAt: new Date().toISOString() });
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
  rt.script = () => [['text.delta', { text: 'Hello' }], ['text.delta', { text: ' there.' }], ['turn.completed', { text: 'Hello there.' }]];
  getSanctumConfig().agent.external!.url = rt.url;
  await discover(true);
});

describe('preview gate', () => {
  it('runs Claude for provider external without the preview flag or an address, and external with both', () => {
    const ext = getSanctumConfig().agent.external!;
    ext.preview = false;
    expect(activeProviderName()).toBe('claude');
    ext.preview = true;
    ext.url = '';
    expect(activeProviderName()).toBe('claude');
    ext.url = rt.url;
    expect(activeProviderName()).toBe('external');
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
