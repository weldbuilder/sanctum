// The composer floats over the bottom of the chat area, so the message list cannot know how tall the notice strip
// above the chat bar is. The list keeps its fixed bottom padding for the bar itself; this measures the composer's
// notices (every direct `.upload-error` child: the upload error, the update-paused notice, and any other notice that
// wears that class) and publishes their height as --notice-reserve on the chat area, which the list adds to its
// padding. With no notice the variable is unset and nothing moves.
//
// Moving content: a reader who is not at the bottom must not see anything move when a notice goes. Shrinking the
// padding only moves content once it eats into the scroll range below the reader, so while the reader is scrolled up
// the padding shrinks by no more than the room below them; the rest is held until they come back down to the bottom.

export const NOTICE_RESERVE_VAR = '--notice-reserve';
/** How far from the bottom still counts as "at the bottom" (sub-pixel and touch rounding, nothing more). */
export const BOTTOM_SLACK = 8;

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

/**
 * The padding to publish when the measured reserve changes.
 * At the bottom: exactly the measured reserve, and re-pin. Scrolled up: never less than the measured reserve, and
 * never less than what keeps the reader's scroll position valid (the published padding may drop by at most the room
 * below them, less the slack, so they stay outside it), so nothing they are looking at moves.
 */
export function nextPublished(i: { published: number; measured: number; fromBottom: number; slack?: number }): { published: number; pin: boolean } {
  if (i.fromBottom <= (i.slack ?? BOTTOM_SLACK)) return { published: i.measured, pin: true };
  // Leave the reader just outside the at-bottom slack, so a notice that comes and goes again (a replaced upload error
  // clears for a moment) never makes them look pinned.
  const room = Math.max(0, Math.floor(i.fromBottom) - ((i.slack ?? BOTTOM_SLACK) + 1));
  return { published: Math.max(i.measured, i.published - room), pin: false };
}

interface State { measured: number; published: number; lastTop: number }
const states = new WeakMap<object, State>();

function boxOf(el: HTMLElement): Box {
  const cs = getComputedStyle(el);
  return { height: el.getBoundingClientRect().height, marginTop: parseFloat(cs.marginTop) || 0, marginBottom: parseFloat(cs.marginBottom) || 0 };
}

function publish(area: HTMLElement, px: number): void {
  if (px === 0) area.style.removeProperty(NOTICE_RESERVE_VAR);
  else area.style.setProperty(NOTICE_RESERVE_VAR, `${px}px`);
}

function pinToBottom(list: HTMLElement): void { list.scrollTop = list.scrollHeight - list.clientHeight; }

/** Measure the composer's notices and publish the padding on its parent; see nextPublished for who moves. */
export function syncNoticeReserve(composer: HTMLElement, area: HTMLElement | null = composer.parentElement): void {
  if (!area) return;
  const measured = noticeReserve(Array.from(composer.querySelectorAll<HTMLElement>(':scope > .upload-error')).map(boxOf));
  const st = states.get(area) ?? { measured: 0, published: 0, lastTop: 0 };
  if (measured === st.measured) return;
  const list = area.querySelector<HTMLElement>('.message-list-container');
  // Decide before the padding changes.
  const fromBottom = list ? list.scrollHeight - list.scrollTop - list.clientHeight : 0;
  const next = nextPublished({ published: st.published, measured, fromBottom });
  st.measured = measured;
  st.published = next.published;
  states.set(area, st);
  publish(area, next.published);
  if (list && next.pin) pinToBottom(list);
}

/** A reader who scrolls down to the bottom lets go of any padding held for a notice that has gone. */
function onScroll(area: HTMLElement, ev: Event): void {
  const list = ev.target as HTMLElement | null;
  const st = states.get(area);
  if (!st || !list || !list.classList?.contains('message-list-container')) return;
  const down = list.scrollTop > st.lastTop;
  st.lastTop = list.scrollTop;
  if (!down || st.published <= st.measured || !atBottom(list)) return;
  st.published = st.measured;
  publish(area, st.published);
  pinToBottom(list);
}

/** Watch the composer (a notice appearing, going, or re-wrapping all change its height). Returns the cleanup. */
export function watchNoticeReserve(composer: HTMLElement): () => void {
  const area = composer.parentElement; // read once: the cleanup must not depend on where the composer is by then
  if (!area) return () => {};
  const sync = () => syncNoticeReserve(composer, area);
  const scroll = (ev: Event) => onScroll(area, ev);
  sync();
  // The list scrolls inside the chat area; scroll events do not bubble, so listen while they go down.
  area.addEventListener('scroll', scroll, true);
  let ro: ResizeObserver | null = null;
  let mo: MutationObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(sync);
    ro.observe(composer);
  } else if (typeof MutationObserver !== 'undefined') {
    // No ResizeObserver: at least re-measure whenever a notice comes, goes or changes its text.
    mo = new MutationObserver(sync);
    mo.observe(composer, { childList: true, subtree: true, characterData: true });
  }
  return () => {
    ro?.disconnect();
    mo?.disconnect();
    area.removeEventListener('scroll', scroll, true);
    states.delete(area);
    area.style.removeProperty(NOTICE_RESERVE_VAR);
  };
}
