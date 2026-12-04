import { replaceMarkdownLinks } from './markdown-links.js';

/** A title is at most 60 characters; of a first line longer than this, only this many characters are cleaned. */
export const CANVAS_TITLE_SOURCE_CHARS = 4096;

// Title for a note saved from a message: the first non-empty line, stripped of leading heading / quote / list markers
// and of inline emphasis, code and links, capped at ~60 characters; "Saved note" when nothing is left.
//
// Message text has no size cap, so the line is found without splitting the whole message, and the work stays linear:
//  - A first line of at most CANVAS_TITLE_SOURCE_CHARS characters is cleaned exactly as it always was.
//  - A longer line first has its links turned into their words by one linear scan over the whole line (so a link or an
//    inline picture whose address runs past the limit, such as a base64 data URI, gives the same words as before), and
//    only the first CANVAS_TITLE_SOURCE_CHARS characters of that result go through the other rules.
// The one way a title can then differ from reading the whole line: an emphasis (`**`, `*`) or inline-code span that
// opens inside those characters and closes after them is no longer a pair, so its markers stay in the title.
export function deriveCanvasTitle(content: string): string {
  const firstText = /\S/g.exec(content); // first character that is not whitespace: where the first non-empty line starts
  let cleaned = '';
  if (firstText) {
    const start = firstText.index;
    const lineEnd = content.indexOf('\n', start);
    let line = content.slice(start, lineEnd < 0 ? content.length : lineEnd).trimEnd();
    const long = line.length > CANVAS_TITLE_SOURCE_CHARS;
    if (long) line = replaceMarkdownLinks(line).slice(0, CANVAS_TITLE_SOURCE_CHARS);
    const stripped = line
      .replace(/^#{1,6}\s*/, '')        // heading markers
      .replace(/^>\s*/, '')             // blockquote marker
      .replace(/^[-*+]\s+/, '')         // list marker
      .replace(/^\d+\.\s+/, '')         // ordered list marker
      .replace(/\*\*([^*]+)\*\*/g, '$1')// bold
      .replace(/\*([^*]+)\*/g, '$1')    // italic
      .replace(/`([^`]+)`/g, '$1');     // inline code
    cleaned = (long ? stripped : replaceMarkdownLinks(stripped)).trim(); // links → text
  }
  if (!cleaned) return 'Saved note';
  return cleaned.length > 60 ? cleaned.slice(0, 60).trimEnd() + '…' : cleaned;
}
