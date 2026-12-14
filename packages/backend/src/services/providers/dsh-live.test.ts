import { expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runDshExec } from './dsh-exec.js';

const command = process.env.SANCTUM_TEST_DSH_BIN;
it.skipIf(!command)('real DSH keeps the persona and isolates sealed runs from private tools', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-integration-'));
  const requests: Array<{ tools?: unknown[]; messages: unknown }> = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const choice of [
      { delta: { role: 'assistant', content: 'fixture reply' }, finish_reason: null },
      { delta: {}, finish_reason: 'stop' },
    ]) {
      res.write('data: ' + JSON.stringify({
        id: 'fixture', object: 'chat.completion.chunk', created: 1770000000,
        model: 'gpt-4o', choices: [{ index: 0, ...choice }],
      }) + '\n\n');
    }
    res.end('data: [DONE]\n\n');
  });
  const key = 'SANCTUM_DSH_FIXTURE_KEY';
  vi.stubEnv(key, 'local-fixture');
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No loopback listener');
    let sessionId: string | undefined;
    for (const mode of ['sealed', 'private', 'resume']) {
      const events = [];
      for await (const event of runDshExec({
        command, sealed: mode === 'sealed', cwd: root, home: join(root, 'home'),
        sessionId: mode === 'resume' ? sessionId : undefined,
        modelProvider: 'openrouter', model: 'openai/gpt-4o', apiKeyEnv: key,
        baseUrl: 'http://127.0.0.1:' + address.port + '/v1', sandboxMode: 'read-only',
        basePrompt: 'fixture persona', prompt: mode, signal: AbortSignal.timeout(20000),
      })) events.push(event);
      expect(events.at(-1)).toMatchObject({ type: 'final', text: 'fixture reply', reason: { kind: 'completed' } });
      const id = events.find(e => e.type === 'session')?.sessionId;
      expect(id).toBeTruthy();
      if (mode === 'private') sessionId = id;
      if (mode === 'resume') expect(id).toBe(sessionId);
      const request = requests.at(-1)!;
      expect(JSON.stringify(request.messages)).toContain('fixture persona');
      if (mode === 'sealed') expect(request.tools ?? []).toHaveLength(0);
      else expect(request.tools?.length).toBeGreaterThan(0);
    }
    expect(requests).toHaveLength(3);
  } finally {
    vi.unstubAllEnvs();
    server.close();
    await rm(root, { recursive: true, force: true });
  }
}, 75000);
