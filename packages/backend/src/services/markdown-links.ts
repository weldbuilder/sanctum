// A left-to-right replacement for the regexes that strip markdown links and pictures from message text:
//   link     /\[([^\]]+)\]\([^)]+\)/g        words kept
//   picture  /!\[[^\]]*\]\([^)]*\)/g         dropped
// Those regexes retry from every "[" and re-read up to the next "]" each time, so a line of 50,000 "[" costs seconds.
// Here every character is looked at a bounded number of times, and the result is the same as the regex gives.
//
// A match is: [opener] words "]" "(" address ")". The words run to the first "]" (they may hold "[", "(" or newlines),
// the address runs to the first ")" (it may hold "(" or "]" or newlines). Because both ends are "the first one", a
// failed attempt fails for every opener before the same "]", so the scan jumps past it.
//
// packages/frontend/src/utils/markdownLinks.ts holds a copy: the frontend and backend share no module of plain code
// that both can load without a build step. Keep the two in step.

export interface MarkdownLinkOptions {
  /** true: openers are "![" (a picture); false: openers are "[" (a link). */
  picture: boolean;
  /** Whether the text between the brackets may be empty. */
  allowEmptyWords: boolean;
  /** Whether the text between the parentheses may be empty. */
  allowEmptyAddress: boolean;
  /** 'words' puts the bracketed text back in place of the match; any other string replaces it as given. */
  replacement: 'words' | { text: string };
}

export const LINK_AS_WORDS: MarkdownLinkOptions = {
  picture: false,
  allowEmptyWords: false,
  allowEmptyAddress: false,
  replacement: 'words',
};

export function replaceMarkdownLinks(text: string, options: MarkdownLinkOptions = LINK_AS_WORDS): string {
  const opener = options.picture ? '![' : '[';
  const skip = opener.length;
  const n = text.length;
  let out = '';
  let copied = 0; // text before this index is already in `out`
  let i = text.indexOf(opener);
  while (i >= 0) {
    const wordsStart = i + skip;
    const close = text.indexOf(']', wordsStart);
    if (close < 0) break; // no "]" anywhere after: no later opener can match either
    if (close === wordsStart && !options.allowEmptyWords) {
      i = text.indexOf(opener, i + 1);
      continue;
    }
    if (close + 1 >= n || text.charCodeAt(close + 1) !== 40 /* ( */) {
      i = text.indexOf(opener, close); // every opener before this "]" fails the same way
      continue;
    }
    const addrStart = close + 2;
    const end = text.indexOf(')', addrStart);
    if (end < 0) break; // no ")" anywhere after: no later opener can match either
    if (end === addrStart && !options.allowEmptyAddress) {
      i = text.indexOf(opener, close);
      continue;
    }
    out += text.slice(copied, i);
    out += options.replacement === 'words' ? text.slice(wordsStart, close) : options.replacement.text;
    copied = end + 1;
    i = text.indexOf(opener, copied);
  }
  return copied === 0 ? text : out + text.slice(copied);
}
