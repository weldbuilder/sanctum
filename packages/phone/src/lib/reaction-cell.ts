// A reaction chip holds one emoji in a square. A reaction that is text, such as a server emote written as :wave:, is wider than the square and gets a pill that fits it.
const SHORTCODE = /^:[^:\s]+:$/;

/** 'text' for a reaction that is a :shortcode: (it needs room); 'glyph' for an emoji or anything short. */
export function reactionCellKind(reaction: string): 'glyph' | 'text' {
  return SHORTCODE.test(reaction) ? 'text' : 'glyph';
}

export const GLYPH_CELL = 'inline-flex h-4 w-4 items-center justify-center shrink-0';
export const TEXT_CELL = 'inline-flex h-4 items-center justify-center shrink-0 px-0.5 text-[10px] leading-none whitespace-nowrap';

/** The height of a one-line reaction row (an emoji square, its padding and its border). */
export const ONE_ROW_HEIGHT = 22;

/** How much room a reaction row of this height needs under the bubble beyond what a one-line row already has: nothing for one line, so an ordinary message is not moved by a pixel,
 *  and the extra lines' height for a wrapped row, so it never covers the date line or the next message. */
export function extraRoomFor(rowHeight: number): number {
  return Math.max(0, Math.round(rowHeight) - ONE_ROW_HEIGHT);
}
