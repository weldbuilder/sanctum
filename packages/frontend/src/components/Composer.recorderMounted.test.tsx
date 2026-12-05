// A reply that begins while the person is recording must not end the recording. The Composer used to stop drawing <VoiceRecorder> when a reply
// streamed into an empty box (its button becomes Stop), and the recorder's unmount ends the recording and sends it off. The recorder now stays in
// the same place in the tree, told `hidden`, and draws nothing only while it is idle.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mount, findAll, hooks } from '../test-helpers/hookRuntime';

let Composer: (props: any) => any;
let VoiceRecorder: (props: any) => any;
let useChatStore: any;
beforeAll(async () => {
  vi.resetModules();
  vi.doMock('react', async () => {
    const actual = await vi.importActual<typeof import('react')>('react');
    return { ...actual, ...hooks, default: { ...actual, ...hooks } };
  });
  vi.doMock('zustand', async () => {
    const actual = await vi.importActual<typeof import('zustand')>('zustand');
    const create: any = (init?: any) => {
      if (!init) return (init2: any) => create(init2);
      const api = actual.createStore(init);
      return Object.assign((sel: (s: any) => any = (x) => x) => sel(api.getState()), api);
    };
    return { ...actual, create };
  });
  ({ Composer } = await import('./Composer'));
  ({ VoiceRecorder } = await import('./VoiceRecorder'));
  ({ useChatStore } = await import('../store/chat'));
});
afterAll(() => { vi.doUnmock('react'); vi.doUnmock('zustand'); vi.resetModules(); });

const recorders = (view: ReturnType<typeof mount>) => findAll(view.tree(), (e) => e.type === VoiceRecorder);

describe('the Composer keeps the recorder mounted when a reply begins', () => {
  it('with an empty box, a reply starting does not remove the recorder from the tree (its unmount would end the recording)', () => {
    const view = mount(Composer, { onSend: vi.fn(), onStop: vi.fn(), isStreaming: false, disabled: false });
    expect(recorders(view)).toHaveLength(1);
    expect(recorders(view)[0].props.hidden).toBeFalsy();
    view.rerender({ onSend: vi.fn(), onStop: vi.fn(), isStreaming: true, disabled: false });
    expect(recorders(view)).toHaveLength(1);
    expect(recorders(view)[0].props.hidden).toBe(true); // Stop mode: the recorder draws only if it is recording or waiting for words
    view.rerender({ onSend: vi.fn(), onStop: vi.fn(), isStreaming: false, disabled: false });
    expect(recorders(view)).toHaveLength(1);
    expect(recorders(view)[0].props.hidden).toBeFalsy();
    view.unmount();
  });

  it('the recorder stays in the same slot across the change, so React keeps its state instead of mounting a new one', () => {
    const view = mount(Composer, { onSend: vi.fn(), onStop: vi.fn(), isStreaming: false, disabled: false });
    const actions = () => findAll(view.tree(), (e) => String(e.props.className ?? '') === 'composer-actions')[0];
    const kids = () => (Array.isArray(actions().props.children) ? actions().props.children : [actions().props.children]);
    const slot = () => kids().findIndex((c: any) => c && c.type === VoiceRecorder);
    const before = slot();
    expect(before).toBeGreaterThanOrEqual(0);
    view.rerender({ onSend: vi.fn(), onStop: vi.fn(), isStreaming: true, disabled: false });
    expect(slot()).toBe(before);
    view.unmount();
  });

  it('beside the Stop button the recorder is still drawn in the same actions row', () => {
    const view = mount(Composer, { onSend: vi.fn(), onStop: vi.fn(), isStreaming: true, disabled: false });
    expect(findAll(view.tree(), (e) => e.props['aria-label'] === 'Stop generation (Esc)')).toHaveLength(1);
    expect(recorders(view)).toHaveLength(1);
    view.unmount();
  });
});

void useChatStore;
