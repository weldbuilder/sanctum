import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { watchNoticeReserve, NOTICE_RESERVE_VAR } from './noticeReserve';

// The test environment has no DOM, so this is a small stand-in: only the two selectors the code means match anything,
// the list's scroll height follows the published padding the way a browser's does, clamping the reader, and a change of
// scroll position (not of height) fires a scroll event, which does not bubble: an ancestor sees it only by capture.
class El {
  parentElement: El | null = null;
  children: El[] = [];
  vars = new Map<string, string>();
  writes = 0;
  height = 0; margin = 0;
  scrollHeight = 0; clientHeight = 0;
  private top = 0;
  get scrollTop() { return this.top; }
  set scrollTop(v: number) {
    if (v === this.top) return;
    this.top = v;
    this.scrolls.forEach(l => l.f({ target: this }));
    for (let p = this.parentElement; p; p = p.parentElement) p.scrolls.filter(l => l.capture).forEach(l => l.f({ target: this }));
  }
  scrolls: { f: (e: { target: El }) => void; capture: boolean }[] = [];
  addEventListener(type: string, f: (e: { target: El }) => void, capture?: boolean) { if (type === 'scroll') this.scrolls.push({ f, capture: capture === true }); }
  removeEventListener(type: string, f: (e: { target: El }) => void, capture?: boolean) { this.scrolls = this.scrolls.filter(l => l.f !== f || l.capture !== (capture === true)); }
  onStyle = () => {};
  constructor(public cls: string) {}
  style = {
    getPropertyValue: (k: string) => this.vars.get(k) ?? '',
    setProperty: (k: string, v: string) => { this.writes++; this.vars.set(k, v); this.onStyle(); },
    removeProperty: (k: string) => { this.writes++; this.vars.delete(k); this.onStyle(); },
  };
  add(c: El) { c.parentElement = this; this.children.push(c); return c; }
  remove(c: El) { c.parentElement = null; this.children = this.children.filter(x => x !== c); }
  getBoundingClientRect() { return { height: this.height }; }
  querySelectorAll(sel: string) { return sel === ':scope > .upload-error' ? this.children.filter(c => c.cls === 'upload-error') : []; }
  querySelector(sel: string) { return sel === '.message-list-container' ? this.children.find(c => c.cls === sel.slice(1)) ?? null : null; }
}

/** Stands in for ResizeObserver: `fire` is the browser noticing a change. */
class FakeObserver {
  static all: FakeObserver[] = [];
  targets: El[] = [];
  constructor(private cb: () => void) { FakeObserver.all.push(this); }
  observe(t: El) { this.targets.push(t); }
  disconnect() { this.targets = []; }
  fire() { if (this.targets.length) this.cb(); }
}
const fire = () => FakeObserver.all.forEach(o => o.fire());

beforeEach(() => { FakeObserver.all = []; vi.stubGlobal('ResizeObserver', FakeObserver); });
afterEach(() => vi.unstubAllGlobals());

function chat() {
  const area = new El('main-area');
  const list = area.add(new El('message-list-container'));
  const composer = area.add(new El('composer'));
  const reserve = () => parseFloat(area.vars.get(NOTICE_RESERVE_VAR) ?? '') || 0;
  list.clientHeight = 800;
  area.onStyle = () => {
    list.scrollHeight = 3000 + reserve();
    list.scrollTop = Math.min(list.scrollTop, list.scrollHeight - list.clientHeight);
  };
  area.onStyle();
  list.scrollTop = 2200; // at the bottom
  vi.stubGlobal('getComputedStyle', (e: El) => ({ marginTop: '0px', marginBottom: `${e.margin}px` }));
  const notice = (h: number) => { const n = composer.add(new El('upload-error')); n.height = h; n.margin = 6; return n; };
  const fromBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight;
  const watch = () => watchNoticeReserve(composer as unknown as HTMLElement);
  return { area, list, composer, notice, reserve, fromBottom, watch };
}

describe('watchNoticeReserve', () => {
  it('with no notice writes nothing at all: at mount, on a resize, or at cleanup', () => {
    const c = chat();
    const stop = c.watch();
    fire();
    stop();
    expect(c.area.writes + c.composer.writes).toBe(0);
    expect(c.list.scrollTop).toBe(2200);
  });

  it('reserves every notice with its margins, on the chat area, and nothing else in the composer', () => {
    const c = chat();
    c.watch();
    c.notice(30); c.notice(24);
    c.composer.add(new El('attachment-strip')).height = 500;
    fire();
    expect(c.area.vars.get(NOTICE_RESERVE_VAR)).toBe('66px');
    expect(c.composer.vars.size).toBe(0);
  });

  it('keeps a reader at the bottom at the bottom as a notice comes, grows, shrinks, is replaced and goes', () => {
    const c = chat();
    c.watch();
    c.list.scrollTop -= 3; // a fling that stops a few px short is still at the bottom
    const n = c.notice(30); fire();
    expect([c.reserve(), c.fromBottom()]).toEqual([36, 0]);
    n.height = 130; fire();
    expect([c.reserve(), c.fromBottom()]).toEqual([136, 0]);
    n.height = 50; fire();
    expect([c.reserve(), c.fromBottom()]).toEqual([56, 0]);
    c.composer.remove(n); c.notice(90); fire();
    expect([c.reserve(), c.fromBottom()]).toEqual([96, 0]);
    c.composer.children = []; fire();
    expect([c.area.vars.has(NOTICE_RESERVE_VAR), c.fromBottom()]).toEqual([false, 0]);
  });

  it('keeps a reader at the bottom there when the list shrinks in the frame a notice comes, but not one who scrolled up', () => {
    // A refused send on a phone: the update banner takes 33 px off the top of the list as the paused notice appears,
    // and the draft put back scrolls the composer's own text box in the same frame.
    const c = chat();
    c.watch();
    c.list.clientHeight -= 33;
    c.composer.add(new El('textarea')).scrollTop = 5;
    c.notice(30); fire();
    expect(c.fromBottom()).toBe(0);
    const d = chat();
    d.watch();
    d.list.scrollTop -= 40;
    d.list.clientHeight -= 33;
    d.notice(30); fire();
    expect(d.list.scrollTop).toBe(2160); // more than the slack up before and after the change: not moved
  });

  it('pins a reader left near the end by a notice that went, when the next one comes', () => {
    // Scrolled up 80 px past a 62 px notice; when it goes the list shrinks with no scroll event, leaving them 18 px up.
    const c = chat();
    c.watch();
    const n = c.notice(56); fire();
    c.list.scrollTop -= 80;
    c.composer.remove(n); fire();
    expect(c.fromBottom()).toBe(18);
    c.notice(56); fire(); // the retried upload fails again
    expect(c.fromBottom()).toBe(0);
  });

  it('never moves a reader scrolled further up than the reserve', () => {
    const c = chat();
    c.watch();
    c.list.scrollTop -= 300;
    const n = c.notice(137); fire();
    expect(c.list.scrollTop).toBe(1900);
    c.composer.remove(n); fire();
    expect(c.list.scrollTop).toBe(1900);
  });

  it('leaves a reader a little way up alone when a notice comes, and lets the browser slide them once when it goes', () => {
    const c = chat();
    c.watch();
    c.list.scrollTop -= 60;
    const n = c.notice(137); fire();
    expect(c.list.scrollTop).toBe(2140); // not pulled down to the bottom
    c.composer.remove(n); fire();
    expect(c.list.scrollTop).toBe(2140); // the full list still has room for them
    c.notice(137); fire(); // reserve 143; the reader is 60 px up inside it
    expect(c.fromBottom()).toBe(143 + 60);
    c.list.scrollTop += 143; // reader returns to 60 px from the end
    c.composer.children = []; fire();
    expect(c.fromBottom()).toBe(0); // the accepted slide: 143 - 60 = 83 px
    expect(c.list.scrollTop).toBe(2200);
  });

  it('cleanup stops watching and gives the space back, even once the composer is out of the chat area', () => {
    const c = chat();
    const stop = c.watch();
    c.notice(30); fire();
    c.area.remove(c.composer);
    stop();
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    expect(c.area.scrolls).toHaveLength(0);
    const writes = c.area.writes;
    fire();
    expect(c.area.writes).toBe(writes);
  });

  it('leaves one live observer after Chat, Home and Chat again', () => {
    const a = chat();
    a.watch()();
    chat().watch();
    expect(FakeObserver.all.filter(o => o.targets.length)).toHaveLength(1);
  });
});
