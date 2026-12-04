// marked (and the DOM that DOMPurify builds afterwards) recurse once per nested list or blockquote, so a short message
// that stacks thousands of markers ("* " x 2000, "> " x 4000, "1. " x 2000) overflows the stack. This guard makes one
// linear pass over the text and, on a line that stacks more than MAX_CONTAINER_DEPTH markers, puts a backslash in front
// of the first marker over the limit so the rest of that line draws as ordinary text. Anything else comes back as the
// very same string.

export const MAX_CONTAINER_DEPTH = 24;

const isBlank = (c: number) => c === 32 || c === 9;
const isSpace = (c: number) => c === 32 || c === 9 || c === 13;
const isDigit = (c: number) => c >= 48 && c <= 57;

// A line made only of one repeated rule character ("* * *", "- - - -", "_ _ _"), three or more times, is a horizontal
// rule: marked draws it flat, so it is left alone however long it is.
function isHorizontalRule(line: string, from: number): boolean {
  let ch = 0;
  let n = 0;
  for (let i = from; i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (isSpace(c)) continue;
    if (c !== 42 && c !== 45 && c !== 95) return false;
    if (ch === 0) ch = c;
    else if (c !== ch) return false;
    n++;
  }
  return n >= 3;
}

// Index at which a backslash must go, or -1 when the line stays as it is.
function overLimitAt(line: string): number {
  let i = 0;
  const n = line.length;
  while (i < n && isSpace(line.charCodeAt(i))) i++;
  if (i >= n) return -1;
  // Cheap exit: nothing that can open a container.
  const first = line.charCodeAt(i);
  if (first !== 62 && first !== 42 && first !== 45 && first !== 43 && !isDigit(first)) return -1;
  if ((first === 42 || first === 45) && isHorizontalRule(line, i)) return -1;

  let depth = 0;
  while (i < n) {
    const c = line.charCodeAt(i);
    let next = -1; // index after this marker's own characters
    let at = i; // where a backslash goes
    if (c === 62) {
      next = i + 1;
    } else if (c === 42 || c === 45 || c === 43) {
      if (i + 1 >= n || isSpace(line.charCodeAt(i + 1))) next = i + 1;
    } else if (isDigit(c)) {
      let j = i;
      while (j < n && j - i < 10 && isDigit(line.charCodeAt(j))) j++;
      const p = line.charCodeAt(j);
      if (j < n && j - i <= 9 && (p === 46 || p === 41) && (j + 1 >= n || isSpace(line.charCodeAt(j + 1)))) {
        next = j + 1;
        at = j; // "1\." escapes; "\1." would not
      }
    }
    if (next < 0) return -1;
    depth++;
    if (depth > MAX_CONTAINER_DEPTH) return at;
    i = next;
    while (i < n && isBlank(line.charCodeAt(i))) i++;
  }
  return -1;
}

export function guardMarkdownDepth(text: string): string {
  if (!text) return text;
  const lines = text.split('\n');
  let changed = false;
  let fenceChar = 0;
  let fenceLen = 0;
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k];
    // Code fences: up to three spaces, then three or more backticks or tildes.
    let s = 0;
    while (s < 3 && line.charCodeAt(s) === 32) s++;
    const fc = line.charCodeAt(s);
    if (fc === 96 || fc === 126) {
      let e = s;
      while (line.charCodeAt(e) === fc) e++;
      const len = e - s;
      if (len >= 3) {
        if (fenceChar === 0) {
          fenceChar = fc;
          fenceLen = len;
          continue;
        }
        if (fc === fenceChar && len >= fenceLen) {
          let rest = e;
          while (rest < line.length && isSpace(line.charCodeAt(rest))) rest++;
          if (rest >= line.length) {
            fenceChar = 0;
            continue;
          }
        }
      }
    }
    if (fenceChar !== 0) continue;
    const at = overLimitAt(line);
    if (at >= 0) {
      lines[k] = line.slice(0, at) + '\\' + line.slice(at);
      changed = true;
    }
  }
  return changed ? lines.join('\n') : text;
}
