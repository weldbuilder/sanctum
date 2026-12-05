// A left-to-right replacement for the regexes that strip markdown links from message text:
//   link     /\[([^\]]+)\]\([^)]+\)/g        words kept
// Those regexes retry from every "[" and re-read up to the next "]" each time, so a line of 50,000 "[" costs seconds.
// Here every character is looked at a bounded number of times, and the result is the same as the regex gives.
//
// A match is: "[" words "]" "(" address ")". The words run to the first "]" (they may hold "[", "(" or newlines),
// the address runs to the first ")" (it may hold "(" or "]" or newlines). Because both ends are "the first one", a
// failed attempt fails for every opener before the same "]", so the scan jumps past it.

export function replaceMarkdownLinks(text: string): string {
  const n = text.length;
  let out = '';
  let copied = 0; // text before this index is already in `out`
  let i = text.indexOf('[');
  while (i >= 0) {
    const wordsStart = i + 1;
    const close = text.indexOf(']', wordsStart);
    if (close < 0) break; // no "]" anywhere after: no later opener can match either
    if (close === wordsStart) {
      i = text.indexOf('[', i + 1);
      continue;
    }
    if (close + 1 >= n || text.charCodeAt(close + 1) !== 40 /* ( */) {
      i = text.indexOf('[', close); // every opener before this "]" fails the same way
      continue;
    }
    const addrStart = close + 2;
    const end = text.indexOf(')', addrStart);
    if (end < 0) break; // no ")" anywhere after: no later opener can match either
    if (end === addrStart) {
      i = text.indexOf('[', close);
      continue;
    }
    out += text.slice(copied, i) + text.slice(wordsStart, close);
    copied = end + 1;
    i = text.indexOf('[', copied);
  }
  return copied === 0 ? text : out + text.slice(copied);
}
