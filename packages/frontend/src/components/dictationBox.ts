/**
 * What the rooms composer does with the words of a dictation. Kept apart from Composer.tsx so it can be tested without a screen: the screen
 * hands in the few things it can do to its box (read it, write it, ask whether a file waits, send it) and a timer.
 */
export interface DictationBoxDeps {
  getValue(): string;
  setValue(value: string): void;
  hasAttachments(): boolean;
  submit(): void;
  after(fn: () => void, ms: number): void;
}

/** How long the words stay in the box before the composer acts on them. */
export const DICTATION_SETTLE_MS = 120;

/** The words came back from the server. */
export function landTranscript(deps: DictationBoxDeps, words: string): void {
  deps.setValue(words);
  deps.after(() => {
    if (deps.getValue().trim() || deps.hasAttachments()) deps.submit();
  }, DICTATION_SETTLE_MS);
}
