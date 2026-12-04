import { describe, it, expect } from 'vitest';
import { placeToast, TOAST_GAP, TOAST_MIN_HEIGHT } from './toast-place';

const base = { viewportHeight: 844, floorTop: 700, headerBottom: 96, toastHeight: 40 };

describe('where the pop-up sits', () => {
  it('a gap above the highest thing over the message box', () => {
    expect(placeToast(base)).toEqual({ top: 700 - TOAST_GAP - 40, maxHeight: 40, scrolls: false, overlapsBox: false });
  });
  it('"Stop generating", a voice line or the reply bar raise the floor, and the pop-up rises with it', () => {
    const plain = placeToast(base).top;
    const withStop = placeToast({ ...base, floorTop: 700 - 52 }).top;
    const withReply = placeToast({ ...base, floorTop: 700 - 52 - 60 }).top;
    expect(withStop).toBe(plain - 52);
    expect(withReply).toBe(plain - 52 - 60);
  });
  it('never climbs over the header: a tall pop-up stays under it and scrolls', () => {
    const p = placeToast({ ...base, toastHeight: 900 });
    expect(p.top).toBe(96 + TOAST_GAP);
    expect(p.scrolls).toBe(true);
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(700 - TOAST_GAP);
  });
  it('a very short screen: under the header, a short scrolling window, over the box', () => {
    const p = placeToast({ viewportHeight: 320, floorTop: 160, headerBottom: 120, toastHeight: 70 });
    expect(p.overlapsBox).toBe(true);
    expect(p.top).toBe(120 + TOAST_GAP);
    expect(p.maxHeight).toBeGreaterThanOrEqual(TOAST_MIN_HEIGHT);
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(320);
    expect(p.scrolls).toBe(p.maxHeight < 70);
  });
  it('a scrolled screen cannot push it off the top', () => {
    const p = placeToast({ ...base, headerBottom: -300, floorTop: 40, toastHeight: 30 });
    expect(p.top).toBeGreaterThanOrEqual(TOAST_GAP);
  });
  it('with nothing measured it still lands on the screen', () => {
    const p = placeToast({ viewportHeight: 600, floorTop: null, headerBottom: null, toastHeight: 40 });
    expect(p.top).toBeGreaterThanOrEqual(TOAST_GAP);
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(600);
  });
  it('holds for 20,000 random screens (fixed seed): never over the header, never off the top or bottom, never over what floats when there is room', () => {
    let a = 12345;
    const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    for (let i = 0; i < 20_000; i++) {
      const viewportHeight = 160 + Math.floor(r() * 900);
      const headerBottom = r() < 0.1 ? null : Math.floor(r() * (viewportHeight * 0.6)) - (r() < 0.1 ? 200 : 0);
      const floorTop = r() < 0.1 ? null : Math.floor(viewportHeight * (0.3 + r() * 0.7));
      const toastHeight = 20 + Math.floor(r() * 400);
      const p = placeToast({ viewportHeight, floorTop, headerBottom, toastHeight });
      const ctx = JSON.stringify({ viewportHeight, headerBottom, floorTop, toastHeight, p });
      expect(p.top, ctx).toBeGreaterThanOrEqual(TOAST_GAP);
      if (headerBottom !== null) expect(p.top, ctx).toBeGreaterThanOrEqual(headerBottom + TOAST_GAP);
      expect(p.maxHeight, ctx).toBeLessThanOrEqual(toastHeight);
      if (!p.overlapsBox && floorTop !== null) expect(p.top + p.maxHeight, ctx).toBeLessThanOrEqual(floorTop - TOAST_GAP);
      if (p.scrolls) expect(p.maxHeight, ctx).toBeLessThan(toastHeight);
    }
  });
});
