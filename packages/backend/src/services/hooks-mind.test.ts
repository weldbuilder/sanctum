import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config.js', () => ({
  getSanctumConfig: vi.fn().mockReturnValue({
    identity: { companion_name: 'Test', user_name: 'User', timezone: 'UTC' },
    hooks: { context_injection: false, safe_write_prefixes: [], workspace_root: '', vault_path: '', extra_write_paths: [] },
    agent: { cwd: '/home/user/companion', mcp_json_path: '' },
    integrations: { mind_cloud: { enabled: false, mcp_url: '', mind_id: '' } },
  }),
  PROJECT_ROOT: '/tmp/test',
}));
vi.mock('./db.js', () => ({
  getMessages: vi.fn().mockReturnValue([]),
  getConfig: vi.fn().mockReturnValue(null),
  setConfig: vi.fn(),
  getActiveTriggers: vi.fn().mockReturnValue([]),
  createMessage: vi.fn(),
  updateThreadActivity: vi.fn(),
}));
vi.mock('./audit.js', () => ({ logToolUse: vi.fn() }));
vi.mock('./files.js', () => ({ saveFile: vi.fn(), saveFileFromBase64: vi.fn(), saveFileInternal: vi.fn(), getContentTypeFromMime: vi.fn() }));

const mind = vi.hoisted(() => ({ state: 0, wake: 0, block: 'BLOCK', searches: 0 }));
vi.mock('./mind-client.js', () => ({
  mindStateBlock: async () => { mind.state++; return mind.block; },
  mindWakeBlock: async () => { mind.wake++; return mind.block; },
}));

import { createHooks, prefetchMindContext, type HookContext } from './hooks.js';
import { markInjected } from './memory-state.js';

const ctx = (over: Partial<HookContext> = {}): HookContext => ({
  threadId: 't', threadName: 'n', threadType: 'daily', streamMsgId: 's', isAutonomous: false,
  registry: {} as any, sessionId: null, platform: 'web', toolInsertions: [], getTextLength: () => 0, ...over,
});
const submit = async (c: HookContext, prompt: string) => {
  const hooks = createHooks(c) as any;
  return hooks.UserPromptSubmit[0].hooks[0]({ hook_event_name: 'UserPromptSubmit', prompt }, undefined, { signal: new AbortController().signal });
};

beforeEach(() => { mind.state = 0; mind.wake = 0; mind.block = 'STATE-LINE'; });
/** A Claude turn in session `id` that finished: agent.ts marks the line it carried as held by that session. */
const finished = (c: HookContext, id: string) => { c.sessionId = id; markInjected(c.threadId, id, [], c.mindSent); };

describe('the Mind state line in the UserPromptSubmit hook', () => {
  it('is added every turn when the prompt is rebuilt each turn (Claude rolling)', async () => {
    const c = ctx({ rollingPrompt: true });
    expect((await submit(c, 'what do you remember about the relay?')).hookSpecificOutput.additionalContext).toBe('STATE-LINE');
    expect((await submit(c, 'and another thing entirely, please')).hookSpecificOutput.additionalContext).toBe('STATE-LINE');
  });
  it('on a session that keeps its history it is added only when its text changed', async () => {
    const c = ctx({ rollingPrompt: false, threadId: 't-kept' });
    expect((await submit(c, 'first message here, long enough')).hookSpecificOutput.additionalContext).toBe('STATE-LINE');
    finished(c, 'S1');
    expect(await submit(c, 'second message here, long enough')).toEqual({ continue: true });
    mind.block = 'NEW-STATE-LINE';
    expect((await submit(c, 'third message here, long enough')).hookSpecificOutput.additionalContext).toBe('NEW-STATE-LINE');
  });
  it('is sent again in another session, and after a turn that did not finish', async () => {
    const c = ctx({ rollingPrompt: false, threadId: 't-other' });
    await submit(c, 'first message here, long enough');
    finished(c, 'S1');
    c.sessionId = 'S2';
    expect((await submit(c, 'second message here, long enough')).hookSpecificOutput.additionalContext).toBe('STATE-LINE');
    expect((await submit(c, 'the S2 turn above failed, so again')).hookSpecificOutput.additionalContext).toBe('STATE-LINE');
  });
  it('is added for a short message too (the state does not depend on what was said), but never for a wake or the public lane', async () => {
    expect((await submit(ctx({ rollingPrompt: true }), 'ok')).hookSpecificOutput.additionalContext).toBe('STATE-LINE');
    mind.state = 0;
    await submit(ctx({ isAutonomous: true }), 'a long enough autonomous prompt');
    await submit(ctx({ noMemory: true }), 'a long enough public lane message');
    expect(mind.state).toBe(0);
  });
  it('adds nothing when the Mind is off or unreachable', async () => {
    mind.block = '';
    const out = await submit(ctx({ rollingPrompt: true }), 'something else entirely, a new question');
    expect(out).toEqual({ continue: true });
  });
});

describe('prefetchMindContext', () => {
  it('is the Mind client wake block, unchanged', async () => {
    expect(await prefetchMindContext()).toBe('STATE-LINE'); // the mock's wake block
    expect(mind.wake).toBe(1);
  });
});
