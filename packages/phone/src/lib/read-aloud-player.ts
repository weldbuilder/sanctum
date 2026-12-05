// Written for Sanctum. Read aloud on a message: the words go to POST /api/tts (which cleans them and calls the speech service), the audio that
// comes back is played, and a bar says "Reading aloud" with a stop. One message at a time; starting another, or a voice note, stops the first.
import { apiFetch } from '../aerie/api';
import { claimSpeaker } from './audio-safe';
import { speakableTextOrEmpty, textToSend } from './read-aloud';

export type ReaderPhase = 'idle' | 'loading' | 'playing' | 'error';
export interface ReaderState { phase: ReaderPhase; messageId: string | null; error: string | null }

/**
 * The most characters of a message the phone sends for speaking: far more than the server looks at (it reads the first 100,000 and judges code fences with
 * the whole text in view), so the server's own cut decides what is spoken, as it does for the rooms. A cap below that would cut a code block in half and the
 * server would read the half it was given. This one only keeps an absurd message from being posted whole (the server takes bodies up to 10 MB).
 */
export const MAX_SENT_FOR_SPEECH = 1_000_000;
export const MAX_SENT_FOR_SPEECH = 1_000_000;

/** One plain sentence for a refused or failed request, by status. */
export function readAloudError(status: number | null): string {
  if (status === 503) return 'Reading aloud is not set up: Sanctum has no speech key for voices yet.';
  if (status === 400) return 'There is nothing in this message to read aloud.';
  if (status === 401 || status === 403) return 'You need to sign in again to read aloud.';
  if (status === 413) return 'This message is too long to read aloud.';
  return 'Reading aloud did not work. Try again.';
}

export interface PlayingAudio { play(): Promise<void>; pause(): void; onended: (() => void) | null; onerror: (() => void) | null }
export interface ReaderDeps {
  fetchSpeech(text: string, signal: AbortSignal): Promise<{ ok: boolean; status: number; blob(): Promise<Blob> }>;
  makeAudio(blob: Blob): { audio: PlayingAudio; dispose(): void };
}

export function createReader(deps: ReaderDeps) {
  let state: ReaderState = { phase: 'idle', messageId: null, error: null };
  const listeners = new Set<() => void>();
  let abort: AbortController | null = null;
  let current: { audio: PlayingAudio; dispose(): void } | null = null;
  let release: (() => void) | null = null;
  const set = (next: ReaderState) => { state = next; for (const l of listeners) l(); };

  function cleanup(): void {
    abort?.abort(); abort = null;
    if (current) { try { current.audio.pause(); } catch { /* gone */ } current.audio.onended = null; current.audio.onerror = null; current.dispose(); current = null; }
    release?.(); release = null;
  }

  function stop(): void {
    cleanup();
    if (state.phase !== 'idle') set({ phase: 'idle', messageId: null, error: null });
  }

  async function start(messageId: string, text: string): Promise<void> {
    if (state.phase !== 'idle' && state.messageId === messageId && state.phase !== 'error') { stop(); return; } // a second tap stops it
    cleanup();
    const words = text.trim().slice(0, MAX_SENT_FOR_SPEECH);
    if (!words) { set({ phase: 'error', messageId, error: readAloudError(400) }); return; }
    const mine = new AbortController();
    abort = mine;
    release = claimSpeaker(() => stop());
    // claimSpeaker may have stopped a previous holder, which reset state; set ours now.
    set({ phase: 'loading', messageId, error: null });
    try {
      const res = await deps.fetchSpeech(words, mine.signal);
      if (mine.signal.aborted) return;
      if (!res.ok) { cleanup(); set({ phase: 'error', messageId, error: readAloudError(res.status) }); return; }
      const blob = await res.blob();
      if (mine.signal.aborted) return;
      const made = deps.makeAudio(blob);
      current = made;
      made.audio.onended = () => { if (current === made) stop(); };
      made.audio.onerror = () => { if (current === made) { cleanup(); set({ phase: 'error', messageId, error: readAloudError(null) }); } };
      set({ phase: 'playing', messageId, error: null });
      await made.audio.play();
    } catch {
      if (mine.signal.aborted) return;
      cleanup();
      set({ phase: 'error', messageId, error: readAloudError(null) });
    }
  }

  return {
    get: () => state,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    start,
    stop,
    dismiss: () => { if (state.phase === 'error') set({ phase: 'idle', messageId: null, error: null }); },
  };
}

export const readAloud = createReader({
  fetchSpeech: (text, signal) => apiFetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal }),
  makeAudio: (blob) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    return { audio: audio as unknown as PlayingAudio, dispose: () => URL.revokeObjectURL(url) };
  },
});

/**
 * The speaker button of a bubble: when the message has anything to say (the phone's own cleaner decides that), the message's OWN text goes to the
 * server, which cleans it once, so the phone and the rooms speak the same words. Returns whether anything was started.
 */
export function readMessage(reader: Pick<ReturnType<typeof createReader>, 'start'>, message: { id: string; content?: string; attachmentTail?: string }): boolean {
  const content = message.content || '';
  if (!speakableTextOrEmpty(content)) return false;
  void reader.start(message.id, textToSend(content, message.attachmentTail));
  return true;
}
