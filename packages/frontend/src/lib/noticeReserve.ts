// The composer floats over the bottom of the chat area, so the message list cannot know how tall the notice strip
// above the chat bar is. The list keeps its fixed bottom padding for the bar itself; this measures the notices
// (`.upload-error`: upload error, update-paused, recording ended) and publishes their height as --notice-reserve on
// the chat area, which the list adds to its padding. With no notice the variable is 0 and nothing moves.

export const NOTICE_RESERVE_VAR = '--notice-reserve';
/** How far from the bottom still counts as "at the bottom" when a notice appears or goes. */
export const BOTTOM_SLACK = 32;

export interface Box { height: number; marginTop: number; marginBottom: number }
export interface ScrollBox { scrollHeight: number; scrollTop: number; clientHeight: number }

/** Space the notices take above the bar: each one's border box plus its margins, in px (never negative). */
export function noticeReserve(boxes: readonly Box[]): number {
  let sum = 0;
  for (const b of boxes) sum += Math.max(0, b.height) + Math.max(0, b.marginTop) + Math.max(0, b.marginBottom);
  return Math.round(sum * 100) / 100;
}

export function atBottom(s: ScrollBox, slack = BOTTOM_SLACK): boolean {
  return s.scrollHeight - s.scrollTop - s.clientHeight <= slack;
}

function boxOf(el: HTMLElement): Box {
  const cs = getComputedStyle(el);
  return { height: el.getBoundingClientRect().height, marginTop: parseFloat(cs.marginTop) || 0, marginBottom: parseFloat(cs.marginBottom) || 0 };
}

/** Measure the composer's notices, publish the reserve on its parent, and keep a reader at the bottom at the bottom. */
export function syncNoticeReserve(composer: HTMLElement): void {
  const area = composer.parentElement;
  if (!area) return;
  const reserve = noticeReserve(Array.from(composer.querySelectorAll<HTMLElement>(':scope > .upload-error')).map(boxOf));
  const was = parseFloat(area.style.getPropertyValue(NOTICE_RESERVE_VAR)) || 0;
  if (reserve === was) return;
  const list = area.querySelector<HTMLElement>('.message-list-container');
  // Decide before the padding changes: someone reading older messages must not be moved.
  const stay = list ? atBottom(list) : false;
  if (reserve === 0) area.style.removeProperty(NOTICE_RESERVE_VAR);
  else area.style.setProperty(NOTICE_RESERVE_VAR, `${reserve}px`);
  if (list && stay) list.scrollTop = list.scrollHeight - list.clientHeight;
}

/** Watch the composer (a notice appearing, going, or re-wrapping all change its height). Returns the cleanup. */
export function watchNoticeReserve(composer: HTMLElement): () => void {
  syncNoticeReserve(composer);
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => syncNoticeReserve(composer));
  ro?.observe(composer);
  return () => {
    ro?.disconnect();
    composer.parentElement?.style.removeProperty(NOTICE_RESERVE_VAR);
  };
}
