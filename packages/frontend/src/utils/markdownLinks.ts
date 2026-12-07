// A left-to-right replacement for the regexes that strip markdown links and pictures from message text:
//   link     /\[([^\]]*)\]\([^)]*\)/g         words kept
//   picture  /!\[[^\]]*\]\([^)]*\)/g         replaced by a space
// Those regexes retry from every "[" and re-read up to the next "]" each time, so a line of 50,000 "[" costs seconds.
// Here every character is looked at a bounded number of times, and the result is the same as the regex gives.
//
// A match is: [opener] words "]" "(" address ")". The words run to the first "]" (they may hold "[", "(" or newlines),
// the address runs to the first ")" (it may hold "(" or "]" or newlines). Because both ends are "the first one", a
// failed attempt fails for every opener before the same "]", so the scan jumps past it.

/** picture: "![alt](address)" becomes a space; otherwise "[words](address)" becomes its words. Words and address may be empty. */
export function replaceMarkdownLinks(text: string, picture: boolean): string {
  const opener = picture ? '![' : '[';
  const skip = opener.length;
  const n = text.length;
  let out = '';
  let copied = 0; // text before this index is already in `out`
  let i = text.indexOf(opener);
  while (i >= 0) {
    const wordsStart = i + skip;
    const close = text.indexOf(']', wordsStart);
    if (close < 0) break; // no "]" anywhere after: no later opener can match either
    if (close + 1 >= n || text.charCodeAt(close + 1) !== 40 /* ( */) {
      i = text.indexOf(opener, close); // every opener before this "]" fails the same way
      continue;
    }
    const end = text.indexOf(')', close + 2);
    if (end < 0) break; // no ")" anywhere after: no later opener can match either
    out += text.slice(copied, i) + (picture ? ' ' : text.slice(wordsStart, close));
    copied = end + 1;
    i = text.indexOf(opener, copied);
  }
  return copied === 0 ? text : out + text.slice(copied);
}
