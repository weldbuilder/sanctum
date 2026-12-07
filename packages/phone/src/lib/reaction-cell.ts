// A reaction chip holds one emoji in a square. A reaction that is text, such as a server emote written as :wave:, is wider than the square and gets a pill that fits it.
const SHORTCODE = /^:[^:\s]+:$/;

/** 'text' for a reaction that is a :shortcode: (it needs room); 'glyph' for an emoji or anything short. */
export function reactionCellKind(reaction: string): 'glyph' | 'text' {
  return SHORTCODE.test(reaction) ? 'text' : 'glyph';
}

export const GLYPH_CELL = 'inline-flex h-4 w-4 items-center justify-center shrink-0';
// A name too long for the row ends in an ellipsis (its full name is the title): a block (not a flex box, where the ellipsis does not apply) with max-w-full keeps it inside the row, and the row is capped to the screen.
export const TEXT_CELL = 'inline-block h-4 min-w-0 max-w-full px-0.5 text-center align-middle text-[10px] leading-4 whitespace-nowrap overflow-hidden text-ellipsis';

/** The height of a one-line reaction row (an emoji square, its padding and its border). */
export const ONE_ROW_HEIGHT = 22;

/** How much room a reaction row of this height needs under the bubble beyond what a one-line row already has: nothing for one line, so an ordinary message is not moved by a pixel,
 *  and the extra lines' height for a wrapped row, so it never covers the date line or the next message. */
export function extraRoomFor(rowHeight: number): number {
  return Math.max(0, Math.round(rowHeight) - ONE_ROW_HEIGHT);
}
