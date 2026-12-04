import { describe, it, expect, afterEach, vi } from 'vitest';
import { noticeReserve, atBottom, syncNoticeReserve, NOTICE_RESERVE_VAR } from './noticeReserve';

afterEach(() => vi.unstubAllGlobals());

function setup(opts: { scrollTop: number; notices: number[]; margin?: number }) {
  const vars = new Map<string, string>();
  const list = { scrollHeight: 1000, clientHeight: 400, scrollTop: opts.scrollTop };
  const area = {
    style: {
      getPropertyValue: (k: string) => vars.get(k) ?? '',
      setProperty: (k: string, v: string) => {
        vars.set(k, v);
        // the list's padding grows with the reserve, so its scroll height does too
        list.scrollHeight = 1000 + parseFloat(v);
      },
      removeProperty: (k: string) => { vars.delete(k); list.scrollHeight = 1000; },
    },
    querySelector: () => list,
  };
  const els = opts.notices.map(h => ({ getBoundingClientRect: () => ({ height: h }), h }));
  const composer = { parentElement: area, querySelectorAll: () => els };
  vi.stubGlobal('getComputedStyle', () => ({ marginTop: '0px', marginBottom: `${opts.margin ?? 6}px` }));
  return { vars, list, composer: composer as unknown as HTMLElement, els };
}

describe('noticeReserve', () => {
  it('is nothing with no notice, and each notice adds its height and margins', () => {
    expect(noticeReserve([])).toBe(0);
    expect(noticeReserve([{ height: 30, marginTop: 0, marginBottom: 6 }])).toBe(36);
    expect(noticeReserve([{ height: 30, marginTop: 0, marginBottom: 6 }, { height: 70, marginTop: 2, marginBottom: 6 }])).toBe(114);
    expect(noticeReserve([{ height: -4, marginTop: -1, marginBottom: 6 }])).toBe(6);
  });
});

describe('atBottom', () => {
  it('counts a few px short as the bottom, and a reader further up as not', () => {
    expect(atBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 })).toBe(true);
    expect(atBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 580 })).toBe(true);
    expect(atBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 300 })).toBe(false);
  });
});

describe('syncNoticeReserve', () => {
  it('publishes the notice height for the list to pad, and keeps a reader at the bottom at the bottom', () => {
    const t = setup({ scrollTop: 600, notices: [30] });
    syncNoticeReserve(t.composer);
    expect(t.vars.get(NOTICE_RESERVE_VAR)).toBe('36px');
    expect(t.list.scrollTop).toBe(t.list.scrollHeight - t.list.clientHeight);
    expect(t.list.scrollTop).toBe(636);
  });
  it('leaves someone reading older messages exactly where they are', () => {
    const t = setup({ scrollTop: 100, notices: [30, 70] });
    syncNoticeReserve(t.composer);
    expect(t.vars.get(NOTICE_RESERVE_VAR)).toBe('112px');
    expect(t.list.scrollTop).toBe(100);
  });
  it('removes the variable when the notice goes, and does not touch the scroll for an unchanged reserve', () => {
    const t = setup({ scrollTop: 600, notices: [30] });
    syncNoticeReserve(t.composer);
    t.list.scrollTop = 120;
    syncNoticeReserve(t.composer);
    expect(t.list.scrollTop).toBe(120);
    t.els.length = 0;
    syncNoticeReserve(t.composer);
    expect(t.vars.has(NOTICE_RESERVE_VAR)).toBe(false);
  });
  it('sets nothing at all when there is no notice', () => {
    const t = setup({ scrollTop: 600, notices: [] });
    syncNoticeReserve(t.composer);
    expect(t.vars.size).toBe(0);
    expect(t.list.scrollTop).toBe(600);
  });
});
