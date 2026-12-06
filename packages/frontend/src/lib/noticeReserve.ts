// The composer floats over the list, so the list pads its bottom by --notice-reserve: the height of the composer's
// notices (its direct `.upload-error` children), published here on the chat area. With no notice nothing is written.

export const NOTICE_RESERVE_VAR = '--notice-reserve';
const BOTTOM_SLACK = 32; // px from the end that still counts as at the bottom: sub-pixel and touch rounding

function measure(composer: HTMLElement): number {
  let sum = 0;
  for (const el of composer.querySelectorAll<HTMLElement>(':scope > .upload-error')) {
    const cs = getComputedStyle(el);
    sum += el.getBoundingClientRect().height + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
  }
  return Math.max(0, Math.round(sum * 100) / 100); // rounded so sub-pixel re-layout jitter is not a change
}

function sync(composer: HTMLElement, area: HTMLElement, atEnd: boolean): void {
  const reserve = measure(composer);
  if (reserve === (parseFloat(area.style.getPropertyValue(NOTICE_RESERVE_VAR)) || 0)) return;
  const list = area.querySelector<HTMLElement>('.message-list-container');
  const pin = list !== null && atEnd;
  // shortcut: a reader scrolled up by less than the reserve slides down once when the notice goes (the browser clamps
  // the shorter list; at most the two-line reserve, about 62 px on a phone), hold the space only if readers complain.
  if (reserve > 0) area.style.setProperty(NOTICE_RESERVE_VAR, `${reserve}px`);
  else area.style.removeProperty(NOTICE_RESERVE_VAR);
  if (list && pin) list.scrollTop = list.scrollHeight - list.clientHeight;
}

/** Keep the chat area's reserve in step with the composer's notices. Returns the cleanup. */
export function watchNoticeReserve(composer: HTMLElement): () => void {
  const area = composer.parentElement; // held now: by cleanup React may already have detached the composer
  if (!area) return () => {};
  // Where the reader was before this frame, from their scrolls and ours: a banner can shrink the list in the same frame a
  // notice comes, with no scroll event, so judging it after the change would leave them up.
  let atEnd = true;
  const onScroll = (e?: Event) => {
    const list = area.querySelector<HTMLElement>('.message-list-container');
    // Only the list's own scrolls: the composer's text box scrolls too, as a refused draft is put back.
    if (list && (!e || e.target === list)) atEnd = list.scrollHeight - list.scrollTop - list.clientHeight <= BOTTOM_SLACK;
  };
  onScroll();
  area.addEventListener('scroll', onScroll, true); // scroll does not bubble: capture catches the list's
  const update = () => sync(composer, area, atEnd);
  let stop = () => {};
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(update); // a notice coming, going, replaced or re-wrapping resizes the composer
    ro.observe(composer);
    stop = () => ro.disconnect();
  } else if (typeof MutationObserver !== 'undefined') {
    // shortcut: without ResizeObserver a notice re-wrapping on its own is missed, fine while every browser has it.
    const mo = new MutationObserver(update);
    mo.observe(composer, { childList: true, subtree: true, characterData: true });
    stop = () => mo.disconnect();
  }
  update();
  return () => {
    stop();
    area.removeEventListener('scroll', onScroll, true);
    if (area.style.getPropertyValue(NOTICE_RESERVE_VAR)) area.style.removeProperty(NOTICE_RESERVE_VAR);
  };
}
