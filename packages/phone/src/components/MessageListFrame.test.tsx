import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mount, findAll, hooks } from '../../../frontend/src/test-helpers/hookRuntime';
import { setFloatReserve, clearFloatReserves } from '../lib/float-reserve';

let MessageListFrame: (props: any) => any;
let LIST_BOTTOM_PADDING: string;
beforeAll(async () => {
  vi.resetModules();
  vi.doMock('react', async () => { const actual = await vi.importActual<typeof import('react')>('react'); return { ...actual, ...hooks, default: { ...actual, ...hooks } }; });
  ({ MessageListFrame, LIST_BOTTOM_PADDING } = await import('./MessageListFrame'));
});
afterAll(() => { vi.doUnmock('react'); vi.resetModules(); clearFloatReserves(); });

describe('the message list frame', () => {
  it('is the element the float reserve looks for (main[data-message-list]), scrolls, and pads its bottom by the reserve', () => {
    const v = mount(MessageListFrame, { scrollRef: { current: null }, children: 'x' });
    const main = v.tree();
    expect(main.type).toBe('main');
    expect(main.props['data-message-list']).toBe('');
    expect(main.props.style).toEqual({ paddingBottom: LIST_BOTTOM_PADDING }); // and nothing after it that could override it
    expect(LIST_BOTTOM_PADDING).toContain('var(--float-reserve, 0px)');
    expect(main.props.className).toContain('overflow-y-auto');
    expect(main.props.className).toMatch(/\bpt-6\b/);
  });
  it('hands the scroll area back to its owner: the ref it is given is the one on the element', () => {
    const ref = { current: null };
    const v = mount(MessageListFrame, { scrollRef: ref, children: 'x' });
    expect(v.tree().props.ref).toBe(ref);
  });
  it('carries its children inside the element, unwrapped', () => {
    const v = mount(MessageListFrame, { scrollRef: { current: null }, children: 'the thread' });
    expect(v.tree().props.children).toBe('the thread');
  });
  it('the padding is the usual room plus the reserve, nothing less', () => {
    expect(LIST_BOTTOM_PADDING).toBe('calc(1.5rem + var(--float-reserve, 0px))');
  });
  it('the reserve really finds it: a list at its bottom is kept at its bottom when the reserve is set', () => {
    const list = { scrollTop: 600, scrollHeight: 1000, clientHeight: 400 };
    const vars: Record<string, string> = {};
    const doc = { documentElement: { style: { setProperty: (n: string, val: string) => { vars[n] = val; }, removeProperty: (n: string) => { delete vars[n]; } } }, querySelector: (sel: string) => (sel === 'main[data-message-list]' ? list : null) };
    setFloatReserve('t', 60, doc);
    expect(vars['--float-reserve']).toBe('60px');
    expect(list.scrollTop).toBe(1000);
    clearFloatReserves();
  });
  it('App draws its thread inside this frame', () => {
    const app = readFileSync(fileURLToPath(new URL('../App.tsx', import.meta.url)), 'utf8');
    expect(app).toContain('<MessageListFrame scrollRef={scrollContainerRef}>');
    expect(app).not.toMatch(/<main[^>]*data-message-list/);
  });
});
