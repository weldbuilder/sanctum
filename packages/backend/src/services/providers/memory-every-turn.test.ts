// A resumed Codex or dsh session is given its recalled memory and the Mind's state line on every turn (it may have compacted the earlier
// ones away, and says nothing when it does), except a recalled line still word for word in the prompt. Real recall; providers stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({ home: '', input: '' }));

vi.mock('../../config.js', () => ({
  getSanctumConfig: () => ({
    identity: {}, revien: { enabled: true, url: 'http://127.0.0.1:7437', recall_limit: 6, timeout_ms: 2500 },
    agent: {
      cwd: h.home, local_recall: false, rolling: { history_max_chars: 24000, history_max_turns: 30, claude: false, codex: false, dsh: false },
      codex: { model: '', model_autonomous: '', sandbox_mode: 'workspace-write', network_access: true, additional_directories: [], base_instructions_file: '' },
      dsh: { command: 'dsh', model: '', model_autonomous: '', model_provider: '', api_key_env: '', base_url: '', home: '', sandbox_mode: 'workspace-write', base_instructions_file: '' },
    },
  }),
  PROJECT_ROOT: '/tmp/test',
}));
vi.mock('./codex-exec.js', () => ({ materializeBaseInstructions: () => '/tmp/base.md', runCodexExec: () => (async function* () {})() }));
// Each stub turn completes in session S1, so a rule that marked what a finished turn carried would apply.
vi.mock('./dsh-exec.js', () => ({ runDshExec: (p: any) => { h.input = p.prompt; return (async function* () {
  yield { type: 'session', sessionId: 'S1', cwd: '/tmp' };
  yield { type: 'text', text: 'Hello Sam.' };
  yield { type: 'status', phase: 'turn_end', turn: 1, reason: { kind: 'completed' } };
  yield { type: 'final', text: 'Hello Sam.' };
})(); } }));
vi.mock('../rolling-context.js', () => ({ getRolling: () => ({ readTurns: async () => [], readForServe: async () => null, maybeCompact: () => Promise.resolve({}) }) }));
vi.mock('../consent/gate.js', () => ({ runLimits: (c: any) => ({ sandboxMode: c.sandboxMode, networkAccess: c.networkAccess, additionalDirectories: [], restricted: [] }) }));
vi.mock('../local-recall.js', () => ({ localRecall: async () => '' }));
vi.mock('../mind-client.js', async (orig) => {
  const real = await orig<typeof import('../mind-client.js')>();
  return { ...real, mindStateBlock: async () => real.renderMindState({ sections: { state: { mood: 'warm', energy: 6, momentum: 'steady' }, weather: { report: 'a quiet evening, low pressure' } } }) };
});
vi.mock('@openai/codex-sdk', () => ({
  Codex: class {
    startThread() { return this.t(); }
    resumeThread() { return this.t(); }
    t() {
      return { runStreamed: async (input: string) => { h.input = input; return { events: (async function* () {
        yield { type: 'thread.started', thread_id: 'S1' };
        yield { type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Hello Sam.' } };
        yield { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } };
      })() }; } };
    }
  },
}));

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexQuery } from './codex.js';
import { dshQuery } from './dsh.js';
import { initDb, createThread } from '../db.js';

const X = 'Echo keeps the lighthouse key under the blue stone';
const STATE = 'State: mood warm, energy 6, momentum steady';

beforeEach(() => {
  h.home = mkdtempSync(join(tmpdir(), 'sanctum-every-turn-'));
  initDb(':memory:');
  createThread({ id: 'th', name: 'T', type: 'daily', createdAt: new Date().toISOString() });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => (String(url).endsWith('/v1/recall') ? { results: [{ node_id: 'X', content: X }], semantic_active: true } : {}) })));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe.each([['codex', codexQuery], ['dsh', dshQuery]] as const)('%s: a resumed session', (_name, query) => {
  const turn = async (message: string, resume?: string): Promise<string> => {
    h.input = '';
    for await (const _ of query({ prompt: message, options: { resume, sanctum: { threadId: 'th', userContent: message } } as any }) as any) { /* drain */ }
    return h.input;
  };

  it('is given the recalled line and the state line again on its next turn', async () => {
    const first = await turn('what about the lighthouse?');
    expect(first).toContain(X);
    expect(first).toContain(STATE);
    const second = await turn('and the lighthouse again?', 'S1');
    expect(second).toContain(X);
    expect(second).toContain(STATE);
  });

  it('is not given a recalled line that is still word for word in this turn\'s prompt', async () => {
    await turn('what about the lighthouse?');
    const second = await turn(`you said: ${X}`, 'S1');
    expect(second).not.toContain(`- ${X}`);
    expect(second).toContain(STATE);
  });
});
