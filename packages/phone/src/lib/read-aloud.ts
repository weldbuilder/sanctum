// What a bubble reads aloud, and whether it has anything to read. Written for Sanctum.
// Every rule is linear: the picture and file rules run on every bubble that draws, and a heap of brackets must not stall the thread.
import { cleanForSpeech } from '@sanctum/shared';

/** `![alt](address)` pictures: gone, with their text (a picture is not read). Walked once, left to right. */
export function stripMarkdownImages(text: string): string {
  if (text.indexOf('![') === -1) return text;
  const out: string[] = [];
  let from = 0;
  let at = text.indexOf('![');
  let closeParen = -2;
  while (at !== -1) {
    const bracket = text.indexOf(']', at + 2);
    if (bracket === -1) break;
    if (text.charCodeAt(bracket + 1) !== 40) { at = text.indexOf('![', bracket + 1); continue; }
    if (closeParen !== -1 && closeParen < bracket + 2) closeParen = text.indexOf(')', bracket + 2);
    if (closeParen === -1) break;
    out.push(text.slice(from, at));
    from = closeParen + 1;
    at = text.indexOf('![', from);
  }
  out.push(text.slice(from));
  return out.join('');
}

/** The sentinels the phone puts in a message for what is attached: [IMG]:, [VIDEO]:, [GIF]:, [VOICE]: with an address, and [FILE:name]: with its text or address. */
export function stripFileBlocks(text: string): string {
  if (text.indexOf('[') === -1) return text;
  const out: string[] = [];
  let from = 0;
  let at = text.indexOf('[');
  while (at !== -1) {
    const kind = /^\[(?:IMG|VIDEO|GIF|VOICE)\]:/.exec(text.slice(at, at + 9));
    const file = !kind && text.startsWith('[FILE:', at);
    if (!kind && !file) { at = text.indexOf('[', at + 1); continue; }
    // The block runs to the next sentinel or the end of the message.
    let end = at + 1;
    for (let next = text.indexOf('[', end); next !== -1; next = text.indexOf('[', next + 1)) {
      if (/^\[(?:IMG|VIDEO|GIF|VOICE)\]:|^\[FILE:/.test(text.slice(next, next + 9))) { end = next; break; }
      end = text.length;
    }
    if (end === at + 1) end = text.length;
    out.push(text.slice(from, at));
    from = end;
    at = text.indexOf('[', from);
  }
  out.push(text.slice(from));
  return out.join('');
}

/** The words of a message that can be spoken, or '' when there are none. */
export function speakableText(content: string): string {
  return cleanForSpeech(stripFileBlocks(stripMarkdownImages(content ?? ''))).trim();
}

/** The same, and never a throw: a message that cannot be cleaned simply has no read aloud, and the thread keeps drawing. */
export function speakableTextOrEmpty(content: string): string {
  try { return speakableText(content); } catch { return ''; }
}

/**
 * What the phone posts to POST /api/tts for a message: the message's own text, as the rooms layout sends it, so the server cleans it once and
 * both layouts speak the same words. (The phone cleans for ITS OWN question only, whether there is anything to say; sending the cleaned text
 * would be cleaned a second time, and "__init__" would be read as "init" and "ls *.txt" as "ls .txt".) What the phone adds to a message for what
 * is attached (the tail of [IMG]:/[FILE:] markers) is taken off again.
 */
export function textToSend(content: string, attachmentTail?: string): string {
  let text = content ?? '';
  if (attachmentTail && text.endsWith(attachmentTail)) {
    text = text.slice(0, text.length - attachmentTail.length);
    if (text.endsWith(' ')) text = text.slice(0, -1); // the one blank the adapter put between the words and the markers
  }
  return text;
}
