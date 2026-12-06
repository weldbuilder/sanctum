// The bubble's two wirings that no markup test reaches: the speaker button hands the message to read aloud, and a row of reactions is watched for
// size changes. The bubble runs for real under the hook runtime; read aloud and the resize watch are fakes that record how they were called.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { mount, findAll, click, hooks } from '../../../frontend/src/test-helpers/hookRuntime';
import { THEMES } from '../lib/theme';

const started: Array<{ id: string; content?: string; tail?: string }> = [];
const watched: Array<{ el: unknown; measure: () => void; stopped: boolean }> = [];
let MessageBubble: (props: any) => any;
beforeAll(async () => {
  vi.resetModules();
  vi.doMock('react', async () => { const actual = await vi.importActual<typeof import('react')>('react'); return { ...actual, ...hooks, default: { ...actual, ...hooks } }; });
  vi.doMock('../lib/read-aloud-player', async () => ({
    ...(await vi.importActual<object>('../lib/read-aloud-player')),
    readMessage: (_reader: unknown, m: { id: string; content?: string; attachmentTail?: string }) => { started.push({ id: m.id, content: m.content, tail: m.attachmentTail }); return true; },
  }));
  vi.doMock('../lib/resize-watch', () => ({ watchResize: (el: unknown, measure: () => void) => { const w = { el, measure, stopped: false }; watched.push(w); return () => { w.stopped = true; }; } }));
  ({ MessageBubble } = await import('./MessageBubble'));
});
afterAll(() => { vi.doUnmock('react'); vi.doUnmock('../lib/read-aloud-player'); vi.doUnmock('../lib/resize-watch'); vi.resetModules(); });
beforeEach(() => { started.length = 0; watched.length = 0; });

const themeConfig = Object.values(THEMES)[0] as never;
const base = { id: 'm1', timestamp: '2026-01-01T00:00:00Z', direction: 'outbound', content: 'Hello *there*', read: 0 };
const props = (message: object) => ({ message: { ...base, ...message }, themeConfig, themeMode: 'dark' });

describe('the speaker button', () => {
  it('hands the message (its own text and attachment tail) to read aloud when pressed', () => {
    const v = mount(MessageBubble, props({ content: 'Look [IMG]:/api/files/p.png', attachmentTail: '[IMG]:/api/files/p.png' }));
    const speaker = findAll(v.tree(), (e) => e.props['aria-label'] === 'Read aloud')[0];
    expect(speaker).toBeTruthy();
    click(speaker);
    expect(started).toEqual([{ id: 'm1', content: 'Look [IMG]:/api/files/p.png', tail: '[IMG]:/api/files/p.png' }]);
  });
  it('is there but cannot be pressed for a message with nothing to read', () => {
    const v = mount(MessageBubble, props({ content: '```\ncode\n```' }));
    const speaker = findAll(v.tree(), (e) => typeof e.props['aria-label'] === 'string' && /read aloud/i.test(e.props['aria-label']))[0];
    expect(speaker.props.disabled).toBe(true);
    expect(speaker.props['aria-label']).toBe('Nothing here to read aloud');
    expect(() => click(speaker)).toThrow();
    expect(started).toEqual([]);
  });
  it('is not offered on the person\'s own messages', () => {
    const v = mount(MessageBubble, props({ direction: 'inbound' }));
    expect(findAll(v.tree(), (e) => typeof e.props['aria-label'] === 'string' && /read aloud/i.test(e.props['aria-label']))).toEqual([]);
  });
});

describe('a row of reactions', () => {
  const withReactions = { reactions: [':a_really_long_shortcode_name_one:', ':a_really_long_shortcode_name_two:', '👍'] };
  it('is watched for size changes once it is on screen, through the flush-before-paint watcher, and let go of when the bubble goes', () => {
    const v = mount(MessageBubble, props(withReactions));
    const row = findAll(v.tree(), (e) => String(e.props.className ?? '').includes('flex-wrap') && 'ref' in e.props)[0];
    expect(row).toBeTruthy();
    const el = { offsetHeight: 60 };
    row.props.ref.current = el; // what React does when the row is on screen
    v.rerender();
    expect(watched.length).toBeGreaterThan(0);
    expect(watched.at(-1)!.el).toBe(el);
    v.unmount();
    expect(watched.at(-1)!.stopped).toBe(true);
  });
});

describe('the tray from the keyboard', () => {
  const bubbleOf = (v: ReturnType<typeof mount>) => findAll(v.tree(), (e) => e.props.role === 'group' && e.props['aria-label'] === 'Message')[0];
  const trayOf = (v: ReturnType<typeof mount>) => findAll(v.tree(), (e) => typeof e.props.className === 'string' && e.props.className.includes('absolute transition-all') && typeof e.props.onKeyDown === 'function')[0];
  const isOpen = (v: ReturnType<typeof mount>) => trayOf(v).props.className.includes('opacity-100 scale-100');
  /** A key pressed while the bubble itself has focus (or, with `from`, while something inside it has). */
  const press = (el: any, key: string, from: unknown = el) => { const calls: string[] = []; el.props.onKeyDown({ key, target: from, currentTarget: el, preventDefault: () => calls.push('prevent'), stopPropagation: () => calls.push('stop') }); return calls; };
  const withFocus = (v: ReturnType<typeof mount>) => { const focused: number[] = []; bubbleOf(v).props.ref.current = { focus: () => focused.push(1) }; return focused; };

  it('Enter opens the tray and Enter again closes it', () => {
    const v = mount(MessageBubble, props({}));
    expect(isOpen(v)).toBe(false);
    expect(press(bubbleOf(v), 'Enter')).toContain('prevent');
    v.rerender();
    expect(isOpen(v)).toBe(true);
    press(bubbleOf(v), 'Enter');
    v.rerender();
    expect(isOpen(v)).toBe(false);
  });
  it('Space opens the tray too', () => {
    const v = mount(MessageBubble, props({}));
    expect(press(bubbleOf(v), ' ')).toContain('prevent');
    v.rerender();
    expect(isOpen(v)).toBe(true);
  });
  it('a key pressed on something inside the bubble does not open it', () => {
    const v = mount(MessageBubble, props({}));
    press(bubbleOf(v), 'Enter', { inside: true });
    v.rerender();
    expect(isOpen(v)).toBe(false);
  });
  it('Escape on the bubble closes an open tray and focus stays on the bubble', () => {
    const v = mount(MessageBubble, props({}));
    const focused = withFocus(v);
    press(bubbleOf(v), 'Enter');
    v.rerender();
    expect(press(bubbleOf(v), 'Escape')).toContain('stop');
    v.rerender();
    expect(isOpen(v)).toBe(false);
    expect(focused.length).toBe(1);
  });
  it('Escape inside the tray closes it and returns focus to the bubble', () => {
    const v = mount(MessageBubble, props({}));
    const focused = withFocus(v);
    press(bubbleOf(v), 'Enter');
    v.rerender();
    expect(press(trayOf(v), 'Escape', { inside: true })).toContain('stop');
    v.rerender();
    expect(isOpen(v)).toBe(false);
    expect(focused.length).toBe(1);
  });
  it('Escape with the tray closed does nothing, and any other key leaves the tray in the tray', () => {
    const v = mount(MessageBubble, props({}));
    const focused = withFocus(v);
    expect(press(bubbleOf(v), 'Escape')).toEqual([]);
    press(bubbleOf(v), 'Enter');
    v.rerender();
    expect(press(trayOf(v), 'a', { inside: true })).toEqual([]);
    v.rerender();
    expect(isOpen(v)).toBe(true);
    expect(focused.length).toBe(0);
  });
});
