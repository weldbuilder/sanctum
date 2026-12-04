// marked (and the DOM that DOMPurify builds afterwards) recurse once per nested list or blockquote, so a short message
// that stacks thousands of markers ("* " x 2000, "> " x 4000, "1. " x 2000) overflows the stack. This guard makes one
// linear pass over the text and, on a line that stacks more than MAX_CONTAINER_DEPTH markers, puts a backslash in front
// of the first marker over the limit so the rest of that line draws as ordinary text. Anything else comes back as the
// very same string.
//
// A backslash must never land in something marked draws as code or raw HTML, where it would show. So lines are left
// alone when they sit inside a code fence (opened at any indentation, also after a list or quote marker), inside an
// HTML block, or are indented four columns or more (indented code, or a list item's own content). Recognising those
// exactly is not possible in one cheap pass; where the guard is unsure it leaves the line alone, and renderMarkdown's
// fallback catches the rare message that then still overflows.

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

const BLOCK_TAGS = new Set(
  ('address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt ' +
    'fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link ' +
    'main menu menuitem nav noframes ol optgroup option p param search section summary table tbody td tfoot th thead ' +
    'title tr track ul').split(' '),
);
const RAW_TAGS = new Set(['script', 'pre', 'style', 'textarea']);
const RAW_CLOSERS = ['</script>', '</pre>', '</style>', '</textarea>'];

// Does an HTML block start at `from`? Returns what ends it: 'blank' (the next blank line), or the lower-case text
// that ends it when it appears on a line. Null when no block starts.
function htmlBlockStart(text: string, from: number, e: number): 'blank' | string[] | null {
  if (text.charCodeAt(from) !== 60) return null;
  const head = text.slice(from, Math.min(e, from + 12));
  if (head.startsWith('<!--')) return ['-->'];
  if (head.startsWith('<?')) return ['?>'];
  if (head.startsWith('<![CDATA[')) return [']]>'];
  if (/^<![A-Za-z]/.test(head)) return ['>'];
  const m = /^<(\/?)([A-Za-z][A-Za-z0-9]*)(?=[ \t>]|\/>|$)/.exec(text.slice(from, Math.min(e, from + 40)));
  if (!m) return null;
  const name = m[2].toLowerCase();
  if (!m[1] && RAW_TAGS.has(name)) return RAW_CLOSERS;
  if (BLOCK_TAGS.has(name)) return 'blank';
  return null;
}

export function guardMarkdownDepth(text: string): string {
  if (!text) return text;
  const n = text.length;
  const ins: number[] = [];
  const rep: number[] = [];
  const blocks = new EmphasisBlocks(text, ins, rep);
  let inList = false;
  let fence: { ch: number; len: number } | null = null;
  let html: 'blank' | string[] | null = null;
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

    if (html !== null) {
      blocks.endBlock();
      if (html === 'blank') {
        let k = s;
        while (k < e && isSpace(text.charCodeAt(k))) k++;
        if (k >= e) html = null;
      } else {
        const low = text.slice(s, e).toLowerCase();
        if (html.some((c) => low.includes(c))) html = null;
      }
    } else if (fence !== null) {
      blocks.endBlock();
      if (closesFence(text, s, e, fence)) fence = null;
    } else {
      const scan = scanLine(text, s, e);
      if (scan.rule) {
        blocks.endBlock();
      } else if (scan.at < 0 && scan.rest >= e) {
        blocks.endBlock(); // a blank line ends the paragraph
      } else {
        let skipped = false;
        let depthAt = -1;
        // Four columns of indent is code (or a list item's own content): never put a backslash in it.
        if (scan.at >= 0 && scan.indent < 4) depthAt = scan.at;
        if (scan.at < 0) {
          const f = openingFence(text, scan.rest, e);
          if (f) {
            fence = f;
            skipped = true;
          } else if (scan.depth === 0 && scan.indent < 4) {
            const h = htmlBlockStart(text, scan.rest, e);
            if (h) {
              skipped = true;
              if (h === 'blank') html = 'blank';
              else {
                const low = text.slice(scan.rest, e).toLowerCase();
                if (!h.some((c) => low.includes(c))) html = h;
              }
            }
          }
        }
        if (!skipped && scan.indent >= 4 && !inList && blocks.empty) skipped = true; // indented code
        if (!skipped) {
          if (scan.lists > 0 && scan.indent < 4) inList = true;
          else if (scan.indent < 2 && scan.lists === 0 && blocks.empty) inList = false;
          blocks.addLine(scan.rest, e, depthAt);
        } else {
          blocks.endBlock();
        }
      }
    }
    if (next > n) break;
    s = next;
  }
  blocks.endBlock();
  if (ins.length === 0 && rep.length === 0) return text;
  const parts: string[] = [];
  let copied = 0;
  let a = 0;
  let b = 0;
  while (a < ins.length || b < rep.length) {
    if (b >= rep.length || (a < ins.length && ins[a] <= rep[b])) {
      const p = ins[a++];
      if (b < rep.length && rep[b] === p) b++; // a backslash already guards this character
      parts.push(text.slice(copied, p), '\\');
      copied = p;
    } else {
      const p = rep[b++];
      parts.push(text.slice(copied, p), ENTITIES[text.charCodeAt(p)]);
      copied = p + 1;
    }
  }
  parts.push(text.slice(copied));
  return parts.join('');
}
