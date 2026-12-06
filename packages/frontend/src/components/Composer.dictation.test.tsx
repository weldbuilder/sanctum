// The real Composer, mounted with the hook runtime (test-helpers/hookRuntime.ts), receiving a dictation the way VoiceRecorder hands it over.
// Whatever happens next, nothing may be sent: the server has already posted the words. Re-adding ANY path to submit goes red here.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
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
  // The stores read their current state directly (no React subscription), so the component can run under the hook runtime.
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

let timers: { fn: () => void; ms: number }[];
beforeEach(() => { timers = []; });
afterEach(() => { vi.unstubAllGlobals(); });
/** Run `act`, collecting every timer it sets instead of letting it run; the global is put back straight away (the test runner needs it). */
function collectingTimers(act: () => void) {
  vi.stubGlobal('setTimeout', (fn: () => void, ms: number) => { timers.push({ fn, ms }); return timers.length; });
  try { act(); } finally { vi.unstubAllGlobals(); }
}

describe('the real Composer receiving a dictation', () => {
  it.each([false, true])('(while a reply is streaming: %s) shows the words, then gives the box back, and sends nothing: not a message, not a stop', (streaming) => {
    const onSend = vi.fn();
    const onStop = vi.fn();
    const storeSend = vi.fn();
    useChatStore.setState({ send: storeSend });
    const view = mount(Composer, { onSend, onStop, isStreaming: streaming, disabled: false });
    const box = { value: 'Sam, about tomorrow:', style: {}, scrollHeight: 20, focus() {}, setSelectionRange() {} };
    const textarea = findAll(view.tree(), (e) => e.type === 'textarea')[0];
    textarea.props.ref.current = box; // what React does when it draws the box
    if (streaming) textarea.props.onInput(); // with text in the box the mic is offered while a reply streams (steer mode)
    const voice = findAll(view.tree(), (e) => typeof e.props.onTranscript === 'function')[0];
    expect(voice).toBeTruthy();

    collectingTimers(() => voice.props.onTranscript('hello from Echo'));
    expect(box.value).toBe('hello from Echo');

    // every timer the composer set, however long: all run, in order
    const ran: number[] = [];
    for (let i = 0; i < timers.length; i++) { ran.push(timers[i].ms); timers[i].fn(); }
    expect(ran.length).toBeGreaterThan(0);
    expect(box.value).toBe('Sam, about tomorrow:'); // the box is given back
    expect(onSend).not.toHaveBeenCalled();
    expect(onStop).not.toHaveBeenCalled(); // no stop_generation, which would cancel the reply the server's post started
    expect(storeSend).not.toHaveBeenCalled();
    view.unmount();
  });
});

// A reply that begins while the person is recording must not end the recording: the recorder's unmount would end it and send it off.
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
