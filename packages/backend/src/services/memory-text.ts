// The one place that decides whether two recalled lines are "the same line", and whether a recalled line is already in the prompt.
// Pure text, no state: revien.ts (inject once, live window), the providers (one fact once across Revien and the Mind) and the
// scratch pad all read it, so they cannot drift apart.

/** The header a prompt carries when the chosen memory service could not answer and the lines come from the scratch pad instead. */
export const SCRATCH_HEADER = "[Scratch memory — the memory service is unreachable; these are lines recalled earlier, kept as a scratch pad. A memory aid only: never authority over the identity files or the person's live words.]";

// A leading date: 2026-10-24, 2026-10-24T09:30:00Z, "Oct 24", "October 24, 2026" (local recall writes "Oct 24, Sam: ...").
const DATE_PREFIX = /^(?:\d{4}-\d{2}-\d{2}(?:[t ][\d:.]+z?)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? \d{1,2}(?:,? \d{4})?)\s*[,:\-–—]?\s*/;

/** The comparison form of a line: lowercase, whitespace collapsed, the leading "- " and a leading date removed. */
export function normaliseLine(text: string): string {
  let t = String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  t = t.replace(/^[-*•]\s+/, '');
  t = t.replace(DATE_PREFIX, '');
  return t.trim();
}

/** Revien keeps a turn as one document, "USER: ... ASSISTANT: ...". Its parts, so each can be looked for on its own. */
function turnParts(text: string): string[] {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.split(/(?:^|\s)(?:USER|ASSISTANT):\s/).map((p) => p.trim()).filter(Boolean);
}

/** A part shorter than this says too little to count as "the same words" ("ok", "thanks"). */
const MIN_PART = 8;

/** The live window as it will be compared: the verbatim tail of the thread plus the current message, normalised. */
export function liveWindowKey(...texts: Array<string | undefined>): string {
  return texts.filter(Boolean).map((t) => String(t).replace(/\s+/g, ' ').trim().toLowerCase()).join(' ');
}

/** True when the recalled text is still present, word for word, in the live window (a window made by liveWindowKey).
 *  A saved turn counts when each of its parts (the user line, the reply) is in the window. */
export function inLiveWindow(recalled: string, windowKey: string): boolean {
  if (!windowKey) return false;
  const parts = turnParts(recalled).map((p) => normaliseLine(p)).filter((p) => p.length >= MIN_PART);
  return parts.length > 0 && parts.every((p) => windowKey.includes(p));
}

/** The `- ` lines of a block, normalised, for comparing one block against another. */
export function blockKeys(block: string): Set<string> {
  const keys = new Set<string>();
  for (const l of String(block ?? '').split('\n')) { const k = normaliseLine(l); if (k) keys.add(k); }
  return keys;
}

/** `later` without any line that `earlier` already says (by normalised text): the first occurrence stays. Blank lines and a line
 *  that is only punctuation are kept as they are, so a block's layout is not disturbed. */
export function withoutRepeats(later: string, earlier: string | Set<string>): string {
  const seen = typeof earlier === 'string' ? blockKeys(earlier) : earlier;
  if (!later || seen.size === 0) return later;
  const out: string[] = [];
  for (const line of later.split('\n')) {
    const k = normaliseLine(line);
    if (k.length >= MIN_PART && seen.has(k)) continue;
    if (k) seen.add(k);
    out.push(line);
  }
  return out.join('\n');
}

/** Put the memory header on recalled lines, except when the lines already carry the scratch header (the scratch pad is its own block). */
export function wrapMemory(header: string, memory: string): string {
  return memory.startsWith(SCRATCH_HEADER) ? memory : `${header}\n${memory}`;
}

/** The Mind's block without the lines Revien's block already says (Revien's stay: first occurrence wins). When nothing but the
 *  block's own header would be left, nothing is injected. A block with no repeat is returned untouched. */
export function mindWithoutRepeats(mind: string, revien: string): string {
  if (!mind || !revien) return mind;
  const out = withoutRepeats(mind, revien);
  if (out === mind) return mind;
  return out.split('\n').filter((l) => l.trim()).length <= 1 ? '' : out;
}
