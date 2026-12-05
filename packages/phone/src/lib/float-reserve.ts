// Written for Sanctum. Room kept at the bottom of the message list for what floats over it (the pop-up, a voice line), so the last messages, their
// tray and their date chip are moved up out of the way instead of being covered. Each floater says how far above the message box its top is; the list
// keeps the largest of them as bottom padding (CSS variable --float-reserve, read by the list), and if the list was at its bottom it stays there.
const reserves = new Map<string, number>();

export interface ReserveDocument {
  documentElement: { style: { setProperty(name: string, value: string): void; removeProperty(name: string): void } };
  querySelector(selector: string): { scrollTop: number; scrollHeight: number; clientHeight: number } | null;
}

export function setFloatReserve(key: string, px: number, doc: ReserveDocument | undefined = typeof document === 'undefined' ? undefined : (document as unknown as ReserveDocument)): void {
  const next = Number.isFinite(px) && px > 0 ? Math.round(px) : 0;
  if (next === 0) reserves.delete(key); else reserves.set(key, next);
  if (!doc || !doc.documentElement) return;
  const list = typeof doc.querySelector === 'function' ? doc.querySelector('main[data-message-list]') : null;
  const atBottom = !!list && list.scrollHeight - list.scrollTop - list.clientHeight < 8;
  const total = Math.max(0, ...reserves.values());
  if (total === 0) doc.documentElement.style.removeProperty('--float-reserve');
  else doc.documentElement.style.setProperty('--float-reserve', `${total}px`);
  // The padding changes the list's height; a list that was at its bottom is put back at its bottom.
  if (list && atBottom) list.scrollTop = list.scrollHeight;
}

export function clearFloatReserves(): void { reserves.clear(); }
