import { describe, it, expect, vi, afterEach } from 'vitest';
import { watchResize } from './resize-watch';

afterEach(() => vi.unstubAllGlobals());

describe('watchResize', () => {
  it('applies a size change through the flush, inside the observer callback (before the next paint)', () => {
    let callback: () => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { callback = cb; } observe() {} disconnect = disconnect; });
    const order: string[] = [];
    const measure = () => order.push('measure');
    const stop = watchResize({} as Element, measure, (fn) => { order.push('flush-start'); fn(); order.push('flush-end'); });
    callback();
    expect(order).toEqual(['flush-start', 'measure', 'flush-end']);
    stop();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
  it('does nothing where there is no ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    expect(() => watchResize({} as Element, () => {})()).not.toThrow();
  });
});
