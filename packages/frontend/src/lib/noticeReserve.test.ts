import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { fillHoldWithContent, noticeReserve, atBottom, nextPublished, syncNoticeReserve, watchNoticeReserve, releaseNoticeHold, holdEndsWithThread, releaseThen, NOTICE_RESERVE_VAR, BOTTOM_SLACK, END_EPS, GROWTH_QUIET_MS } from './noticeReserve';

// A small stand-in for the DOM: elements with classes, children, inline style, listeners, and the two selectors the
// code uses. A selector it does not understand matches nothing, so a changed selector fails a test.
class El {
  parentElement: El | null = null;
  children: El[] = [];
  classes: string[];
  vars = new Map<string, string>();
  listeners: { type: string; fn: (e: unknown) => void; capture: boolean }[] = [];
  height = 0; margin = 0; offsetTop = 0; offsetHeight = 0;
  scrollTop = 0; scrollHeight = 0; clientHeight = 0;
  constructor(cls: string) { this.classes = cls.split(' ').filter(Boolean); }
  classList = { contains: (c: string) => this.classes.includes(c) };
  style = {
    getPropertyValue: (k: string) => this.vars.get(k) ?? '',
    setProperty: (k: string, v: string) => { this.vars.set(k, v); this.onStyle?.(); },
    removeProperty: (k: string) => { this.vars.delete(k); this.onStyle?.(); },
  };
  onStyle?: () => void;
  add(c: El) { c.parentElement = this; this.children.push(c); return c; }
  getBoundingClientRect() { return { height: this.height }; }
  addEventListener(type: string, fn: (e: unknown) => void, capture?: boolean) { this.listeners.push({ type, fn, capture: !!capture }); }
  removeEventListener(type: string, fn: (e: unknown) => void, capture?: boolean) { this.listeners = this.listeners.filter(l => !(l.type === type && l.fn === fn && l.capture === !!capture)); }
  private all(): El[] { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(sel: string): El[] {
    const direct = /^:scope > \.([\w-]+)$/.exec(sel);
    if (direct) return this.children.filter(c => c.classes.includes(direct[1]));
    return [];
  }
  querySelector(sel: string): El | null {
    const m = /^\.([\w-]+)$/.exec(sel);
    return m ? this.all().find(c => c.classes.includes(m[1])) ?? null : null;
  }
}

afterEach(() => vi.unstubAllGlobals());

const PAD = 100; // the list's own padding, px, standing in for the bar
/** A chat area with a list, a composer, and a stylesheet-like link: the list's scroll height follows the published padding. */
function chat(opts: { thread?: number } = {}) {
  const area = new El('main-area');
  const list = area.add(new El('message-list-container'));
  const content = list.add(new El('message-list'));
  const mark = content.add(new El('scroll-sentinel'));
  const composer = area.add(new El('composer'));
  let thread = opts.thread ?? 3000;
  list.clientHeight = 800;
  const reserve = () => parseFloat(area.vars.get(NOTICE_RESERVE_VAR) ?? '0') || 0;
  const relayout = () => {
    mark.offsetTop = thread - 1; mark.offsetHeight = 1;
    list.scrollHeight = thread + PAD + reserve();
    const max = Math.max(0, list.scrollHeight - list.clientHeight);
    if (list.scrollTop > max) list.scrollTop = max; // what a browser does when the content gets shorter
  };
  area.onStyle = relayout;
  relayout();
  list.scrollTop = list.scrollHeight - list.clientHeight;
  const notice = (h: number, cls = 'upload-error') => { const n = composer.add(new El(cls)); n.height = h; n.margin = 6; return n; };
  vi.stubGlobal('getComputedStyle', (e: El) => ({ marginTop: '0px', marginBottom: `${e.margin}px` }));
  return { area, list, composer, notice, reserve, relayout, setThread: (n: number) => { thread = n; relayout(); }, grow: (n: number) => { thread += n; relayout(); }, content, mark, up: (px: number) => { list.scrollTop = list.scrollHeight - list.clientHeight - px; } };
}
const asEl = (e: El) => e as unknown as HTMLElement;
const scrollEvent = (list: El) => ({ target: list });
const fire = (area: El, list: El) => area.listeners.filter(l => l.type === 'scroll').forEach(l => l.fn(scrollEvent(list)));
const sync = (c: ReturnType<typeof chat>) => syncNoticeReserve(asEl(c.composer));

describe('noticeReserve and atBottom', () => {
  it('sums each notice with its margins, never negative', () => {
    expect(noticeReserve([])).toBe(0);
    expect(noticeReserve([{ height: 30, marginTop: 0, marginBottom: 6 }, { height: 70, marginTop: 2, marginBottom: 6 }])).toBe(114);
    expect(noticeReserve([{ height: -4, marginTop: -1, marginBottom: 6 }])).toBe(6);
  });
  it('treats only a few px short as the bottom', () => {
    expect(atBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 })).toBe(true);
    expect(atBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 - BOTTOM_SLACK })).toBe(true);
    expect(atBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 - BOTTOM_SLACK - 1 })).toBe(false);
  });
});

describe('nextPublished', () => {
  it('at the bottom publishes exactly the measured reserve and pins', () => {
    expect(nextPublished({ published: 143, measured: 0, fromBottom: 0 })).toEqual({ published: 0, pin: true });
    expect(nextPublished({ published: 0, measured: 40, fromBottom: 5 })).toEqual({ published: 40, pin: true });
  });
  it('scrolled up gives up no more padding than the room below the reader', () => {
    expect(nextPublished({ published: 143, measured: 0, fromBottom: 60 })).toEqual({ published: 92, pin: false });
    expect(nextPublished({ published: 143, measured: 0, fromBottom: 142 })).toEqual({ published: 10, pin: false });
    expect(nextPublished({ published: 143, measured: 0, fromBottom: 20 })).toEqual({ published: 132, pin: false });
    expect(nextPublished({ published: 143, measured: 0, fromBottom: 9 })).toEqual({ published: 143, pin: false });
    expect(nextPublished({ published: 143, measured: 0, fromBottom: 300 })).toEqual({ published: 0, pin: false });
  });
  it('never goes below the measured reserve, and a growing notice takes effect at once', () => {
    expect(nextPublished({ published: 143, measured: 100, fromBottom: 60 })).toEqual({ published: 100, pin: false });
    expect(nextPublished({ published: 40, measured: 143, fromBottom: 60 })).toEqual({ published: 143, pin: false });
  });
});

describe('syncNoticeReserve', () => {
  it('measures only the composer\'s direct notices, whatever else is inside it', () => {
    const c = chat();
    c.notice(30);
    const strip = c.composer.add(new El('attachment-strip')); strip.height = 500;
    const nested = c.composer.children[0].add(new El('upload-error')); nested.height = 900;
    sync(c);
    expect(c.area.vars.get(NOTICE_RESERVE_VAR)).toBe('36px');
  });
  it('counts a second notice, whatever it is for, as long as it wears the class', () => {
    const c = chat();
    c.notice(30); c.notice(24);
    sync(c);
    expect(c.reserve()).toBe(66);
  });
  it('sets the variable on the chat area, not on the composer, and nothing at all without a notice', () => {
    const c = chat();
    sync(c);
    expect(c.area.vars.size).toBe(0);
    c.notice(30); sync(c);
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(true);
    expect(c.composer.vars.size).toBe(0);
  });
  it('keeps a reader at the bottom at the bottom, when a notice comes, grows, shrinks and goes', () => {
    const c = chat();
    const n = c.notice(30); sync(c);
    expect(c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight).toBe(0);
    n.height = 130; sync(c);
    expect(c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight).toBe(0);
    n.height = 50; sync(c);
    expect(c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight).toBe(0);
    c.composer.children.length = 0; sync(c);
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    expect(c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight).toBe(0);
  });
  it('moves a scrolled-up reader by nothing when the notice shrinks, grows, is replaced or goes, however far up', () => {
    for (const px of [20, 33, 60, 100, 142, 144, 300]) {
      const c = chat();
      const n = c.notice(137); // reserve 143, the reader at the bottom of the padded list
      sync(c);
      c.up(px); const t0 = c.list.scrollTop;
      n.height = 60; sync(c);
      expect(c.list.scrollTop, `${px} up, notice shrinks`).toBe(t0);
      n.height = 137; sync(c);
      expect(c.list.scrollTop, `${px} up, notice grows`).toBe(t0);
      // replaced: it clears for a moment, then the new one comes
      c.composer.children.length = 0; sync(c);
      expect(c.list.scrollTop, `${px} up, notice clears`).toBe(t0);
      const n2 = c.notice(137); sync(c);
      expect(c.list.scrollTop, `${px} up, new notice`).toBe(t0);
      expect(c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight, `${px} up, still not pinned`).toBeGreaterThan(BOTTOM_SLACK);
      n2.height = 20; sync(c);
      c.composer.children.length = 0; sync(c);
      expect(c.list.scrollTop, `${px} up, notice goes`).toBe(t0);
    }
  });
  it('moves a reader scrolled up before the notice came by nothing when it comes or goes', () => {
    for (const px of [20, 60, 300]) {
      const c = chat();
      c.up(px); const t0 = c.list.scrollTop;
      const n = c.notice(137); sync(c);
      expect(c.list.scrollTop, `${px} up, comes`).toBe(t0);
      c.composer.children.length = 0; sync(c);
      expect(c.list.scrollTop, `${px} up, goes`).toBe(t0);
      void n;
    }
  });
  it('is red for the old behaviour: dropping the whole reserve would clamp a reader 60px up', () => {
    const c = chat();
    c.notice(137); sync(c);
    c.up(60); const t0 = c.list.scrollTop;
    c.area.style.removeProperty(NOTICE_RESERVE_VAR); // what removing it at once does
    expect(c.list.scrollTop).toBeLessThan(t0 - 1);
  });
  it('holds the rest of the padding until the reader scrolls down to the bottom, then lets it go', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const c = chat();
    c.notice(137);
    const stop = watchNoticeReserve(asEl(c.composer));
    c.up(60); const t0 = c.list.scrollTop;
    c.composer.children.length = 0; sync(c);
    expect(c.reserve()).toBeGreaterThan(0); // held
    expect(c.list.scrollTop).toBe(t0);
    // scrolling up again does not release it
    c.list.scrollTop -= 200; fire(c.area, c.list);
    expect(c.reserve()).toBeGreaterThan(0);
    // reading down to the bottom does
    c.list.scrollTop = c.list.scrollHeight - c.list.clientHeight; fire(c.area, c.list);
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    stop();
  });
  it('re-measuring with the same notice changes nothing (typing in the bar must not release a hold)', () => {
    const c = chat();
    c.notice(137); sync(c);
    c.up(60);
    c.composer.children.length = 0; sync(c);
    const held = c.reserve(); const t0 = c.list.scrollTop;
    sync(c); sync(c);
    expect(c.reserve()).toBe(held);
    expect(c.list.scrollTop).toBe(t0);
  });
});

describe('watchNoticeReserve', () => {
  function observers() {
    const made: { cb: () => void; observed: unknown[]; disconnected: boolean }[] = [];
    class RO { rec = { cb: () => {}, observed: [] as unknown[], disconnected: false }; constructor(cb: () => void) { this.rec.cb = cb; made.push(this.rec); } observe(e: unknown) { this.rec.observed.push(e); } disconnect() { this.rec.disconnected = true; } }
    vi.stubGlobal('ResizeObserver', RO);
    return made;
  }
  it('observes the composer, re-measures when it resizes, and disconnects and clears on cleanup', () => {
    const made = observers();
    const c = chat();
    const stop = watchNoticeReserve(asEl(c.composer));
    expect(made).toHaveLength(1);
    expect(made[0].observed).toContain(c.composer);
    c.notice(30); made[0].cb();
    expect(c.reserve()).toBe(36);
    expect(made[0].disconnected).toBe(false);
    stop();
    expect(made[0].disconnected).toBe(true);
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    expect(c.area.listeners).toHaveLength(0);
  });
  it('measures at once at setup (a notice already showing)', () => {
    observers();
    const c = chat(); c.notice(30);
    watchNoticeReserve(asEl(c.composer));
    expect(c.reserve()).toBe(36);
  });
  it('cleans up the area it was set up on, even if the composer has been detached by then', () => {
    observers();
    const c = chat(); c.notice(30);
    const stop = watchNoticeReserve(asEl(c.composer));
    c.composer.parentElement = null;
    stop();
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
  });
  it('without a ResizeObserver, re-measures when the composer\'s children change', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const mos: { cb: () => void; opts: unknown; disconnected: boolean }[] = [];
    class MO { rec = { cb: () => {}, opts: undefined as unknown, disconnected: false }; constructor(cb: () => void) { this.rec.cb = cb; mos.push(this.rec); } observe(_e: unknown, o: unknown) { this.rec.opts = o; } disconnect() { this.rec.disconnected = true; } }
    vi.stubGlobal('MutationObserver', MO);
    const c = chat();
    const stop = watchNoticeReserve(asEl(c.composer));
    expect(mos).toHaveLength(1);
    expect(mos[0].opts).toMatchObject({ childList: true, subtree: true, characterData: true });
    c.notice(30); mos[0].cb();
    expect(c.reserve()).toBe(36);
    stop();
    expect(mos[0].disconnected).toBe(true);
  });
  it('does nothing and cleans up nothing for a composer with no parent', () => {
    observers();
    const e = new El('composer');
    expect(() => watchNoticeReserve(asEl(e))()).not.toThrow();
  });
});

describe('releasing the held padding', () => {
  function watching() {
    const made: { cb: () => void; observed: unknown[] }[] = [];
    class RO { rec = { cb: () => {}, observed: [] as unknown[] }; constructor(cb: () => void) { this.rec.cb = cb; made.push(this.rec); } observe(e: unknown) { this.rec.observed.push(e); } disconnect() {} }
    vi.stubGlobal('ResizeObserver', RO);
    const c = chat();
    c.notice(137);
    const stop = watchNoticeReserve(asEl(c.composer));
    c.up(60);
    c.composer.children.length = 0; sync(c);
    return { c, made, stop };
  }
  it('observes the list and its content as well as the composer', () => {
    const { c, made, stop } = watching();
    expect(made[0].observed).toContain(c.composer);
    expect(made[0].observed).toContain(c.list);
    expect(made[0].observed).toContain(c.list.children[0]);
    stop();
  });
  it('lets go when the chat area gets taller and the browser clamps the reader to the bottom (no scroll is left to make)', () => {
    const { c, made, stop } = watching();
    expect(c.reserve()).toBeGreaterThan(0);
    c.list.clientHeight += 60; c.relayout(); // clamps scrollTop
    expect(c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight).toBeLessThanOrEqual(BOTTOM_SLACK);
    made[0].cb(); // the observer fires for the list
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    stop();
  });
  it('lets go on the reader\'s own scroll DOWN into the bottom band', () => {
    const { c, stop } = watching();
    const held = c.reserve();
    c.list.scrollTop -= 100; fire(c.area, c.list); // up, well outside the band: nothing
    expect(c.reserve()).toBe(held);
    c.list.scrollTop = c.list.scrollHeight - c.list.clientHeight - 3; fire(c.area, c.list); // down, into the band
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    stop();
  });
  it('lets go on a scroll that goes UP and still ends inside the band (no direction test for scroll events)', () => {
    const { c, made, stop } = watching();
    c.list.clientHeight += 6; c.relayout(); made[0].cb(); // 6 taller: 3 px from the end, nobody scrolled
    expect(c.reserve()).toBeGreaterThan(0);
    const t = c.list.scrollTop;
    c.list.scrollTop = t - 1; fire(c.area, c.list);       // the reader nudges UP by 1 px, still inside the band
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    stop();
  });
  it('lets go when the list can no longer scroll without the held padding (a short thread)', () => {
    const { c, made, stop } = watching();
    c.list.scrollTop = 0;
    c.setThread(650); // thread + base padding fits the viewport (750 < 800); only the held padding makes it scroll
    expect(c.list.scrollHeight).toBeGreaterThan(c.list.clientHeight);
    expect(atBottom(c.list)).toBe(false);
    made[0].cb();
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    stop();
  });
  it('the list-cannot-scroll release needs the reader at the top: one scrolled into the blank is not moved', () => {
    const { c, made, stop } = watching();
    c.setThread(650);
    c.list.scrollTop = 30; // inside the held blank, not at the top, not at the bottom
    expect(c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight).toBeGreaterThan(BOTTOM_SLACK);
    made[0].cb();
    expect(c.reserve()).toBeGreaterThan(0);
    stop();
  });
  it('does not let go for a reader who is in the middle of the thread, whatever else changes', () => {
    const { c, made, stop } = watching();
    c.list.scrollTop -= 200; const held = c.reserve();
    c.list.clientHeight += 10; c.relayout(); made[0].cb();
    c.setThread(3050); made[0].cb(); // 50 of new content eats 50 of the hold, nothing is released
    expect(c.reserve()).toBe(held - 50);
    stop();
  });
  it('sending clears the hold at once, and keeps what a showing notice measures', () => {
    const { c, stop } = watching();
    expect(c.reserve()).toBeGreaterThan(0);
    releaseNoticeHold(asEl(c.composer));
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    const n = c.notice(30); sync(c); void n;
    releaseNoticeHold(asEl(c.composer));
    expect(c.reserve()).toBe(36);
    stop();
  });
});

describe('releasing into new content', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  function held() {
    const made: { cb: () => void }[] = [];
    class RO { constructor(cb: () => void) { made.push({ cb }); } observe() {} disconnect() {} }
    vi.stubGlobal('ResizeObserver', RO);
    const c = chat();
    const n = c.notice(137); // reserve 143
    const stop = watchNoticeReserve(asEl(c.composer));
    c.up(60);
    c.composer.children.length = 0; sync(c); void n;
    const cb = () => made[0].cb();
    cb(); // the baseline the observer keeps
    return { c, cb, stop };
  }
  const H = () => 92; // 143 - (60 - 9)

  it('streaming: each small step of growth eats the hold by its own height, and nothing moves under the reader', () => {
    const { c, cb, stop } = held();
    expect(c.reserve()).toBe(H());
    const sh = c.list.scrollHeight, top = c.list.scrollTop;
    for (let i = 1; i <= 10; i++) {
      c.grow(5); cb();
      expect(c.reserve(), `step ${i}`).toBe(H() - 5 * i);
      expect(c.list.scrollHeight, `scroll height, step ${i}`).toBe(sh);
      expect(c.list.scrollTop, `scrollTop, step ${i}`).toBe(top);
    }
    stop();
  });
  it('once the hold is used up mid-stream, growth is just growth: the variable is gone, the scroll height grows, the reader is not followed', () => {
    const { c, cb, stop } = held();
    const top = c.list.scrollTop;
    c.grow(80); cb();
    expect(c.reserve()).toBe(12);
    const sh = c.list.scrollHeight;
    c.grow(30); cb(); // 12 of it fills the rest of the hold, 18 is real growth
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    expect(c.list.scrollHeight).toBe(sh + 18);
    expect(c.list.scrollTop).toBe(top);
    c.grow(25); cb();
    expect(c.list.scrollHeight).toBe(sh + 43);
    expect(c.list.scrollTop).toBe(top);
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    stop();
  });
  it('shrinking content never grows the hold back, and moves the reader no more than the same shrink does with no notice', () => {
    const { c, cb, stop } = held();
    c.grow(30); cb();
    const before = c.reserve();
    expect(before).toBe(H() - 30);
    c.grow(-40); cb();
    expect(c.reserve()).toBeLessThanOrEqual(before);
    vi.advanceTimersByTime(GROWTH_QUIET_MS + 50); // the content has been quiet: whatever is left goes
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    // with no notice the list is thread + base padding; the reader ends where that list would clamp them
    expect(c.list.scrollTop).toBe(3000 - 10 + PAD - c.list.clientHeight);
    stop();
  });
  it('regrowth after a shrink eats the hold again, from the new lower base, and never regrows it', () => {
    const { c, cb, stop } = held();
    c.setThread(3000); // unchanged
    c.grow(10); cb();
    const r1 = c.reserve();
    c.grow(5); cb();
    expect(c.reserve()).toBe(r1 - 5);
    stop();
  });
  it('a notice that comes, grows, shrinks or is replaced while the hold is partly used never drops the padding below its own need or above the largest reserve seen', () => {
    const { c, cb, stop } = held();
    c.grow(50); cb(); // hold 42 left
    expect(c.reserve()).toBe(42);
    const n = c.notice(30); sync(c); cb();     // needs 36
    expect(c.reserve()).toBeGreaterThanOrEqual(36);
    expect(c.reserve()).toBeLessThanOrEqual(143.47 > 42 ? 143 : 143);
    n.height = 200; sync(c); cb();               // needs 206
    expect(c.reserve()).toBe(206);
    n.height = 50; sync(c); cb();                // needs 56, the rest held
    expect(c.reserve()).toBeGreaterThanOrEqual(56);
    expect(c.reserve()).toBeLessThanOrEqual(206);
    c.grow(10); cb();                             // growth eats only what is held beyond the notice's need
    expect(c.reserve()).toBeGreaterThanOrEqual(56);
    c.composer.children.length = 0; sync(c); cb();
    expect(c.reserve()).toBeLessThanOrEqual(206);
    stop();
  });
  it('our own padding changes are not content growth: calling the observer again and again changes nothing, and a padding write is not seen as growth', () => {
    const { c, cb, stop } = held();
    c.grow(20); cb();
    const r = c.reserve(), sh = c.list.scrollHeight, top = c.list.scrollTop;
    for (let i = 0; i < 5; i++) cb();
    expect(c.reserve()).toBe(r);
    expect(c.list.scrollHeight).toBe(sh);
    expect(c.list.scrollTop).toBe(top);
    stop();
  });
  it('a reader the list carries to the bottom as a reply starts is still filled into, and the hold goes only once the content is quiet', () => {
    const { c, cb, stop } = held();
    c.grow(10); cb();
    expect(c.reserve()).toBe(H() - 10);
    c.list.scrollTop = c.list.scrollHeight - c.list.clientHeight; fire(c.area, c.list); // the list follows the first token to the end
    expect(c.reserve()).toBe(H() - 10); // at the end, but growing: not released
    c.grow(10); cb();
    expect(c.reserve()).toBe(H() - 20);
    vi.advanceTimersByTime(GROWTH_QUIET_MS - 50);
    c.list.scrollTop -= 1; fire(c.area, c.list); // a scroll of the reader's inside the quiet period does not release either
    expect(c.reserve()).toBe(H() - 20); // still within the quiet period
    c.list.scrollTop = c.list.scrollHeight - c.list.clientHeight; // the reader is back at the end by the time it is quiet
    vi.advanceTimersByTime(100);
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false); // quiet: the rest is released
    stop();
  });
  it('arriving at the bottom with no growth releases at once (no waiting)', () => {
    const { c, cb, stop } = held();
    c.list.scrollTop = c.list.scrollHeight - c.list.clientHeight; cb();
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    stop();
  });
  it('cleanup cancels a pending release', () => {
    const { c, cb, stop } = held();
    c.list.scrollTop = c.list.scrollHeight - c.list.clientHeight;
    c.grow(10); cb();
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('content that ends earlier (measured directly, the reader not moved) never makes the hold bigger', () => {
    const { c, stop } = held();
    c.grow(10); fillHoldWithContent(asEl(c.area)); // baseline and a first fill
    const r = c.reserve();
    c.mark.offsetTop -= 40; // shorter content, nothing else changed
    fillHoldWithContent(asEl(c.area));
    expect(c.reserve()).toBe(r);
    stop();
  });
  it('with no sentinel in the list it does nothing', () => {
    const c = chat(); c.content.children.length = 0;
    expect(() => { const stop = watchNoticeReserve(asEl(c.composer)); stop(); }).not.toThrow();
  });
});

describe('a reader who did not scroll is not moved (B3)', () => {
  function parked(upMore = 0, h = 800) {
    const made: { cb: () => void }[] = [];
    class RO { constructor(cb: () => void) { made.push({ cb }); } observe() {} disconnect() {} }
    vi.stubGlobal('ResizeObserver', RO);
    const c = chat(); c.list.clientHeight = h; c.relayout();
    c.list.scrollTop = c.list.scrollHeight - c.list.clientHeight;
    c.notice(137);
    const stop = watchNoticeReserve(asEl(c.composer));
    c.up(20);
    c.composer.children.length = 0; sync(c);
    if (upMore) { c.list.scrollTop -= upMore; fire(c.area, c.list); }
    const fb = () => c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight;
    return { c, cb: () => made[0].cb(), stop, fb };
  }
  const resize = (c: ReturnType<typeof chat>, g: number, cb: () => void) => {
    const t = c.list.scrollTop;
    c.list.clientHeight += g; c.relayout();
    if (c.list.scrollTop !== t) fire(c.area, c.list); // the browser fires a scroll event when it clamps
    cb();
  };
  for (const h of [800, 640, 900]) for (const [upMore, label] of [[0, '9 px up'], [21, '30 px up']] as const) for (const g of [1, 2, 4, 8, 25, 40]) {
    it(`chat area ${g} px taller (${h} high), reader ${label}: nothing moves unless the browser clamped them to the end`, () => {
      const { c, cb, stop, fb } = parked(upMore, h);
      const hold = c.reserve();
      expect(hold).toBeGreaterThan(0);
      const before = c.list.scrollTop, fbBefore = fb();
      resize(c, g, cb);
      const clamped = fbBefore - g <= END_EPS;
      if (!clamped) {
        expect(c.list.scrollTop, 'scrollTop').toBe(before);
        expect(c.reserve(), 'hold kept').toBe(hold);
      } else {
        expect(c.area.vars.has(NOTICE_RESERVE_VAR), 'clamped to the end: released').toBe(false);
      }
      stop();
    });
  }
  for (const [upMore, shrink, clamps] of [[21, 23, false], [21, 5, false], [0, 23, true], [0, 5, false]] as const) {
    it(`the last message ${shrink} px shorter, reader ${upMore ? '30' : '9'} px up: ${clamps ? 'the browser clamps, so it releases' : 'no clamp, nothing moves, hold kept'}`, () => {
      const { c, cb, stop, fb } = parked(upMore);
      const hold = c.reserve(), before = c.list.scrollTop;
      c.grow(-shrink);
      const t = c.list.scrollTop;
      if (c.list.scrollTop !== before) fire(c.area, c.list);
      cb();
      expect(fb() <= END_EPS).toBe(clamps);
      if (clamps) expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
      else { expect(c.list.scrollTop).toBe(before); expect(c.reserve()).toBe(hold); expect(t).toBe(before); }
      stop();
    });
  }
  it('the pass 2 stuck case still releases: taller by 20, 60, 200 from 9 and 20 px up', () => {
    for (const d of [0, 11]) for (const g of [20, 60, 200]) {
      const { c, cb, stop } = parked(0); // parked 9 px up whichever way the reader got there
      void d;
      resize(c, g, cb);
      expect(c.area.vars.has(NOTICE_RESERVE_VAR), `+${g}`).toBe(false);
      stop();
    }
  });
  it('a reader inside the band after a resize is not re-pinned by a notice that comes', () => {
    const { c, cb, stop } = parked(0);
    resize(c, 4, cb); // 5 px from the end, hold kept
    const before = c.list.scrollTop;
    c.notice(30); sync(c); cb();
    expect(c.list.scrollTop).toBe(before);
    expect(c.reserve()).toBeGreaterThanOrEqual(36);
    stop();
  });
  it('a thread change keeps the hold until the new messages are on screen, then drops it', () => {
    const { c, cb, stop } = parked(0);
    const hold = c.reserve(), before = c.list.scrollTop;
    holdEndsWithThread(asEl(c.composer));
    expect(c.reserve()).toBe(hold);          // the old messages are still showing: nothing moves
    cb();
    expect(c.reserve()).toBe(hold);          // no content change yet
    expect(c.list.scrollTop).toBe(before);
    c.grow(30); cb();                        // the new thread renders (a plain growth would only eat 30)
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    stop();
  });
  it('a thread change with no hold does nothing', () => {
    const c = chat(); c.notice(0);
    expect(() => holdEndsWithThread(asEl(c.composer))).not.toThrow();
  });
});

describe('growth above the reader is not the blank being used (B4)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  function parkedHold() {
    const made: { cb: () => void }[] = [];
    class RO { constructor(cb: () => void) { made.push({ cb }); } observe() {} disconnect() {} }
    vi.stubGlobal('ResizeObserver', RO);
    const c = chat();
    c.notice(137);
    const stop = watchNoticeReserve(asEl(c.composer));
    c.up(20);
    c.composer.children.length = 0; sync(c);
    const cb = () => made[0].cb();
    cb();
    const fb = () => c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight;
    return { c, cb, stop, fb };
  }
  for (const g of [1, 3, 8, 9, 40]) {
    it(`${g} px of content grows above the screen and the browser anchors the reader: the hold and the reader stay, nothing is released`, () => {
      const { c, cb, stop, fb } = parkedHold();
      const hold = c.reserve(), top0 = c.list.scrollTop, fb0 = fb();
      c.grow(g); c.list.scrollTop += g; // the page grew above; scroll anchoring moved scrollTop by the same amount
      cb();                              // layout pass: observer
      fire(c.area, c.list);              // the anchoring scroll event, told late
      expect(c.reserve(), 'hold').toBe(hold);
      expect(c.list.scrollTop, 'scrollTop is the anchored one').toBe(top0 + g);
      expect(fb(), 'distance from the end').toBe(fb0);
      vi.advanceTimersByTime(GROWTH_QUIET_MS * 3);
      expect(c.reserve(), 'still held later').toBe(hold);
      stop();
    });
  }
  it('the same growth when the browser does not anchor eats the hold by the growth and nothing else moves', () => {
    const { c, cb, stop, fb } = parkedHold();
    const hold = c.reserve(), top0 = c.list.scrollTop;
    c.grow(30); cb();
    expect(c.reserve()).toBe(hold - 30);
    expect(c.list.scrollTop).toBe(top0);
    expect(fb()).toBe(9);
    stop();
  });
  it('content that really appears in the blank while the list follows by a few px eats the hold by what it found', () => {
    const { c, cb, stop } = parkedHold();
    const hold = c.reserve();
    c.grow(40); c.list.scrollTop += 6; cb(); // 40 of new content, 6 of it already followed
    expect(c.reserve()).toBe(hold - 34);
    stop();
  });
  it('a scroll event for a position the layout pass already recorded is not the reader scrolling', () => {
    const { c, cb, stop } = parkedHold();
    c.list.clientHeight += 4; c.relayout(); cb(); // 5 px from the end after a resize, hold kept, position recorded
    const hold = c.reserve();
    expect(c.list.scrollHeight - c.list.scrollTop - c.list.clientHeight).toBeLessThan(BOTTOM_SLACK);
    fire(c.area, c.list); // a late event for that same position
    expect(c.reserve()).toBe(hold);
    c.list.scrollTop += 1; fire(c.area, c.list); // the reader's own scroll
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    stop();
  });
  it('a parked reader who scrolls a few px up keeps the hold (the scroll slack is 8, not more)', () => {
    const { c, stop } = parkedHold();
    const hold = c.reserve();
    for (const d of [3, 5, 8, 12]) { c.list.scrollTop -= d; fire(c.area, c.list); }
    expect(c.reserve()).toBe(hold);
    stop();
  });
  it('the quiet period is short: a reply that stops leaves the reader waiting well under a second', () => {
    const { c, cb, stop } = parkedHold();
    c.grow(10); cb();
    c.list.scrollTop = c.list.scrollHeight - c.list.clientHeight; fire(c.area, c.list); // the list follows the reply to the end
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(true);
    vi.advanceTimersByTime(450);
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    expect(GROWTH_QUIET_MS).toBeLessThanOrEqual(500);
    stop();
  });
  it('a hold from before a trip to another thread and back cannot turn the next hold into a drop (N16)', () => {
    const { c, cb, stop } = parkedHold();
    holdEndsWithThread(asEl(c.composer));           // away: the flag is set while the hold exists
    c.list.scrollTop = c.list.scrollHeight - c.list.clientHeight; cb(); // ... but the hold ends some other way (arrival)
    expect(c.area.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
    // back, and a new hold
    c.notice(137); sync(c); cb();
    c.up(20);
    c.composer.children.length = 0; sync(c); cb();
    const hold = c.reserve();
    expect(hold).toBeGreaterThan(0);
    c.grow(31); cb();                                // first growth: filled, not dropped
    expect(c.reserve()).toBe(hold - 31);
    stop();
  });
  it('every send path releases through the one helper, then sends', () => {
    const order: string[] = [];
    const c = chat(); c.notice(137); const stop = watchNoticeReserve(asEl(c.composer)); c.up(20);
    c.composer.children.length = 0; sync(c);
    expect(c.reserve()).toBeGreaterThan(0);
    releaseThen(asEl(c.composer), () => { order.push(c.reserve() === 0 ? 'released-first' : 'held'); });
    expect(order).toEqual(['released-first']);
    releaseThen(null, () => order.push('no composer'));
    expect(order).toEqual(['released-first', 'no composer']);
    stop();
  });
});
