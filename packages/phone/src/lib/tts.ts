// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: rewritten for Sanctum.
// Rewritten for Sanctum: only the function name, call shape and placeholder restore remain from Aerie's lib/tts.ts. Aerie's rules (stage directions
// and speaker labels dropped) are not kept: this file reads them. The rules here are the server's (packages/backend/src/services/speech-text.ts), which a test holds
// this file to. Aerie's copyright line stays on it because the original's own request is that anyone porting code from it keeps that line.
//
// Text-to-speech preprocessing: the words of a message with the markup taken away, the same rules as the server's cleaner for the speech service. The phone
// uses it to decide whether a message has anything to say aloud at all. Emphasis, stage directions and labels are read; link text is read and the address
// is not; code is not read; a star between numbers is maths. Every rule is linear, with no quantifier on a group.

const FENCE = '```';
// Private-use characters stand in for what a later rule must not touch. Any that arrive in the text are removed first.
const CODE_OPEN = '\uE000';
const CODE_CLOSE = '\uE001';
const STAR = '\uE002';
const PRIVATE_USE = /[\uE000-\uE003]/g;

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const isBlank = (c: string | undefined): boolean => c === undefined || c === ' ' || c === '\t' || c === '\n' || c === '\r';

/** Drop every ``` block that closes. A fence with no closing mark is not a block: its marks go and its text stays. */
function dropFencedBlocks(text: string): string {
  let at = text.indexOf(FENCE);
  if (at === -1) return text;
  const out: string[] = [];
  let from = 0;
  while (at !== -1) {
    const close = text.indexOf(FENCE, at + 3);
    out.push(text.slice(from, at));
    if (close === -1) { from = at + 3; at = -1; break; } // never closed: keep what follows, without the mark
    from = close + 3;
    at = text.indexOf(FENCE, from);
  }
  out.push(text.slice(from));
  return out.join('');
}

/** `code` on one line becomes a placeholder (its words are read as they are, and no rule below reaches into it). */
function holdInlineCode(text: string, held: string[]): string {
  if (text.indexOf('`') === -1) return text;
  const out: string[] = [];
  let from = 0;
  let at = text.indexOf('`');
  while (at !== -1) {
    const close = text.indexOf('`', at + 1);
    if (close === -1) break;
    // Code does not run across a line: a span with a line break in it is no code, and its closing backtick may open the next span.
    // (Only the span itself is read, so the whole walk reads each character once.)
    if (text.slice(at + 1, close).includes('\n')) { at = close; continue; }
    out.push(text.slice(from, at), CODE_OPEN, String(held.push(text.slice(at + 1, close)) - 1), CODE_CLOSE);
    from = close + 1;
    at = text.indexOf('`', from);
  }
  out.push(text.slice(from));
  return out.join('').replace(/`/g, ''); // a lone backtick is not read
}

/**
 * `[text](address)` is read as its text and `![picture](address)` is dropped. The brackets are walked once, left to right: a start that cannot
 * make a link (no closing bracket, no address after it) makes none for any `[` before the same `]` either, so the walk jumps past it.
 */
function dropLinkAddresses(text: string): string {
  if (text.indexOf('](') === -1) return text;
  const out: string[] = [];
  let from = 0;
  let at = text.indexOf('[');
  let closeParen = -2; // where the next ")" is, or -1 for none; -2 (behind everything) means not looked for yet
  while (at !== -1) {
    const bracket = text.indexOf(']', at + 1);
    if (bracket === -1) break;
    if (text.charCodeAt(bracket + 1) !== 40 /* ( */) { at = text.indexOf('[', bracket + 1); continue; }
    if (closeParen !== -1 && closeParen < bracket + 2) closeParen = text.indexOf(')', bracket + 2); // none cached, or the cached one is behind us
    if (closeParen === -1) break; // no ")" anywhere after: no later link can end either
    const picture = at > from && text.charCodeAt(at - 1) === 33 /* ! */;
    out.push(text.slice(from, picture ? at - 1 : at));
    if (!picture) out.push(text.slice(at + 1, bracket));
    from = closeParen + 1;
    at = text.indexOf('[', from);
  }
  out.push(text.slice(from));
  return out.join('');
}

/** A line of three or more of one of - * _ (blanks between allowed) and nothing else. */
function isDivider(line: string): boolean {
  let mark = '';
  let n = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === ' ' || c === '\t' || c === '\r') continue;
    if (mark === '') { if (c !== '-' && c !== '*' && c !== '_') return false; mark = c; }
    else if (c !== mark) return false;
    n++;
  }
  return n >= 3;
}

/** "*smiles* Good morning" at the start of a line reads "smiles, Good morning": the stage direction gets its pause. */
function pauseAfterStageDirection(line: string): string {
  const lead = /^[ \t]*\*(?=[^*\s])/.exec(line);
  if (!lead) return line;
  const start = lead[0].length;
  const close = line.indexOf('*', start);
  if (close === -1) return line;
  const last = line[close - 1];
  if (isBlank(last) || '.,:;!?…'.includes(last)) return line; // it already has its pause, or is not a span
  if (line[close + 1] === '*') return line; // bold, not a stage direction
  const after = line.slice(close + 1);
  if (!/^[ \t]+\S/.test(after)) return line;
  return line.slice(0, start - 1) + line.slice(start, close) + ',' + after;
}

/** Drop the emphasis marks that wrap words; keep a star standing alone, an underscore inside a word, and a star between numbers. */
function dropEmphasisMarks(line: string): string {
  if (!/[*_~]/.test(line)) return line;
  // A star with a digit before it and a digit after it (blanks allowed) is arithmetic. The look-behind starts at the star, so each star
  // reads back over its own blanks only.
  const guarded = line.replace(/\*(?<=\d[ \t]*\*)(?=[ \t]*\d)/g, STAR);
  const out: string[] = [];
  let i = 0;
  while (i < guarded.length) {
    const c = guarded[i];
    if (c !== '*' && c !== '_' && c !== '~') { out.push(c); i++; continue; }
    let j = i;
    while (j < guarded.length && guarded[j] === c) j++;
    const before = guarded[i - 1];
    const after = guarded[j];
    let keep: boolean;
    if (c === '*') keep = isBlank(before) && isBlank(after); // a star standing alone ("a * b")
    else if (c === '_') keep = (isWordChar(before) && isWordChar(after)) || (isBlank(before) && isBlank(after)); // snake_case, a lone underscore
    else keep = j - i < 2; // one tilde is a tilde ("~5 minutes"); two are strike-through
    if (keep) out.push(guarded.slice(i, j));
    i = j;
  }
  return out.join('').replace(/\uE002/g, '*');
}

function cleanLine(raw: string): string {
  if (isDivider(raw)) return '';
  let line = raw.replace(/^[ \t]*#{1,6}[ \t]+/, '').replace(/^[ \t]*>+[ \t]?/, '');
  // A bullet: the marker and its blank go. "- 5 degrees" and "+1 for that" are not bullets (a number follows, or no blank does).
  line = line.replace(/^[ \t]*[-*+•][ \t]+(?=[^\d\s])/, '');
  return dropEmphasisMarks(pauseAfterStageDirection(line));
}

/** The words of `text` that are worth speaking, with the markup gone. */
export function cleanForTTS(text: string, _speakers: string[] = []): string {
  if (typeof text !== 'string' || text === '') return '';
  const held: string[] = [];
  let out = text.replace(PRIVATE_USE, '');
  out = dropFencedBlocks(out);
  out = holdInlineCode(out, held);
  out = dropLinkAddresses(out);
  out = out.replace(/https?:\/\/[^\s)\]>]+/g, ''); // a bare address is not read either
  out = out.split('\n').map(cleanLine).join('\n');
  out = out.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n').trim();
  return held.length === 0 ? out : out.replace(/\uE000(\d+)\uE001/g, (_m, i: string) => held[Number(i)] ?? '');
}

