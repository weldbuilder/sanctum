import { describe, it, expect } from 'vitest';
import { reactionCellKind, GLYPH_CELL, TEXT_CELL } from './reaction-cell';

describe('reactionCellKind', () => {
  it('a :shortcode: is text and an emoji is a glyph', () => {
    expect(reactionCellKind(':wave:')).toBe('text');
    expect(reactionCellKind(':party_parrot:')).toBe('text');
    for (const e of ['👍', '❤️', '🏳️‍🌈', 'a', '::', ': :', ':a b:']) expect(reactionCellKind(e), e).toBe('glyph');
  });
  it('the text cell has no fixed width, so it fits its text; the glyph cell is the square', () => {
    expect(GLYPH_CELL).toContain('w-4');
    expect(TEXT_CELL).not.toMatch(/\bw-\d/);
    expect(TEXT_CELL).toContain('whitespace-nowrap');
  });
});
