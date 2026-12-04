// marked (and the DOM that DOMPurify builds afterwards) recurse once per nested list or blockquote, so a short message
// that stacks thousands of markers ("* " x 2000, "> " x 4000, "1. " x 2000) overflows the stack. This guard makes one
// linear pass over the text and, on a line that stacks more than MAX_CONTAINER_DEPTH markers, neutralises the first
// marker over the limit so the rest of that line draws as ordinary text; markdownEmphasis.ts does the same for emphasis
// delimiters that would make marked slow. Anything else comes back as the very same string.
//
// The guard does not try to know which lines marked will treat as code or raw HTML (that is marked's whole block
// grammar). It neutralises every such line, and renderMarkdown then puts back what it touched inside any code or HTML
// token, so a neutralised marker can never show up in code. That is why the code is only a hint here: it decides what
// counts towards the emphasis limit, never what is shown.
import { EmphasisBlocks } from './markdownEmphasis';

export const MAX_CONTAINER_DEPTH = 24;

const ENTITIES: Record<number, string> = { 42: '&#42;', 95: '&#95;', 126: '&#126;' };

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
  /** How many of the markers are list markers. */
  lists: number;
}

function scanLine(text: string, s: number, e: number): Scan {
  let i = s;
  let indent = 0;
  while (i < e && isBlank(text.charCodeAt(i))) {
    indent = text.charCodeAt(i) === 9 ? indent + 4 - (indent % 4) : indent + 1;
    i++;
  }
  const r: Scan = { at: -1, rest: i, depth: 0, indent, rule: false, lists: 0 };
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
    if (c !== 62) r.lists++;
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

// A fence marker at `from`: three or more backticks or tildes. A backtick fence cannot have a backtick in its info string.
function openingFence(text: string, from: number, e: number): { ch: number; len: number } | null {
  const ch = text.charCodeAt(from);
  if (ch !== 96 && ch !== 126) return null;
  let j = from;
  while (j < e && text.charCodeAt(j) === ch) j++;
  if (j - from < 3) return null;
  if (ch === 96) {
    const tick = text.indexOf('`', j);
    if (tick >= 0 && tick < e) return null;
  }
  return { ch, len: j - from };
}

function closesFence(text: string, s: number, e: number, fence: { ch: number; len: number }): boolean {
  let i = s;
  while (i < e && (isBlank(text.charCodeAt(i)) || text.charCodeAt(i) === 62)) i++;
  let j = i;
  while (j < e && text.charCodeAt(j) === fence.ch) j++;
  if (j - i < fence.len) return false;
  while (j < e && isSpace(text.charCodeAt(j))) j++;
  return j >= e;
}

export interface GuardPlan {
  /** Indexes in the text that need a backslash in front of them (a marker over the nesting limit). */
  ins: number[];
  /** Indexes of an emphasis delimiter that must be drawn as a plain character. */
  rep: number[];
}

/** What to change, or null when the message needs nothing (the usual case). One linear pass. */
export function planGuard(text: string): GuardPlan | null {
  if (!text) return null;
  const n = text.length;
  const ins: number[] = [];
  const rep: number[] = [];
  const blocks = new EmphasisBlocks(text, ins, rep);
  let inList = false;
  let fence: { ch: number; len: number } | null = null;
  let nl = text.indexOf('\n');
  let cr = text.indexOf('\r');
  let s = 0;
  for (;;) {
    if (nl >= 0 && nl < s) nl = text.indexOf('\n', s);
    if (cr >= 0 && cr < s) cr = text.indexOf('\r', s);
    let e = n;
    if (nl >= 0 && nl < e) e = nl;
    if (cr >= 0 && cr < e) e = cr;
    const next = e < n ? (text.charCodeAt(e) === 13 && text.charCodeAt(e + 1) === 10 ? e + 2 : e + 1) : n + 1;

    if (fence !== null) {
      blocks.endBlock();
      if (closesFence(text, s, e, fence)) fence = null;
      else {
        // Inside what looks like a fence: a marker over the limit is still neutralised, in case marked disagrees.
        const scan = scanLine(text, s, e);
        if (scan.at >= 0) ins.push(scan.at);
      }
    } else {
      const scan = scanLine(text, s, e);
      if (scan.rule) {
        blocks.endBlock();
      } else if (scan.at < 0 && scan.rest >= e) {
        blocks.endBlock(); // a blank line ends the paragraph
      } else {
        const f = openingFence(text, scan.rest, e);
        if (f) {
          fence = f;
          blocks.endBlock();
        } else if (scan.indent >= 4 && !inList && blocks.empty) {
          // Indented code (a hint: see the header). A marker over the limit is still neutralised.
          blocks.endBlock();
          if (scan.at >= 0) ins.push(scan.at);
        } else {
          if (scan.lists > 0 && scan.indent < 4) inList = true;
          else if (scan.indent < 2 && scan.lists === 0 && blocks.empty) inList = false;
          blocks.addLine(scan.rest, e, scan.at);
        }
      }
    }
    if (next > n) break;
    s = next;
  }
  blocks.endBlock();
  return ins.length === 0 && rep.length === 0 ? null : { ins, rep };
}

/** Build the text with `before` put in front of each `ins` index and `replace(char)` in place of each `rep` character. */
function applyPlan(text: string, plan: GuardPlan, before: string, replace: (code: number) => string): string {
  const { ins, rep } = plan;
  const parts: string[] = [];
  let copied = 0;
  let a = 0;
  let b = 0;
  while (a < ins.length || b < rep.length) {
    if (b >= rep.length || (a < ins.length && ins[a] <= rep[b])) {
      const p = ins[a++];
      if (b < rep.length && rep[b] === p) b++; // already neutralised
      parts.push(text.slice(copied, p), before);
      copied = p;
    } else {
      const p = rep[b++];
      parts.push(text.slice(copied, p), replace(text.charCodeAt(p)));
      copied = p + 1;
    }
  }
  parts.push(text.slice(copied));
  return parts.join('');
}

/** The text as markdown, with a backslash before each marker over the limit and a character reference for each delimiter given up. */
export function guardMarkdownDepth(text: string): string {
  const plan = planGuard(text);
  return plan ? applyPlan(text, plan, '\\', (code) => ENTITIES[code]) : text;
}

export interface RenderGuard {
  /** The text to lex: every change is a numeric character reference (below) that is not in the text. */
  text: string;
  /** Turn the references back into the original text (nothing for a backslash, the delimiter for a replaced one). */
  restore(s: string): string;
}

/** Four consecutive numbers; the matching `&#NNNN;` are the stand-ins, so none of them may already be in the message. */
const SENTINEL_BASES = [8260, 8270, 8280, 8290, 8300, 8310, 8320, 8330, 8340, 8350];

/**
 * The same change as guardMarkdownDepth, but marked with character references that are not in the text, so that after
 * lexing anything inside code, raw HTML or a link address can be put back exactly as written and the rest drawn as
 * plain characters. (A reference, like the `&#42;` of guardMarkdownDepth, is part of the surrounding text for marked;
 * a lone symbol is not, and made some messages ten times slower.) Null when the message needs no change.
 */
export function guardForRender(text: string): RenderGuard | null {
  const plan = planGuard(text);
  if (!plan) return null;
  const base = SENTINEL_BASES.find((b) => !text.includes(`&#${String(b).slice(0, 3)}`));
  if (base === undefined) return null; // a message that uses them all: leave it to the fallback
  const [depth, star, under, tilde] = [0, 1, 2, 3].map((k) => `&#${base + k};`);
  const delimiter: Record<number, string> = { 42: star, 95: under, 126: tilde };
  const back: Record<string, string> = { [star]: '*', [under]: '_', [tilde]: '~', [depth]: '' };
  const re = new RegExp(`&#(?:${[0, 1, 2, 3].map((k) => base + k).join('|')});`, 'g');
  return {
    text: applyPlan(text, plan, depth, (code) => delimiter[code]),
    restore: (s) => (s ? s.replace(re, (m) => back[m]) : s),
  };
}
