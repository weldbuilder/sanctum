import { describe, it, expect } from 'vitest';
import { reactionCellKind, GLYPH_CELL, TEXT_CELL, extraRoomFor, ONE_ROW_HEIGHT } from './reaction-cell';

describe('reactionCellKind', () => {
  it('a :shortcode: is text and an emoji is a glyph', () => {
    expect(reactionCellKind(':wave:')).toBe('text');
    expect(reactionCellKind(':party_parrot:')).toBe('text');
    for (const e of ['👍', '❤️', '🏳️‍🌈', 'a', '::', ': :', ':a b:']) expect(reactionCellKind(e), e).toBe('glyph');
  });
  it('the text cell has no fixed width, so it fits its text; the glyph cell is the square', () => {
    expect(GLYPH_CELL).toContain('w-4');
    expect(TEXT_CELL).not.toMatch(/(^|\s)w-\d/);
    expect(TEXT_CELL).toContain('whitespace-nowrap');
    // A very long name may shrink inside the row (inline-block, overflow-hidden and text-ellipsis are held by message-tray.test.tsx).
    for (const cls of ['max-w-full', 'min-w-0']) expect(TEXT_CELL.split(' ')).toContain(cls);
    expect(TEXT_CELL.split(' ')).not.toContain('shrink-0');
  });
});

describe('extraRoomFor', () => {
  it('a one-line row reserves nothing (the message looks exactly as it did); each added line reserves its own height', () => {
    expect(ONE_ROW_HEIGHT).toBe(22);
    expect(extraRoomFor(22)).toBe(0);
    expect(extraRoomFor(0)).toBe(0);
    expect(extraRoomFor(21)).toBe(0);
    expect(extraRoomFor(40)).toBe(18);
    expect(extraRoomFor(58)).toBe(36);
  });
});
