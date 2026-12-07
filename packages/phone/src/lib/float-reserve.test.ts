import { describe, it, expect, beforeEach } from 'vitest';
import { setFloatReserve, clearFloatReserves } from './float-reserve';

function fakeDoc(list: { scrollTop: number; scrollHeight: number; clientHeight: number } | null) {
  const vars: Record<string, string> = {};
  return { vars, doc: { documentElement: { style: { setProperty: (n: string, v: string) => { vars[n] = v; }, removeProperty: (n: string) => { delete vars[n]; } } }, querySelector: (sel: string) => (sel === 'main[data-message-list]' ? list : null) } };
}
beforeEach(() => clearFloatReserves());

describe('the room kept for what floats over the message list', () => {
  it('keeps the largest of the floaters, and gives it back when the last one goes', () => {
    const { vars, doc } = fakeDoc(null);
    setFloatReserve('toast', 80, doc);
    setFloatReserve('voice', 120, doc);
    expect(vars['--float-reserve']).toBe('120px');
    setFloatReserve('voice', 0, doc);
    expect(vars['--float-reserve']).toBe('80px');
    setFloatReserve('toast', 0, doc);
    expect(vars['--float-reserve']).toBeUndefined();
  });
  it('a list that was at its bottom stays at its bottom; one the person scrolled up is left alone', () => {
    const atBottom = { scrollTop: 600, scrollHeight: 1000, clientHeight: 400 };
    setFloatReserve('toast', 80, fakeDoc(atBottom).doc);
    expect(atBottom.scrollTop).toBe(1000);
    const scrolledUp = { scrollTop: 100, scrollHeight: 1000, clientHeight: 400 };
    setFloatReserve('toast', 90, fakeDoc(scrolledUp).doc);
    expect(scrolledUp.scrollTop).toBe(100);
  });
  it('nonsense is no reserve', () => {
    const { vars, doc } = fakeDoc(null);
    for (const bad of [NaN, -5, Infinity * 0, 0]) { setFloatReserve('x', bad, doc); expect(vars['--float-reserve']).toBeUndefined(); }
  });
});
