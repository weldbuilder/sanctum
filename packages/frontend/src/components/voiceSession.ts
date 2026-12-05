/**
 * One voice recording as the browser sees it, apart from React and from the MediaRecorder, so its timing can be tested.
 *
 * Rules it keeps:
 *   - A chunk whose bytes cannot be read within CHUNK_READ_MS is given up on, and never holds up the stop.
 *   - Stopping waits at most STOP_WAIT_MS in all for chunks still being read, then sends `voice_stop`.
 *   - `voice_stop` goes out once per recording, whatever mix of tap, unmount, error, timeout or server end happens.
 *   - The microphone is released when the recording ends for any reason.
 *   - Every frame carries the recording's id, so the server can tell a late frame of an abandoned recording from the open one.
 */
import type { ClientMessage } from '@sanctum/shared';

export const CHUNK_READ_MS = 3000;
export const STOP_WAIT_MS = 3000;

/** The id of the recording this tab started most recently. A server message that names an older one is about a recording the person has left behind. */
let latestRecordingId: string | null = null;

/** True for a transcription_status that names a recording other than the latest one this tab started: it must not touch the current state. */
export function isStaleVoiceStatus(m: { recordingId?: string }): boolean {
  return !!m.recordingId && m.recordingId !== latestRecordingId;
}

export function newRecordingId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export interface VoiceSessionDeps {
  send: (msg: ClientMessage) => void;
  /** Blob to base64 (no data-URL prefix); null for a chunk with nothing in it. May reject or never settle. */
  readChunk: (blob: Blob) => Promise<string | null>;
  /** Ask the MediaRecorder to stop. It then delivers the last chunk and fires its `stop` event (which may never come). */
  stopRecorder: () => void;
  /** Stop the microphone tracks. Called more than once is fine. */
  releaseMic: () => void;
}

export class VoiceSession {
  readonly id: string;
  /** A chunk read was given up on (it took longer than CHUNK_READ_MS or failed). */
  gaveUp = false;
  stopSent = false;
  finished = false;
  serverEnded = false;
  private stopping = false;
  private recorderDone = false;
  private pending = 0;
  private deadline: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: VoiceSessionDeps, id: string = newRecordingId()) {
    this.id = id;
    latestRecordingId = id;
  }

  begin(): void {
    this.deps.send({ type: 'voice_start', recordingId: this.id });
  }

  /** A chunk came from the recorder: read it, with a time limit, and send it when it is ready. */
  chunk(blob: Blob): void {
    if (this.finished || this.serverEnded) return;
    this.pending++;
    let settled = false;
    const settle = (b64: string | null, gaveUp: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (gaveUp) this.gaveUp = true;
      this.pending--;
      if (b64 && !this.finished && !this.serverEnded) this.deps.send({ type: 'voice_audio', data: b64, recordingId: this.id });
      this.maybeFinish();
    };
    const timer = setTimeout(() => settle(null, true), CHUNK_READ_MS);
    this.deps.readChunk(blob).then((b64) => settle(b64, false), () => settle(null, true));
  }

  /** The person tapped stop, or the screen is going away, or the recorder reported an error. */
  requestStop(): void {
    if (this.stopping || this.finished) return;
    this.armDeadline();
    try { this.deps.stopRecorder(); } catch { /* an already stopped recorder is fine */ }
    this.maybeFinish();
  }

  /** The recorder's own `stop` event. */
  recorderStopped(): void {
    this.recorderDone = true;
    this.armDeadline();
    this.maybeFinish();
  }

  /** The server ended the recording (idle, too long): nothing more to send, not even a stop. Release everything. */
  serverEndedRecording(): void {
    if (this.finished) return;
    this.serverEnded = true;
    try { this.deps.stopRecorder(); } catch { /* as above */ }
    this.finish();
  }

  private armDeadline(): void {
    if (this.stopping) return;
    this.stopping = true;
    this.deadline = setTimeout(() => this.finish(), STOP_WAIT_MS);
  }

  private maybeFinish(): void {
    if (this.stopping && this.recorderDone && this.pending === 0) this.finish();
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    if (this.deadline) { clearTimeout(this.deadline); this.deadline = null; }
    if (!this.stopSent && !this.serverEnded) {
      this.stopSent = true;
      this.deps.send({ type: 'voice_stop', recordingId: this.id });
    }
    try { this.deps.releaseMic(); } catch { /* tracks already gone */ }
  }
}

/** Blob to base64, for real. Rejects if the reader fails. */
export function readBlobBase64(blob: Blob): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (reader.error) { reject(reader.error); return; }
      const b64 = String(reader.result ?? '').split(',')[1];
      resolve(b64 || null);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * The tap guard: while one tap's work (asking for the microphone, starting or stopping) is under way, a second tap does nothing.
 * It is released in a `finally`, so a throw, a refusal or an early return can never leave the mic button dead.
 */
export class TapGuard {
  busy = false;
  async run(work: () => Promise<void> | void): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    try {
      await work();
      return true;
    } finally {
      this.busy = false;
    }
  }
}

/** Stop every track of a stream. Safe to call twice. */
export function stopTracks(stream: { getTracks: () => { stop: () => void }[] }): void {
  for (const t of stream.getTracks()) { try { t.stop(); } catch { /* already stopped */ } }
}

/**
 * Hand a freshly opened microphone to `setup`. If `setup` throws, or says the screen is gone (returns false), the tracks are stopped
 * here, so the mic indicator never stays lit for a recording that did not start.
 */
export async function withMic<S extends { getTracks: () => { stop: () => void }[] }>(
  open: () => Promise<S>,
  setup: (stream: S) => boolean | void,
): Promise<boolean> {
  const stream = await open();
  try {
    const ok = setup(stream);
    if (ok === false) { stopTracks(stream); return false; }
    return true;
  } catch (err) {
    stopTracks(stream);
    throw err;
  }
}

// ─── What the person is told when the server ends a recording ───────────────

export type VoiceEndReason = 'idle' | 'too_long' | 'busy' | 'server_busy' | 'lost' | 'too_fast' | 'failed';

/** Plain, kind sentences by reason. The server's own wording and any provider text are never shown. */
export function voiceEndedNotice(reason: VoiceEndReason | null | undefined): string | null {
  if (reason === 'idle') return 'The recording stopped because no sound was arriving. Tap the mic to try again.';
  if (reason === 'too_long') return 'That recording reached the length limit, so it was stopped.';
  if (reason === 'busy') return 'Your earlier recordings are still being turned into text. Tap the mic to try again in a moment.';
  if (reason === 'server_busy') return 'Sanctum is busy turning other recordings into text. Tap the mic to try again in a moment.';
  if (reason === 'too_fast') return 'That recording was arriving faster than it could be taken in, so it was stopped. Tap the mic to try again.';
  if (reason === 'failed') return 'That recording could not be turned into text. Tap the mic to try again.';
  if (reason === 'lost') return 'The connection dropped during that recording, so it was lost. Tap the mic to try again.';
  return null;
}

export interface TranscriptionView {
  status: 'idle' | 'processing' | 'complete' | 'error';
  text: string | null;
  error: string | null;
  reason: VoiceEndReason | null;
}

/** The store's view of a `transcription_status` message. A `reason` is kept only when it is one we have a sentence for. */
export function transcriptionFromStatus(m: { status: 'processing' | 'complete' | 'error'; text?: string; error?: string; reason?: string; recordingId?: string }): TranscriptionView {
  if (m.status === 'processing') return { status: 'processing', text: null, error: null, reason: null };
  if (m.status === 'complete') return { status: 'complete', text: m.text ?? null, error: null, reason: null };
  const reason = m.reason === 'idle' || m.reason === 'too_long' || m.reason === 'busy' || m.reason === 'server_busy' || m.reason === 'lost' || m.reason === 'too_fast' || m.reason === 'failed' ? m.reason : null;
  return { status: 'error', text: null, error: m.error ?? 'Transcription failed', reason };
}
