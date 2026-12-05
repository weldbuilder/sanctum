// The composer floats over the bottom of the chat area, so the message list cannot know how tall the notice strip
// above the chat bar is. The list keeps its fixed bottom padding for the bar itself; this measures the composer's
// notices (every direct `.upload-error` child: the upload error, the update-paused notice, and any other notice that
// wears that class) and publishes their height as --notice-reserve on the chat area, which the list adds to its
// padding. With no notice the variable is unset and nothing moves.
//
// Moving content: a reader who is not at the bottom must not see anything move when a notice goes. Shrinking the
// padding only moves content once it eats into the scroll range below the reader, so while the reader is scrolled up
// the padding shrinks by no more than the room below them; the rest (up to the whole reserve, for a long notice) is
// held until they are at the bottom, however they get there, or the thread changes.

export const NOTICE_RESERVE_VAR = '--notice-reserve';
/** How far from the bottom still counts as "at the bottom" (sub-pixel and touch rounding, nothing more). */
export const BOTTOM_SLACK = 8;
/** Without a scroll of the reader's own, "at the end of the list" means the browser put them there: about 0 px. */
export const END_EPS = 0.5;
/** A reader who is at the bottom because the list followed growing content keeps the hold while the content is still growing (ms). */
export const GROWTH_QUIET_MS = 400;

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
export function nextPublished(i: { published: number; measured: number; fromBottom: number; slack?: number; pinSlack?: number }): { published: number; pin: boolean } {
  if (i.fromBottom <= (i.pinSlack ?? i.slack ?? BOTTOM_SLACK)) return { published: i.measured, pin: true };
  // Leave the reader just outside the at-bottom slack, so a notice that comes and goes again (a replaced upload error
  // clears for a moment) never makes them look pinned.
  const room = Math.max(0, Math.floor(i.fromBottom) - ((i.slack ?? BOTTOM_SLACK) + 1));
  return { published: Math.max(i.measured, i.published - room), pin: false };
}

const tops = new WeakMap<object, number>();

interface State { measured: number; published: number; lastGrow?: number; switching?: boolean; timer?: ReturnType<typeof setTimeout> }
const states = new WeakMap<object, State>();

function boxOf(el: HTMLElement): Box {
  const cs = getComputedStyle(el);
  return { height: el.getBoundingClientRect().height, marginTop: parseFloat(cs.marginTop) || 0, marginBottom: parseFloat(cs.marginBottom) || 0 };
}

function publish(area: HTMLElement, px: number): void {
  if (px === 0) area.style.removeProperty(NOTICE_RESERVE_VAR);
  else area.style.setProperty(NOTICE_RESERVE_VAR, `${px}px`);
}

/** The hold is over: nothing is owed to it any more, whatever ended it. */
function endHold(area: HTMLElement, st: State): void {
  st.published = st.measured;
  st.switching = false;
  if (st.timer !== undefined) { clearTimeout(st.timer); st.timer = undefined; }
  publish(area, st.published);
}

function pinToBottom(list: HTMLElement): void { list.scrollTop = list.scrollHeight - list.clientHeight; }

/** Measure the composer's notices and publish the padding on its parent; see nextPublished for who moves. */
export function syncNoticeReserve(composer: HTMLElement, area: HTMLElement | null = composer.parentElement): void {
  if (!area) return;
  const measured = noticeReserve(Array.from(composer.querySelectorAll<HTMLElement>(':scope > .upload-error')).map(boxOf));
  const st = states.get(area) ?? { measured: 0, published: 0 };
  if (measured === st.measured) return;
  const list = area.querySelector<HTMLElement>('.message-list-container');
  // Decide before the padding changes.
  const fromBottom = list ? list.scrollHeight - list.scrollTop - list.clientHeight : 0;
  // A reader who is holding padding counts as pinned only at the very end: within a few px after a resize or a content
  // shrink they are still reading where they were, and must not be moved.
  const holding = st.published > st.measured;
  const next = nextPublished({ published: st.published, measured, fromBottom, pinSlack: holding ? END_EPS : BOTTOM_SLACK });
  if (!(st.published > st.measured) && next.published > measured) st.switching = false; // a new hold is nobody's old one
  st.measured = measured;
  st.published = next.published;
  if (st.published <= st.measured) st.switching = false;
  states.set(area, st);
  publish(area, next.published);
  if (list && next.pin) pinToBottom(list);
}

/**
 * Let go of padding held for a notice that has gone, once that moves nothing the reader is looking at.
 *  - By a scroll event (the reader scrolled, or the list followed a reply): at the bottom means within the slack,
 *    whichever way the scroll went.
 *  - Without a scroll (the chat area got taller, content changed): only when the browser has put the reader at the
 *    very end, about 0 px. A reader merely within a few px after a resize or a shrink has not moved and must not be
 *    moved; the next scroll of their own releases it.
 *  - Or the list is at the top and cannot scroll without the held padding.
 * A held reader is parked 9 px up, so neither rule can fire for a reader who has not scrolled or been clamped.
 */
export function releaseHoldIfDue(area: HTMLElement, by: 'scroll' | 'layout' = 'layout'): void {
  const st = states.get(area);
  if (!st || st.published <= st.measured) return;
  const list = area.querySelector<HTMLElement>('.message-list-container');
  if (!list) return;
  const held = st.published - st.measured;
  const cannotScroll = list.scrollTop <= 1 && list.scrollHeight - held <= list.clientHeight + 1;
  const fromBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
  const bottom = fromBottom <= (by === 'scroll' ? BOTTOM_SLACK : END_EPS);
  if (!bottom && !cannotScroll) return;
  // The list follows a reply as it streams in, which lands a held reader at the bottom on the first token. While the
  // content is still growing into the hold, let it: releasing now would slide the whole thread down. Look again once it
  // has been quiet.
  if (bottom && !cannotScroll && st.lastGrow !== undefined && Date.now() - st.lastGrow < GROWTH_QUIET_MS) {
    if (st.timer === undefined) st.timer = setTimeout(() => { st.timer = undefined; releaseHoldIfDue(area); }, GROWTH_QUIET_MS);
    return;
  }
  endHold(area, st);
  pinToBottom(list);
}

/**
 * Where the thread's content ends, in the list's own coordinates (the end-of-thread marker's bottom edge). Padding
 * sits below the marker, so a padding change of ours never moves it: only real content growth or shrinkage does.
 */
function contentExtent(area: HTMLElement): number | null {
  const mark = area.querySelector<HTMLElement>('.scroll-sentinel');
  return mark ? mark.offsetTop + mark.offsetHeight : null;
}
const extents = new WeakMap<object, number>();

/**
 * Release into new content. While a hold exists and the reader is not at the bottom, content that grows (a message
 * arrives, a reply streams, a message gets longer) takes the room the held padding was keeping: the held padding
 * shrinks by the height the content grew, never below zero held, so the scroll height and the reader's position are
 * unchanged and the new text appears in the blank. Content that shrinks changes nothing here (the hold never grows
 * back) and, once the hold is used up, growth behaves exactly as it does with no notice. A reader at the bottom with
 * a hold is filled into too (the list's own follow put them there); the release waits for the content to go quiet.
 */
export function fillHoldWithContent(area: HTMLElement): void {
  const list = area.querySelector<HTMLElement>('.message-list-container');
  // Where the reader was when we last looked, and how far the browser has moved them since (scroll anchoring keeps
  // the screen still when content above it grows by moving scrollTop down by the same amount; the list's own follow
  // does the same for a few px). That movement is not room the new content found in the blank.
  const topNow = list ? list.scrollTop : 0;
  const topBefore = tops.get(area);
  tops.set(area, topNow);
  const now = contentExtent(area);
  if (now === null) return;
  const before = extents.get(area);
  extents.set(area, now);
  const st = states.get(area);
  if (before === undefined || !st || st.published <= st.measured) return;
  const grew = now - before;
  if (st.switching && grew !== 0) {
    // The new thread's messages are on screen now: the hold belonged to the old thread's reader.
    endHold(area, st);
    return;
  }
  if (grew <= 0) return;
  const carried = topBefore === undefined ? 0 : Math.max(0, topNow - topBefore);
  const inBlank = grew - carried;
  if (inBlank <= 0) return; // growth above the reader, kept still by the browser: the blank was not used
  st.lastGrow = Date.now();
  st.published = Math.max(st.measured, st.published - inBlank);
  if (st.published <= st.measured) st.switching = false;
  publish(area, st.published);
}

/** Sending takes the reader to the bottom as it always did: any padding held for a notice goes first. */
export function releaseNoticeHold(composer: HTMLElement): void {
  const area = composer.parentElement;
  const st = area && states.get(area);
  if (!area || !st || st.published <= st.measured) return;
  endHold(area, st);
}

/** Every way of sending goes through this: the held padding goes first, then the send. */
export function releaseThen(composer: HTMLElement | null, send: () => void): void {
  if (composer) releaseNoticeHold(composer);
  send();
}

/**
 * The thread changed: the hold means nothing to the new thread's reader, but the old messages are still on screen
 * until the new ones render, so dropping it now would slide them. It goes when the list's content changes.
 */
export function holdEndsWithThread(composer: HTMLElement): void {
  const area = composer.parentElement;
  const st = area && states.get(area);
  if (st && st.published > st.measured) st.switching = true;
}

/** Watch the composer (a notice appearing, going, or re-wrapping all change its height). Returns the cleanup. */
export function watchNoticeReserve(composer: HTMLElement): () => void {
  const area = composer.parentElement; // read once: the cleanup must not depend on where the composer is by then
  if (!area) return () => {};
  const sync = () => { syncNoticeReserve(composer, area); fillHoldWithContent(area); releaseHoldIfDue(area); };
  const scroll = (ev: Event) => {
    const list = ev.target as HTMLElement | null;
    if (!list?.classList?.contains('message-list-container')) return;
    // A scroll event for a position the layout pass already recorded was the browser's own adjustment (scroll
    // anchoring, a clamp), told late. Only a position we have not seen is the reader (or the list following a reply).
    const seen = tops.get(area);
    tops.set(area, list.scrollTop);
    if (seen === list.scrollTop) return;
    releaseHoldIfDue(area, 'scroll');
  };
  const e0 = contentExtent(area);
  if (e0 !== null) extents.set(area, e0);
  const l0 = area.querySelector<HTMLElement>('.message-list-container');
  if (l0) tops.set(area, l0.scrollTop);
  sync();
  // The list scrolls inside the chat area; scroll events do not bubble, so listen in the capture phase.
  area.addEventListener('scroll', scroll, true);
  let ro: ResizeObserver | null = null;
  let mo: MutationObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(sync);
    ro.observe(composer);
    // The list and its content: the chat area getting taller or shorter clamps the reader, and content may grow.
    const list = area.querySelector<HTMLElement>('.message-list-container');
    if (list) { ro.observe(list); const content = list.querySelector<HTMLElement>('.message-list'); if (content) ro.observe(content); }
  } else if (typeof MutationObserver !== 'undefined') {
    // No ResizeObserver: at least re-measure whenever a notice comes, goes or changes its text.
    mo = new MutationObserver(sync);
    mo.observe(composer, { childList: true, subtree: true, characterData: true });
  }
  return () => {
    ro?.disconnect();
    mo?.disconnect();
    area.removeEventListener('scroll', scroll, true);
    const pending = states.get(area)?.timer;
    if (pending !== undefined) clearTimeout(pending);
    states.delete(area);
    extents.delete(area);
    tops.delete(area);
    area.style.removeProperty(NOTICE_RESERVE_VAR);
  };
}
