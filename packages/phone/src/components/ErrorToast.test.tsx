// The pop-up: what it measures to find its place, when it takes touches, and that it is announced. The measuring runs against a fake document whose
// elements report where they are; the component draws through the hook runtime.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { mount, findAll, hooks } from '../../../frontend/src/test-helpers/hookRuntime';
import { measureFloorTop, measureHeaderBottom, toastPointerEvents } from './ErrorToast';

let ErrorToast: (props: { message: string | null; accent: string }) => any;
beforeAll(async () => {
  vi.resetModules();
  vi.doMock('react', async () => { const actual = await vi.importActual<typeof import('react')>('react'); return { ...actual, ...hooks, default: { ...actual, ...hooks } }; });
  ({ ErrorToast } = await import('./ErrorToast'));
});
afterAll(() => { vi.doUnmock('react'); vi.resetModules(); });

const box = (top: number, bottom = top + 30) => ({ getBoundingClientRect: () => ({ top, bottom, height: bottom - top }) });
function root(opts: { wrapTop?: number; floats?: number[]; headerBottom?: number }) {
  const wrap = opts.wrapTop === undefined ? null : { ...box(opts.wrapTop, opts.wrapTop + 100), querySelectorAll: () => (opts.floats ?? []).map((t) => box(t)) };
  const header = opts.headerBottom === undefined ? null : box(opts.headerBottom - 90, opts.headerBottom);
  return { querySelector: (sel: string) => (sel === '.aerie-composer-wrap' ? wrap : sel === '[data-messages-header]' ? header : null) } as unknown as ParentNode;
}

describe('where the pop-up finds the floor', () => {
  it('the message box when nothing floats above it', () => { expect(measureFloorTop(root({ wrapTop: 700 }))).toBe(700); });
  it('the highest thing floating above the box (Stop generating, a voice line, Jump to latest)', () => {
    expect(measureFloorTop(root({ wrapTop: 700, floats: [660, 612, 690] }))).toBe(612);
  });
  it('a float lower than the box does not lower the floor', () => { expect(measureFloorTop(root({ wrapTop: 700, floats: [740] }))).toBe(700); });
  it('a float that takes no room (zero height) is not counted', () => {
    const r = { querySelector: () => ({ ...box(700), querySelectorAll: () => [{ getBoundingClientRect: () => ({ top: 10, bottom: 10, height: 0 }) }] }) } as unknown as ParentNode;
    expect(measureFloorTop(r)).toBe(700);
  });
  it('nothing measured when there is no message box', () => { expect(measureFloorTop(root({}))).toBeNull(); });
  it('the bottom of the header that belongs to Messages, or nothing', () => {
    expect(measureHeaderBottom(root({ headerBottom: 101 }))).toBe(101);
    expect(measureHeaderBottom(root({}))).toBeNull();
  });
});

describe('when it takes touches', () => {
  it('never, so Stop generating and the box stay tappable, except in a window of its own that scrolls above the box', () => {
    expect(toastPointerEvents(null)).toBe('none');
    expect(toastPointerEvents({ top: 100, maxHeight: 120, scrolls: false, overlapsBox: false })).toBe('none');
    expect(toastPointerEvents({ top: 100, maxHeight: 120, scrolls: true, overlapsBox: false })).toBe('auto');
    expect(toastPointerEvents({ top: 100, maxHeight: 44, scrolls: true, overlapsBox: true })).toBe('none');
  });
});

describe('it is announced', () => {
  it('the live region is always there, empty with no message, so a new message is read out when it appears', () => {
    const idle = mount(ErrorToast, { message: null, accent: '#fff' });
    const region = idle.tree();
    expect(region.props.role).toBe('status');
    expect(region.props['aria-live']).toBe('polite');
    expect(findAll(region, (e) => 'data-toast' in e.props)).toEqual([]);
    const shown = mount(ErrorToast, { message: 'Only 8 more documents can be added.', accent: '#fff' });
    expect(shown.tree().props['aria-live']).toBe('polite');
    const toast = findAll(shown.tree(), (e) => 'data-toast' in e.props)[0];
    expect(JSON.stringify(toast.props.children)).toContain('Only 8 more documents');
    expect(toast.props.style.pointerEvents).toBe('none');
  });
});

// ── on screen: the pop-up finds its place and keeps the messages out from under it ──
describe('on screen', () => {
  afterEach(() => vi.unstubAllGlobals());
  function screen(opts: { wrapTop: number; floats?: number[]; headerBottom: number; vh?: number }) {
    const vars: Record<string, string> = {};
    const wrap = { ...box(opts.wrapTop, opts.wrapTop + 100), querySelectorAll: () => (opts.floats ?? []).map((t) => box(t)) };
    const header = box(opts.headerBottom - 90, opts.headerBottom);
    vi.stubGlobal('document', { documentElement: { style: { setProperty: (n: string, v: string) => { vars[n] = v; }, removeProperty: (n: string) => { delete vars[n]; } } }, querySelector: (sel: string) => (sel === '.aerie-composer-wrap' ? wrap : sel === '[data-messages-header]' ? header : null) });
    vi.stubGlobal('window', { innerHeight: opts.vh ?? 844, addEventListener() {}, removeEventListener() {} });
    return vars;
  }
  const toastEl = (v: ReturnType<typeof mount>) => findAll(v.tree(), (e) => 'data-toast' in e.props)[0];
  const put = (v: ReturnType<typeof mount>, props: { message: string; accent: string }, height = 32) => { const t = toastEl(v); t.props.ref.current = { scrollHeight: height, style: { maxHeight: '' } }; v.rerender({ ...props, message: props.message + ' ' }); /* a changed message runs the measuring again, now that the element is there */ };

  it('lands a gap above the highest float, under the header, and keeps the list clear of the band it covers', () => {
    const vars = screen({ wrapTop: 700, floats: [650], headerBottom: 100 });
    const props = { message: 'Only 8 more documents can be added.', accent: '#fff' };
    const v = mount(ErrorToast, props);
    put(v, props);
    const t = toastEl(v);
    expect(t.props.style.top).toBe(650 - 8 - 32); // a gap over the highest float
    expect(t.props.style.visibility).toBe('visible');
    expect(vars['--float-reserve']).toBe(`${700 - (650 - 8 - 32)}px`); // from its top down to the message box
  });
  it('gives the room back when the message goes', () => {
    const vars = screen({ wrapTop: 700, headerBottom: 100 });
    const props = { message: 'Hello', accent: '#fff' };
    const v = mount(ErrorToast, props);
    put(v, props);
    expect(vars['--float-reserve']).toBeDefined();
    v.rerender({ message: null, accent: '#fff' });
    expect(vars['--float-reserve']).toBeUndefined();
  });
  it('and when the pop-up is taken off the screen with its message still up (the screen closes), too', () => {
    const vars = screen({ wrapTop: 700, headerBottom: 100 });
    const props = { message: 'Hello', accent: '#fff' };
    const v = mount(ErrorToast, props);
    put(v, props);
    expect(vars['--float-reserve']).toBeDefined();
    v.unmount();
    expect(vars['--float-reserve']).toBeUndefined();
  });
  it('a tall message stays under the header and scrolls in a window above the box, taking touches there', () => {
    screen({ wrapTop: 700, headerBottom: 100 });
    const props = { message: 'x'.repeat(800), accent: '#fff' };
    const v = mount(ErrorToast, props);
    put(v, props, 900);
    const t = toastEl(v);
    expect(t.props.style.top).toBe(108);
    expect(t.props.style.overflowY).toBe('auto');
    expect(t.props.style.pointerEvents).toBe('auto');
  });
});
