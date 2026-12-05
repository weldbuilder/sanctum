// Say a recalled node once per session, through the Codex adapter: real recall, real marks, real threads table; Codex and Revien stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({ rolling: false, home: '', id: '', fail: false, input: '' }));

vi.mock('../../config.js', () => ({
  getSanctumConfig: () => ({
    identity: {}, revien: { enabled: true, url: 'http://127.0.0.1:7437', recall_limit: 3, timeout_ms: 2500 },
    agent: { cwd: h.home, local_recall: false, codex: { model: '', model_autonomous: '', sandbox_mode: 'workspace-write', network_access: true, additional_directories: [], base_instructions_file: '' }, rolling: { history_max_chars: 24000, history_max_turns: 30, claude: false, codex: h.rolling } },
  }),
  PROJECT_ROOT: '/tmp/test',
}));
vi.mock('./codex-exec.js', () => ({
  materializeBaseInstructions: () => '/tmp/base.md',
  runCodexExec: (p: any) => { h.input = p.prompt; return (async function* () {
    yield { type: 'thread.started', thread_id: 'ignored' };
    yield { type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Hello Sam.' } };
    yield { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } };
  })(); },
}));
vi.mock('../rolling-context.js', () => ({ getRolling: () => ({ readTurns: async () => [], readForServe: async () => null, maybeCompact: () => Promise.resolve({}) }) }));
vi.mock('../consent/gate.js', () => ({ runLimits: (c: any) => ({ sandboxMode: c.sandboxMode, networkAccess: c.networkAccess, additionalDirectories: [], restricted: [] }) }));
vi.mock('../mind-client.js', () => ({ mindStateBlock: async () => '' }));
vi.mock('../local-recall.js', () => ({ localRecall: async () => '' }));
vi.mock('@openai/codex-sdk', () => ({
  Codex: class {
    startThread() { return this.t(); }
    resumeThread() { return this.t(); }
    t() {
      return {
        runStreamed: async (input: string) => {
          if (h.fail) throw new Error('rate limited'); // Codex failed before the model saw anything
          h.input = input;
          return { events: (async function* () {
            yield { type: 'thread.started', thread_id: h.id };
            yield { type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Hello Sam.' } };
            yield { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } };
          })() };
        },
      };
    }
  },
}));

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexQuery } from './codex.js';
import { initDb, createThread, getThread, updateThreadSession } from '../db.js';

const X = 'Echo keeps the lighthouse key under the blue stone';

/** One turn as agent.ts runs it: resume the thread's session, then store the session id the turn reported. */
async function turn(o: { id?: string; fail?: boolean; wake?: boolean; rolling?: boolean } = {}): Promise<string> {
  h.id = o.id ?? ''; h.fail = !!o.fail; h.rolling = !!o.rolling; h.input = '';
  const resume = getThread('th')?.current_session_id ?? undefined;
  const q = codexQuery({ prompt: o.wake ? 'a wake' : 'what about the lighthouse?', options: { resume, sanctum: { threadId: 'th', userContent: 'what about the lighthouse?', autonomous: o.wake } } as any });
  let session = '';
  try { for await (const m of q as any) if (m.session_id) session = m.session_id; } catch { /* the router fails over; the fallback holds no session */ }
  if (session) updateThreadSession('th', session);
  return h.input;
}

beforeEach(() => {
  h.home = mkdtempSync(join(tmpdir(), 'sanctum-once-'));
  initDb(':memory:');
  createThread({ id: 'th', name: 'T', type: 'daily', createdAt: new Date().toISOString() });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => (String(url).endsWith('/v1/recall') ? { results: [{ node_id: 'X', content: X }], semantic_active: true } : {}) })));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('a recalled node is said once per session', () => {
  it('a fresh session is given X on its first turn and not again when it is resumed', async () => {
    expect(await turn({ id: 'S1' })).toContain(X);
    expect(await turn({ id: 'S1' })).not.toContain(X);
  });

  it('a replaced session (S1 to S2) is given X again', async () => {
    expect(await turn({ id: 'S1' })).toContain(X);
    updateThreadSession('th', 'S2');
    expect(await turn({ id: 'S2' })).toContain(X);
  });

  it('a turn that fails before the model saw the prompt leaves no mark', async () => {
    expect(await turn({ id: 'S1' })).toContain(X);
    updateThreadSession('th', 'S2');
    await turn({ id: 'S2', fail: true });
    expect(await turn({ id: 'S2' })).toContain(X);
  });

  it('a failed turn, then a wake on a fresh session: the next turn still gives that session X', async () => {
    await turn({ fail: true }); // recalls X, Codex fails; the fallback answers and leaves no session id
    await turn({ id: 'T1', wake: true }); // no memory on a wake; a fresh session T1
    expect(await turn({ id: 'T1' })).toContain(X);
  });

  it('rolling switched off: X is said in the first real session and not again on its second turn', async () => {
    await turn({ rolling: true });
    expect(getThread('th')?.current_session_id).toBe('rolling:th');
    expect(await turn({ id: 'C1' })).toContain(X);
    expect(await turn({ id: 'C1' })).not.toContain(X);
  });
});
