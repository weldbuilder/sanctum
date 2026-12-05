// marked (and the DOM that DOMPurify builds afterwards) recurse once per nested list or blockquote, so a short message
// that stacks thousands of markers ("* " x 2000, "> " x 4000, "1. " x 2000) overflows the stack. This guard makes one
// linear pass over the text and, on a line that stacks more than MAX_CONTAINER_DEPTH markers, neutralises the first
// marker over the limit so the rest of that line draws as ordinary text. Anything else comes back as the very same
// string.
//
// The guard does not try to know which lines marked will treat as code or raw HTML (that is marked's whole block
// grammar). It neutralises every such line, and renderMarkdown then puts back what it touched inside any code or HTML
// token, so a neutralised marker can never show up in code.

export const MAX_CONTAINER_DEPTH = 24;

const isBlank = (c: number) => c === 32 || c === 9;
const isSpace = (c: number) => c === 32 || c === 9 || c === 13;
const isDigit = (c: number) => c >= 48 && c <= 57;

// A line made only of one repeated rule character ("* * *", "- - - -", "_ _ _"), three or more times, is a horizontal
// rule: marked draws it flat, so it is left alone however long it is.
function isHorizontalRule(text: string, from: number, to: number): boolean {
  let ch = 0;
  let n = 0;
  for (let i = from; i < to; i++) {
    const c = text.charCodeAt(i);
    if (isSpace(c)) continue;
    if (c !== 42 && c !== 45 && c !== 95) return false;
    if (ch === 0) ch = c;
    else if (c !== ch) return false;
    n++;
  }
  return n >= 3;
}

interface Scan {
  /** Index where a backslash must go, or -1. */
  at: number;
  /** Index of the first character after the markers (and their spaces). */
  rest: number;
  depth: number;
  /** Indentation columns before the first character (a tab counts to the next multiple of 4). */
  indent: number;
  /** The line is a horizontal rule. */
  rule: boolean;
}

function scanLine(text: string, s: number, e: number): Scan {
  let i = s;
  let indent = 0;
  while (i < e && isBlank(text.charCodeAt(i))) {
    indent = text.charCodeAt(i) === 9 ? indent + 4 - (indent % 4) : indent + 1;
    i++;
  }
  const r: Scan = { at: -1, rest: i, depth: 0, indent, rule: false };
  if (i >= e) return r;
  const first = text.charCodeAt(i);
  if ((first === 42 || first === 45) && isHorizontalRule(text, i, e)) {
    r.rule = true;
    return r;
  }
  while (i < e) {
    const c = text.charCodeAt(i);
    let next = -1; // index after this marker's own characters
    let at = i; // where a backslash goes
    if (c === 62) {
      next = i + 1;
    } else if (c === 42 || c === 45 || c === 43) {
      if (i + 1 >= e || isSpace(text.charCodeAt(i + 1))) next = i + 1;
    } else if (isDigit(c)) {
      let j = i;
      while (j < e && j - i < 10 && isDigit(text.charCodeAt(j))) j++;
      const p = text.charCodeAt(j);
      if (j < e && j - i <= 9 && (p === 46 || p === 41) && (j + 1 >= e || isSpace(text.charCodeAt(j + 1)))) {
        next = j + 1;
        at = j; // "1\." escapes; "\1." would not
      }
    }
    if (next < 0) break;
    r.depth++;
    if (r.depth > MAX_CONTAINER_DEPTH) {
      r.at = at;
      return r;
    }
    i = next;
    while (i < e && isBlank(text.charCodeAt(i))) i++;
  }
  r.rest = i;
  return r;
}

/** Indexes in the text that need a backslash in front of them (a marker over the nesting limit), or null for none. */
export function planGuard(text: string): number[] | null {
  if (!text) return null;
  const n = text.length;
  const ins: number[] = [];
  let nl = text.indexOf('\n');
  let cr = text.indexOf('\r');
  let s = 0;
  for (;;) {
    if (nl >= 0 && nl < s) nl = text.indexOf('\n', s);
    if (cr >= 0 && cr < s) cr = text.indexOf('\r', s);
    let e = n;
    if (nl >= 0 && nl < e) e = nl;
    if (cr >= 0 && cr < e) e = cr;
    const scan = scanLine(text, s, e);
    if (scan.at >= 0) ins.push(scan.at);
    if (e >= n) break;
    s = text.charCodeAt(e) === 13 && text.charCodeAt(e + 1) === 10 ? e + 2 : e + 1;
  }
  return ins.length === 0 ? null : ins;
}

/** Build the text with `before` put in front of each index in `ins`. */
function applyPlan(text: string, ins: number[], before: string): string {
  const parts: string[] = [];
  let copied = 0;
  for (const p of ins) {
    parts.push(text.slice(copied, p), before);
    copied = p;
  }
  parts.push(text.slice(copied));
  return parts.join('');
}

/** The text as markdown, with a backslash before each marker over the limit. */
export function guardMarkdownDepth(text: string): string {
  const ins = planGuard(text);
  return ins ? applyPlan(text, ins, '\\') : text;
}

export interface RenderGuard {
  /** The text to lex: a numeric character reference (below) stands in front of each marker over the limit. */
  text: string;
  /** Turn the stand-in back into nothing (inside code, raw HTML and link addresses that is the original text). */
  restore(s: string): string;
}

const REFERENCE = /&#(\d{1,7});/g;

/**
 * The same change as guardMarkdownDepth, but marked with a character reference that is not in the text, so that after
 * lexing anything inside code, raw HTML or a link address can be put back exactly as written and the rest drawn as
 * plain characters. (A reference is part of the surrounding text for marked; a lone symbol is not, and made some
 * messages ten times slower.) The number is the smallest from 8260 up that the message does not use itself, so it can
 * never run out. Null when the message needs no change.
 */
export function guardForRender(text: string): RenderGuard | null {
  const ins = planGuard(text);
  if (!ins) return null;
  const used = new Set<number>();
  for (const m of text.matchAll(REFERENCE)) used.add(Number(m[1]));
  let id = 8260;
  while (used.has(id)) id++;
  const standIn = `&#${id}`;
  // Only the exact reference the guard inserted is removed. It always keeps its ";": it stands before a marker at the
  // start of a line, never at the end of an address, so nothing of marked's can trim it.
  const re = new RegExp(`&#${id};`, 'g');
  return {
    text: applyPlan(text, ins, `${standIn};`),
    restore: (s) => (s ? s.replace(re, '') : s),
  };
}
