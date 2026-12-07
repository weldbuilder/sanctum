// Written for Sanctum. Where the pop-up (toast) sits in Messages, from what is measured on screen. All numbers are CSS pixels in viewport coordinates.
//
//  - It sits above everything that floats above the message box (voice lines, "Stop generating", "Jump to latest") and above the box and the bars
//    stacked on it ("Replying to", a waiting attachment, the failed-send row): `floorTop` is the highest of those tops.
//  - It never climbs over the header that belongs to Messages: `headerBottom` is a hard ceiling.
//  - On a very short screen there is no room between the two: it then stays under the header, scrolls inside a short window, and overlaps the box
//    (before it would cover the Back button). Nothing taps through to it, so "Stop generating" stays tappable.
//  - A scrolled page cannot push it off the top: the ceiling is never above the top of the screen.

export interface ToastPlaceInput {
  viewportHeight: number;
  /** The highest top among the message box and everything floating above it; null when none could be measured. */
  floorTop: number | null;
  /** The bottom edge of the header that belongs to Messages; null when it could not be measured. */
  headerBottom: number | null;
  /** The toast's own height, unrestricted. */
  toastHeight: number;
}
export interface ToastPlace { top: number; maxHeight: number; scrolls: boolean; overlapsBox: boolean }

export const TOAST_GAP = 8;
/** The smallest window worth showing: one line of text and its padding. */
export const TOAST_MIN_HEIGHT = 44;

export function placeToast(i: ToastPlaceInput): ToastPlace {
  const vh = Math.max(0, i.viewportHeight);
  const ceiling = Math.max(TOAST_GAP, i.headerBottom === null ? 0 : i.headerBottom + TOAST_GAP);
  const floor = i.floorTop === null ? vh - 96 : i.floorTop;
  const room = floor - TOAST_GAP - ceiling; // between the header and what floats above the box
  const height = Math.max(0, i.toastHeight);
  if (room >= Math.min(height, TOAST_MIN_HEIGHT) && room >= height) {
    // It fits above everything: bottom edge a gap over the floor.
    return { top: floor - TOAST_GAP - height, maxHeight: height, scrolls: false, overlapsBox: false };
  }
  if (room >= TOAST_MIN_HEIGHT) {
    // Too tall for the room, but a window fits: pinned under the header, scrolling.
    return { top: ceiling, maxHeight: room, scrolls: true, overlapsBox: false };
  }
  // A very short screen: under the header, a short scrolling window, over the box.
  const windowHeight = Math.max(0, Math.min(height, Math.max(TOAST_MIN_HEIGHT, vh - ceiling - TOAST_GAP - 48)));
  return { top: ceiling, maxHeight: Math.min(windowHeight, Math.max(0, vh - ceiling - TOAST_GAP)), scrolls: height > windowHeight, overlapsBox: true };
}
