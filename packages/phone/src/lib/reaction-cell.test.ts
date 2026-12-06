import { describe, it, expect } from 'vitest';
import { reactionCellKind, extraRoomFor, ONE_ROW_HEIGHT } from './reaction-cell';

describe('reactionCellKind', () => {
  it('a :shortcode: is text and an emoji is a glyph', () => {
    expect(reactionCellKind(':wave:')).toBe('text');
    expect(reactionCellKind(':party_parrot:')).toBe('text');
    for (const e of ['👍', '❤️', '🏳️‍🌈', 'a', '::', ': :', ':a b:']) expect(reactionCellKind(e), e).toBe('glyph');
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
