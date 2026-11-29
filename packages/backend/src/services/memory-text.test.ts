import { describe, it, expect } from 'vitest';
import { normaliseLine, inLiveWindow, liveWindowKey, wrapMemory, SCRATCH_HEADER } from './memory-text.js';

describe('normaliseLine', () => {
  it('lowercases, collapses whitespace and drops the list dash', () => {
    expect(normaliseLine('-   The  Lighthouse\n trip')).toBe('the lighthouse trip');
  });
  it('drops a leading date, in the forms recall writes', () => {
    expect(normaliseLine('- Oct 24, Sam: the lighthouse')).toBe('sam: the lighthouse');
    expect(normaliseLine('2026-10-24T09:30:00Z: the lighthouse')).toBe('the lighthouse');
    expect(normaliseLine('October 24, 2026 - the lighthouse')).toBe('the lighthouse');
  });
  it('leaves a date in the middle alone', () => {
    expect(normaliseLine('we went on Oct 24 to the lighthouse')).toBe('we went on oct 24 to the lighthouse');
  });
});

describe('inLiveWindow', () => {
  const win = liveWindowKey('Sam: we should paint the lighthouse door blue\n\nEcho: blue, like the sea at dusk?', 'could we also repaint the gate');
  it('is true for a line that is still in the window word for word, whatever its spacing and case', () => {
    expect(inLiveWindow('- Could we  ALSO repaint the gate', win)).toBe(true);
  });
  it('is true for a saved turn when both its parts are in the window', () => {
    expect(inLiveWindow('USER: we should paint the lighthouse door blue\nASSISTANT: blue, like the sea at dusk?', win)).toBe(true);
  });
  it('is false when only one part of a saved turn is in the window', () => {
    expect(inLiveWindow('USER: we should paint the lighthouse door blue\nASSISTANT: green would be calmer, I think', win)).toBe(false);
  });
  it('is false for an older line that is not there, and for an empty window', () => {
    expect(inLiveWindow('USER: the ferry leaves at nine\nASSISTANT: noted, nine sharp', win)).toBe(false);
    expect(inLiveWindow('anything long enough here', '')).toBe(false);
  });
  it('a line too short to say anything is not evidence', () => {
    expect(inLiveWindow('USER: ok\nASSISTANT: yes', win + ' ok yes')).toBe(false);
  });
});

describe('word boundaries', () => {
  it('a mid-word fragment in the window is not the same line', () => {
    const win = liveWindowKey('Sam: the lighthouses are being repainted this spring');
    expect(inLiveWindow('the lighthouse', win)).toBe(false);
    expect(inLiveWindow('the lighthouses are being repainted', win)).toBe(true);
    expect(inLiveWindow('the lighthouses are', win)).toBe(true);
  });

});

describe('wrapMemory', () => {
  it('puts the memory header on recalled lines and leaves a scratch block with its own header', () => {
    expect(wrapMemory('[H]', '- a')).toBe('[H]\n- a');
    expect(wrapMemory('[H]', `${SCRATCH_HEADER}\n- a`)).toBe(`${SCRATCH_HEADER}\n- a`);
  });
});
