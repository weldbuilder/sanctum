// A detector, not a rewriter: answers one question about a message, "would marked's emphasis handling take seconds on
// this?", and never changes the text. When the answer is yes, renderMarkdown shows the whole message as plain text.
//
// Measured on marked 15 (see markdown.slow.test.ts): a delimiter run (`*`, `_`, `~`) that has a partner nearby costs
// next to nothing, so a 4,500 term glossary, a 5,000 item bold list or a 443 KB changelog parse in tens of
// milliseconds. What costs is an opener waiting for a partner while many more runs go by (every pending opener rescans
// them), a very long single run, and, for `_`, every intraword run once any opener is pending (`a_b_c`).
// Inside one inline unit (the lines between blank lines, list items, headings and code) it counts, per delimiter
// character:
//   runs     runs with text on at least one side
//   between  runs with text on both sides
//   intra    `_` runs with a letter or digit on both sides
//   peak     most delimiter characters waiting for a partner at once (a `___` that a `_` has closed still waits for
//            two more); a run with a space before it opens, one with a space after it closes, one between two
//            characters closes if something is waiting and opens otherwise
// and says yes when peak x (runs + 99 x intra) > MAX_EMPHASIS_LOAD (MAX_STRIKE_LOAD for `~`) with at least MIN_PEAK
// waiting (or any intra), or between > MAX_EMPHASIS_BETWEEN, or any run (spaces on both sides included) is longer than
// MAX_EMPHASIS_RUN_LENGTH. It need not agree with marked on what pairs: a wrong "yes" shows one message as plain text,
// intact. It misses a message whose delimiters are a random jumble that marked half-pairs (about 0.5 s at 20 KB, 2 s at
// 40 KB), because that cannot be told from ordinary text without doing marked's pairing.

/** peak x (runs + 99 x intra) above this is slow for `*` and `_`: 1,500,000 is about 0.2 s of marked here: 866 unpaired `**a ` (peak 1,732 characters), 1,224 `*a `. */
export const MAX_EMPHASIS_LOAD = 1_500_000;
/** The same for `~`, which marked scans far more cheaply: 80,000,000 is about 0.3 s. */
export const MAX_STRIKE_LOAD = 80_000_000;
/** Runs with text on both sides, in one unit, however well they pair (`*a*a*a`): 15,000 is about 0.2 s, 39,000 is 1 s. */
export const MAX_EMPHASIS_BETWEEN = 15_000;
/** Fewer delimiter characters than this waiting at once is shallow nesting, which pairs cheaply however many runs there are (not so for `_` inside words: one opener is enough there). */
const MIN_PEAK = 12;
/** A single run this long takes marked about 0.2 s; three times that, 2 s. */
export const MAX_EMPHASIS_RUN_LENGTH = 8000;

const isWs = (c: number) => c <= 32 || c === 0xa0;
const isWord = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c >= 128;

export function emphasisWouldBeSlow(text: string): boolean {
  const n = text.length;
  const pend = [0, 0, 0], peak = [0, 0, 0], runs = [0, 0, 0], intra = [0, 0, 0], between = [0, 0, 0];
  let started = false; // the current unit has text
  let fence = 0; // the fence character while inside a fenced block
  let fenceLen = 0;
  let inList = false;
  const endUnit = (): boolean => {
    let r = false;
    for (let k = 0; k < 3; k++) if (between[k] > MAX_EMPHASIS_BETWEEN || ((peak[k] >= MIN_PEAK || intra[k] > 0) && peak[k] * (runs[k] + 99 * intra[k]) > (k === 2 ? MAX_STRIKE_LOAD : MAX_EMPHASIS_LOAD))) r = true;
    pend.fill(0); peak.fill(0); runs.fill(0); intra.fill(0); between.fill(0);
    started = false;
    return r;
  };
  for (let s = 0; s <= n; ) {
    let e = s;
    while (e < n && text.charCodeAt(e) !== 10 && text.charCodeAt(e) !== 13) e++;
    let i = s;
    let indent = 0;
    while (i < e && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) indent += text.charCodeAt(i++) === 9 ? 4 : 1;
    const c0 = text.charCodeAt(i);
    const fenceRun = i < e && (c0 === 96 || c0 === 126) && text.startsWith(String.fromCharCode(c0).repeat(3), i);
    let fenceEnd = i;
    while (fenceRun && fenceEnd < e && text.charCodeAt(fenceEnd) === c0) fenceEnd++;
    if (fence) {
      if (fenceRun && c0 === fence && fenceEnd - i >= fenceLen && text.slice(fenceEnd, e).trim() === '') fence = 0;
    } else if (i >= e) {
      if (endUnit()) return true; // a blank line
    } else if (fenceRun) {
      if (endUnit()) return true;
      if (c0 !== 96 || !text.slice(fenceEnd, e).includes('`')) { fence = c0; fenceLen = fenceEnd - i; }
    } else if (indent >= 4 && !started && !inList) {
      // indented code: not counted
    } else {
      let j = i; // where the text to count starts
      let own = false; // this line starts a unit of its own: a heading or a list item
      if (indent < 4) {
        let k = i;
        if (c0 === 35) {
          while (text.charCodeAt(k) === 35 && k - i < 6) k++;
          own = k >= e || isWs(text.charCodeAt(k));
        } else if (c0 === 45 || c0 === 42 || c0 === 43) {
          k++;
          own = inList = k >= e || isWs(text.charCodeAt(k));
        } else {
          while (k < e && k - i < 9 && text.charCodeAt(k) >= 48 && text.charCodeAt(k) <= 57) k++;
          own = inList = k > i && (text.charCodeAt(k) === 46 || text.charCodeAt(k) === 41) && (k + 1 >= e || isWs(text.charCodeAt(k + 1)));
          k++;
        }
        if (own) j = k;
        else if (indent < 2 && !started) inList = false;
      }
      if (own && endUnit()) return true;
      started = true;
      while (j < e) {
        const c = text.charCodeAt(j);
        if (c === 96) { // a code span on this line hides what is inside it
          let t = j; while (t < e && text.charCodeAt(t) === 96) t++;
          const close = text.indexOf('`'.repeat(t - j), t);
          j = close >= 0 && close < e ? close + (t - j) : t;
          continue;
        }
        const k = c === 42 ? 0 : c === 95 ? 1 : c === 126 ? 2 : -1;
        if (k < 0) { j++; continue; }
        let t = j + 1; while (t < e && text.charCodeAt(t) === c) t++;
        if (t - j > MAX_EMPHASIS_RUN_LENGTH) return true;
        const before = j === i ? 32 : text.charCodeAt(j - 1), after = t >= e ? 32 : text.charCodeAt(t);
        if (!(isWs(before) && isWs(after))) {
          runs[k]++;
          const inWord = k === 1 && isWord(before) && isWord(after);
          if (!inWord && !isWs(before) && !isWs(after)) between[k]++;
          if (inWord) intra[k]++;
          else if (isWs(before) || (!isWs(after) && pend[k] === 0)) { if ((pend[k] += t - j) > peak[k]) peak[k] = pend[k]; }
          else pend[k] = Math.max(0, pend[k] - (t - j));
        }
        j = t;
      }
    }
    s = e + (text.charCodeAt(e) === 13 && text.charCodeAt(e + 1) === 10 ? 2 : 1);
  }
  return endUnit();
}
