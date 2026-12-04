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
