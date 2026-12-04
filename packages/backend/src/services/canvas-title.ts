import { replaceMarkdownLinks } from './markdown-links.js';

/** A title is at most 60 characters; this is how much of a note's first line is ever read to find it (far more than needed). */
export const CANVAS_TITLE_SOURCE_CHARS = 1_000_000;

// Title for a note saved from a message: the first non-empty line, stripped of leading heading / quote / list markers
// and of inline emphasis, code and links, capped at ~60 characters; "Saved note" when nothing is left.
//
// Message text has no size cap, so the line is found without splitting the whole message, at most
// CANVAS_TITLE_SOURCE_CHARS of it are read, and the link rule is a linear scan (the regex it replaces took seconds on a
// line of 100,000 "["). Every rule runs in its old order over the whole of what is read, so for any first line of up to
// that length the title is exactly what it always was. Only a first line longer than that is cut, and only a span that
// opens before the cut and closes after it is affected.
export function deriveCanvasTitle(content: string): string {
  const firstText = /\S/g.exec(content); // first character that is not whitespace: where the first non-empty line starts
  let cleaned = '';
  if (firstText) {
    const start = firstText.index;
    const lineEnd = content.indexOf('\n', start);
    const stop = Math.min(lineEnd < 0 ? content.length : lineEnd, start + CANVAS_TITLE_SOURCE_CHARS);
    const firstLine = content.slice(start, stop).trimEnd();
    cleaned = replaceMarkdownLinks(
      firstLine
        .replace(/^#{1,6}\s*/, '')        // heading markers
        .replace(/^>\s*/, '')             // blockquote marker
        .replace(/^[-*+]\s+/, '')         // list marker
        .replace(/^\d+\.\s+/, '')         // ordered list marker
        .replace(/\*\*([^*]+)\*\*/g, '$1')// bold
        .replace(/\*([^*]+)\*/g, '$1')    // italic
        .replace(/`([^`]+)`/g, '$1'),     // inline code
    ).trim(); // links → text
  }
  if (!cleaned) return 'Saved note';
  return cleaned.length > 60 ? cleaned.slice(0, 60).trimEnd() + '…' : cleaned;
}
