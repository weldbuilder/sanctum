// marked looks for the partner of every emphasis delimiter (`*`, `_`, `~`) by walking the rest of the paragraph, and each
// step of that walk is costly, so a paragraph full of delimiters that have no partner, or a very long run of them, or
// emphasis nested thousands deep, takes seconds (`"**a ".repeat(4000)` is 16 KB and blocks the page for 2.5 s) or
// overflows the stack. Delimiters that do have a partner nearby cost next to nothing: a 600 term glossary of
// `**Term**: meaning` lines is 1,200 delimiter runs and parses in milliseconds.
//
// So the limit is on what costs time, not on how many delimiters there are. For each paragraph (the lines between
// blank lines, code and HTML blocks), a cheap count decides whether it can possibly be slow; ordinary text is never
// touched. Only a paragraph with more than MAX_EMPHASIS_RUNS_PER_PARAGRAPH delimiter runs (a run is a maximal stretch
// of one delimiter character; `***a***` is two) is looked at closely: its delimiters are paired the way CommonMark does,
// and the runs that found no partner (past the first MAX_EMPHASIS_RUNS_PER_PARAGRAPH of them), the characters of a run
// beyond the first MAX_EMPHASIS_RUN_LENGTH, and openers that would be waiting for a partner beyond that same count are turned into
// numeric character references (`*` becomes `&#42;`), which marked passes through as plain text. A delimiter without a
// partner is drawn as literal text anyway, so this changes nothing the reader sees, apart from the rare case where this
// pairing disagrees with marked's. (A backslash would also work, but marked turns each one into a token of its own and
// 40,000 of them take seconds; a character reference is part of the surrounding text.) Runs inside code spans, links'
// addresses, autolinks, HTML tags and bare web addresses are never touched.
//
// Why per blank-line block and not per list item or table cell: marked parses those separately, so they are cheaper
// than the block as a whole. Counting them together can only make the limit tighter than marked needs, and since pairs
// are free and only partnerless delimiters are escaped, a 2,000 item list with bold in every item loses nothing.

export const MAX_EMPHASIS_RUNS_PER_PARAGRAPH = 1000;
/** Characters of one delimiter run that are kept in a heavy paragraph; `***` is the most CommonMark can use. */
export const MAX_EMPHASIS_RUN_LENGTH = 3;
const MAX_EMPHASIS_CHARS_PER_PARAGRAPH = 4000;
/** Runs that keep their meaning in one heavy paragraph even when every one of them has a partner. */
const MAX_KEPT_RUNS = 8000;
/** Work (partnerless runs x runs) one paragraph, and the whole message, may cost before more is escaped. */
const WORK_PER_PARAGRAPH = 1_000_000;
const WORK_PER_MESSAGE = 2_000_000;
const MIN_PARTNERLESS_KEPT = 8;

const isWsCode = (c: number) =>
  c <= 32 || c === 0xa0 || (c >= 0x2000 && c <= 0x200a) || c === 0x1680 || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000;
const isAsciiPunct = (c: number) => (c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126);
const PUNCT_RE = /[\p{P}\p{S}]/u;
const isPunct = (c: string, code: number) => (code < 128 ? isAsciiPunct(code) : PUNCT_RE.test(c));
const isAlpha = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);

/** Gathers the lines of one paragraph at a time and turns the backslash positions it decides on into `ins`. */
export class EmphasisBlocks {
  private starts: number[] = [];
  private ends: number[] = [];
  private depthAt: number[] = [];
  private runs = 0;
  private chars = 0;
  private workLeft = WORK_PER_MESSAGE;

  /**
   * `ins` receives, in ascending order, every index in `text` that needs a backslash in front of it (the nesting guard);
   * `rep` every index of a delimiter character that must become a character reference.
   */
  constructor(private readonly text: string, private readonly ins: number[], private readonly rep: number[]) {}

  get empty(): boolean {
    return this.starts.length === 0;
  }

  /** A line of the paragraph: content from `start` to `end`; `depthAt` is a backslash position already chosen on it, or -1. */
  addLine(start: number, end: number, depthAt: number): void {
    this.starts.push(start);
    this.ends.push(end);
    if (depthAt >= 0) this.depthAt.push(depthAt);
    const text = this.text;
    let i = start;
    while (i < end) {
      const c = text.charCodeAt(i);
      if (c === 92) {
        i += 2;
      } else if (c === 42 || c === 95 || c === 126) {
        let j = i + 1;
        while (j < end && text.charCodeAt(j) === c) j++;
        const prevWs = i === start || isWsCode(text.charCodeAt(i - 1));
        const nextWs = j >= end || isWsCode(text.charCodeAt(j));
        if (!(prevWs && nextWs)) {
          this.runs++;
          this.chars += j - i;
        } else if (j - i > MAX_EMPHASIS_RUN_LENGTH) {
          this.chars += j - i; // a long run costs time even where it can never pair
        }
        i = j;
      } else i++;
    }
  }

  endBlock(): void {
    if (this.starts.length === 0) return;
    const R = this.runs;
    let emphasis: number[] = [];
    if (R > MAX_EMPHASIS_RUNS_PER_PARAGRAPH || this.chars > MAX_EMPHASIS_CHARS_PER_PARAGRAPH || R * R > this.workLeft) {
      emphasis = this.analyse();
    } else {
      this.workLeft -= R * R;
    }
    for (const d of this.depthAt) this.ins.push(d);
    for (const p of emphasis) this.rep.push(p);
    this.starts = [];
    this.ends = [];
    this.depthAt = [];
    this.runs = 0;
    this.chars = 0;
  }

  // Close look at one heavy paragraph. Returns the indexes in `text` that need a backslash, ascending.
  private analyse(): number[] {
    const text = this.text;
    const n = this.starts.length;
    const lineAt = new Array<number>(n); // where each line begins inside `c`
    const pieces: string[] = new Array(n);
    let off = 0;
    for (let k = 0; k < n; k++) {
      lineAt[k] = off;
      const piece = text.slice(this.starts[k], this.ends[k]);
      pieces[k] = piece;
      off += piece.length + 1;
    }
    const c = pieces.join('\n');
    const N = c.length;

    // Backtick runs by length, for matching code spans.
    let ticks: Map<number, number[]> | null = null;
    if (c.includes('`')) {
      ticks = new Map();
      for (let i = 0; i < N; ) {
        const code = c.charCodeAt(i);
        if (code === 92) i += 2;
        else if (code === 96) {
          let j = i + 1;
          while (j < N && c.charCodeAt(j) === 96) j++;
          const list = ticks.get(j - i);
          if (list) list.push(i);
          else ticks.set(j - i, [i]);
          i = j;
        } else i++;
      }
    }
    const tickAfter = (len: number, from: number): number => {
      const list = ticks?.get(len);
      if (!list) return -1;
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid] < from) lo = mid + 1;
        else hi = mid;
      }
      return lo < list.length ? list[lo] : -1;
    };

    const rpos: number[] = [];
    const rlen: number[] = [];
    const rch: number[] = [];
    const ropen: boolean[] = [];
    const rclose: boolean[] = [];
    const rplain: boolean[] = []; // long run with white space on both sides: never emphasis
    let nextGt = -2;
    for (let i = 0; i < N; ) {
      const code = c.charCodeAt(i);
      if (code === 92) {
        i += i + 1 < N && isAsciiPunct(c.charCodeAt(i + 1)) ? 2 : 1;
      } else if (code === 96) {
        let j = i + 1;
        while (j < N && c.charCodeAt(j) === 96) j++;
        const q = tickAfter(j - i, j);
        i = q >= 0 ? q + (j - i) : j;
      } else if (code === 60) {
        const nx = c.charCodeAt(i + 1);
        if (isAlpha(nx) || nx === 47 || nx === 33 || nx === 63) {
          if (nextGt !== -1 && nextGt < i + 1) nextGt = c.indexOf('>', i + 1);
          if (nextGt >= 0 && nextGt - i <= 256) {
            i = nextGt + 1;
            continue;
          }
        }
        i++;
      } else if ((code === 104 || code === 72 || code === 119 || code === 87) && (i === 0 || !isAlpha(c.charCodeAt(i - 1)))) {
        const head = c.substr(i, 8).toLowerCase();
        if (head.startsWith('http://') || head.startsWith('https://') || head.startsWith('www.')) {
          let j = i + 4;
          while (j < N) {
            const d = c.charCodeAt(j);
            if (isWsCode(d) || d === 60) break;
            j++;
          }
          i = j;
        } else i++;
      } else if (code === 93 && c.charCodeAt(i + 1) === 40) {
        let j = i + 2;
        const limit = Math.min(N, i + 512);
        while (j < limit && c.charCodeAt(j) !== 41 && !isWsCode(c.charCodeAt(j))) j++;
        i = j < limit && c.charCodeAt(j) === 41 ? j + 1 : i + 1;
      } else if (code === 42 || code === 95 || code === 126) {
        let j = i + 1;
        while (j < N && c.charCodeAt(j) === code) j++;
        const prevCode = i === 0 ? 32 : c.charCodeAt(i - 1);
        const nextCode = j >= N ? 32 : c.charCodeAt(j);
        const prevWs = isWsCode(prevCode);
        const nextWs = isWsCode(nextCode);
        if (prevWs && nextWs) {
          if (j - i > MAX_EMPHASIS_RUN_LENGTH) {
            rpos.push(i);
            rlen.push(j - i);
            rch.push(code);
            ropen.push(false);
            rclose.push(false);
            rplain.push(true);
          }
        } else {
          const prevPunct = !prevWs && isPunct(c[i - 1], prevCode);
          const nextPunct = !nextWs && isPunct(c[j], nextCode);
          const left = !nextWs && (!nextPunct || prevWs || prevPunct);
          const right = !prevWs && (!prevPunct || nextWs || nextPunct);
          rpos.push(i);
          rlen.push(j - i);
          rch.push(code);
          rplain.push(false);
          if (code === 95) {
            ropen.push(left && (!right || prevPunct));
            rclose.push(right && (!left || nextPunct));
          } else {
            ropen.push(left);
            rclose.push(right);
          }
        }
        i = j;
      } else i++;
    }

    const R = rpos.length;
    let counted = 0;
    for (let r = 0; r < R; r++) if (!rplain[r]) counted++;
    // How many delimiter runs without a partner (and how many openers waiting for one) are kept: the cost is about
    // that number times the number of runs, so it comes down as the paragraph gets busier.
    const allow = Math.max(
      MIN_PARTNERLESS_KEPT,
      Math.min(MAX_EMPHASIS_RUNS_PER_PARAGRAPH, Math.floor(Math.min(WORK_PER_PARAGRAPH, this.workLeft) / Math.max(1, counted))),
    );
    const matched = new Array<boolean>(R).fill(false);
    const inert = new Array<boolean>(R).fill(false); // opener turned away because too much is already open
    const remaining = new Array<number>(R).fill(0);
    const stacks = new Map<number, number[]>();
    let open = 0;
    for (let r = 0; r < R; r++) {
      if (rplain[r]) continue;
      let eff = Math.min(rlen[r], MAX_EMPHASIS_RUN_LENGTH);
      let stack = stacks.get(rch[r]);
      if (rclose[r] && stack) {
        while (eff > 0 && stack.length > 0) {
          const o = stack[stack.length - 1];
          const use = remaining[o] >= 2 && eff >= 2 ? 2 : 1;
          remaining[o] -= use;
          eff -= use;
          matched[o] = true;
          matched[r] = true;
          if (remaining[o] === 0) {
            stack.pop();
            open--;
          }
        }
      }
      if (eff > 0 && ropen[r]) {
        if (open >= allow) inert[r] = true;
        else {
          if (!stack) stacks.set(rch[r], (stack = []));
          remaining[r] = eff;
          stack.push(r);
          open++;
        }
      }
    }

    const out: number[] = [];
    let k = 0; // line holding the position being mapped
    const emit = (p: number) => {
      while (k + 1 < n && lineAt[k + 1] <= p) k++;
      out.push(this.starts[k] + (p - lineAt[k]));
    };
    let partnerless = 0;
    let kept = 0;
    for (let r = 0; r < R; r++) {
      const len = rlen[r];
      // The first characters of a run stay as they are, except for a long run between spaces, which can never pair and
      // would turn into an opener if its first characters were left next to the character references.
      let from = rplain[r] ? 0 : MAX_EMPHASIS_RUN_LENGTH;
      if (!rplain[r]) {
        if (!matched[r]) {
          partnerless++;
          if (partnerless > allow || inert[r]) from = 0;
        } else if (++kept > MAX_KEPT_RUNS) from = 0;
      }
      for (let q = from; q < len; q++) emit(rpos[r] + q);
    }
    this.workLeft = Math.max(0, this.workLeft - Math.min(partnerless, allow) * counted);
    return out;
  }
}
