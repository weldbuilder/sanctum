import { describe, it, expect } from 'vitest';
import { normaliseLine, inLiveWindow, liveWindowKey, wrapMemory, withoutRepeats, mindWithoutRepeats, SCRATCH_HEADER } from './memory-text.js';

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

describe('one fact once', () => {
  const revien = '- Oct 24, Sam: the lighthouse door is blue\n- the ferry leaves at nine';
  it('drops a repeated line whatever its date prefix, dash, case or spacing, and keeps the first occurrence', () => {
    const mind = '[Associative memory]\n- 2026-10-03T08:00:00Z: SAM:  the lighthouse door is blue\n- Sam: the lighthouse door is blue\n- a new thing entirely here';
    expect(withoutRepeats(mind, revien)).toBe('[Associative memory]\n- a new thing entirely here');
  });
  it('a line repeated within the later block itself is kept once', () => {
    expect(withoutRepeats('- the same long line\n- The same long line', '')).toBe('- the same long line\n- The same long line');
    expect(withoutRepeats('- the same long line\n- The same long line', '- other line here')).toBe('- the same long line');
  });
  it('mindWithoutRepeats returns nothing when only the header would be left, and a block with no repeat untouched', () => {
    expect(mindWithoutRepeats('[Associative memory]\n- the ferry leaves at nine', revien)).toBe('');
    const clean = '[Associative memory]\n- something else altogether';
    expect(mindWithoutRepeats(clean, revien)).toBe(clean);
    expect(mindWithoutRepeats(clean, '')).toBe(clean);
  });
});

describe('word boundaries and orphan labels', () => {
  it('a mid-word fragment in the window is not the same line', () => {
    const win = liveWindowKey('Sam: the lighthouses are being repainted this spring');
    expect(inLiveWindow('the lighthouse', win)).toBe(false);
    expect(inLiveWindow('the lighthouses are being repainted', win)).toBe(true);
    expect(inLiveWindow('the lighthouses are', win)).toBe(true);
  });
  it('a section label whose only line was a repeat goes with it', () => {
    const revien = '- the ferry leaves at nine';
    const mind = '[Associative memory]\n- something else altogether\n\n**Less obvious, related:**\n- the ferry leaves at nine\n**Neighbours in the graph:**\n- a neighbour line here';
    expect(mindWithoutRepeats(mind, revien)).toBe('[Associative memory]\n- something else altogether\n\n**Neighbours in the graph:**\n- a neighbour line here');
  });
});

describe('wrapMemory', () => {
  it('puts the memory header on recalled lines and leaves a scratch block with its own header', () => {
    expect(wrapMemory('[H]', '- a')).toBe('[H]\n- a');
    expect(wrapMemory('[H]', `${SCRATCH_HEADER}\n- a`)).toBe(`${SCRATCH_HEADER}\n- a`);
  });
});
