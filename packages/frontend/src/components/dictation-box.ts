/**
 * What the rooms composer does with the words of a dictation. Kept apart from Composer.tsx so it can be tested without a screen: the screen
 * hands in the few things it can do to its box (read it, write it, send it) and a timer.
 *
 * The rooms recorder asks the server to post the words to the companion itself, so the composer must NOT send them too (it used to: two stored
 * messages and two replies). The words show in the box for a moment, as they always did, and then the box goes back to what it held.
 */
export interface DictationBoxDeps {
  getValue(): string;
  setValue(value: string): void;
  after(fn: () => void, ms: number): void;
}

/** How long the words stay in the box before it goes back to what it held. */
export const DICTATION_SETTLE_MS = 120;

/**
 * What the box holds once the words have been shown. Nothing the person typed is lost:
 *  - untouched, it goes back to what was typed before the dictation;
 *  - typing added after the words stays, behind the text that was there before;
 *  - anything else (the words were edited or replaced) is theirs now, and stays as it is.
 */
export function boxAfterDictation(before: string, words: string, current: string): string {
  if (current === words) return before;
  if (current.startsWith(words)) return before + current.slice(words.length);
  return current;
}

/** The words came back from the server (which has already sent them): show them, then give the box back. */
export function landTranscript(deps: DictationBoxDeps, words: string): void {
  const before = deps.getValue();
  deps.setValue(words);
  deps.after(() => {
    const now = deps.getValue();
    const next = boxAfterDictation(before, words, now);
    if (next !== now) deps.setValue(next);
  }, DICTATION_SETTLE_MS);
}
