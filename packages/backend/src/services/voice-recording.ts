/**
 * One socket's voice recording: the audio held so far and the checks that decide whether a frame may join it.
 * Kept apart from ws.ts so the rules can be tested without a socket. ws.ts owns the wire; this owns the state.
 */

/** A recording that gets no audio chunk for this long is dropped and its audio freed. */
export const VOICE_IDLE_MS = 60_000;

/**
 * Most audio one recording may hold, in bytes (24 MB, about 25 minutes of browser opus at the usual rates). Past it the recording is ended
 * and its audio is DROPPED, not transcribed: posting the first part of a longer message as if it were the whole would say something the
 * person did not finish saying. The client tells them plainly that the recording was too long.
 */
export const MAX_RECORDING_BYTES = 24_000_000;

/** Most chunks one recording may hold. Bounds the per-chunk bookkeeping, which the byte limit alone does not. */
export const MAX_RECORDING_CHUNKS = 10_000;

/** Longest a recording may run, checked when a chunk arrives. Past it the recording is ended and dropped like one that is too big. */
export const VOICE_MAX_MS = 30 * 60_000;

/**
 * Voice frames (start, audio, stop) one socket may send per minute. 600 is 10 a second: room for the 4 a second a browser sends, with
 * headroom for a faster recorder. It belongs to the socket, not to a recording, and a new voice_start does not reset it, otherwise
 * starting over would be a way round it. Empty audio frames count too.
 */
export const VOICE_FRAMES_PER_MIN = 600;

/** Why the server ended a recording itself. The client words its own sentence from this; it never shows server text. */
export type VoiceEndReason = 'idle' | 'too_long';

/**
 * What a recording is for. `dictation`: the transcript goes back to the socket that recorded it and nothing else happens (it is not sent to the
 * companion and not stored). No mode: the transcript is posted to the companion as a message, as it always was.
 */
export type VoiceMode = 'dictation';

/** The mode a client may name on `voice_start`: only `dictation` is known, anything else means the old behaviour. */
export function voiceModeOf(given: unknown): VoiceMode | undefined {
  return given === 'dictation' ? 'dictation' : undefined;
}

/** The ids a client may give a recording: short, plain, no spaces. One definition, used for start, audio and stop. */
export function validRecordingId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

/**
 * Does a frame belong to the recording that is open? A frame that carries no id always does (older clients).
 * A frame that carries an id must carry the open recording's id, and be well formed.
 */
export function namesOpenRecording(openId: string | undefined, given: unknown): boolean {
  if (given === undefined) return true;
  if (!validRecordingId(given)) return false;
  return openId === given;
}

export class VoiceRecording {
  open = false;
  id: string | undefined;
  /** What the open recording is for (see VoiceMode). */
  mode: VoiceMode | undefined;
  chunks: Buffer[] = [];
  /** Bytes held in `chunks`. */
  bytes = 0;
  private startedAt = 0;
  private frames = 0;
  private frameWindowStart = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  /** `onEnded` runs when the server ends a recording itself (never when the client stops it). */
  constructor(private readonly onEnded: (reason: VoiceEndReason, id: string | undefined) => void = () => {}) {}

  /**
   * Count one voice frame against this socket's allowance. False when the allowance for the minute is spent: the caller drops the frame.
   * Nothing but the passing of the minute gives frames back.
   */
  allowFrame(now = Date.now()): boolean {
    if (now - this.frameWindowStart >= 60_000) { this.frameWindowStart = now; this.frames = 0; }
    this.frames++;
    return this.frames <= VOICE_FRAMES_PER_MIN;
  }

  /** Begin a new recording, dropping whatever the last one held. False (and nothing changes) when the id is malformed. */
  start(id: unknown, mode?: VoiceMode): boolean {
    if (id !== undefined && !validRecordingId(id)) return false;
    this.reset();
    this.open = true;
    this.id = id;
    this.mode = mode;
    this.startedAt = Date.now();
    this.armIdle();
    return true;
  }

  /** Add a chunk if it belongs to the open recording. */
  audio(id: unknown, data: Buffer): void {
    if (!this.open || !namesOpenRecording(this.id, id)) return;
    if (data.length === 0) return; // empty chunks hold nothing and keep nothing alive
    if (Date.now() - this.startedAt > VOICE_MAX_MS || this.bytes + data.length > MAX_RECORDING_BYTES || this.chunks.length >= MAX_RECORDING_CHUNKS) {
      this.end('too_long');
      return;
    }
    this.chunks.push(data);
    this.bytes += data.length;
    this.armIdle();
  }

  /** Close the recording and hand over its audio, or null when the stop does not name the open recording. */
  stop(id: unknown): Buffer[] | null {
    if (!this.open || !namesOpenRecording(this.id, id)) return null;
    const chunks = this.chunks;
    this.reset();
    return chunks;
  }

  /**
   * The client throws the open recording away (it was cancelled, or the person left). Everything held is freed and nothing is said back: the
   * client asked for it, and a notice now would reach a screen that has moved on. False, and nothing changes, when the cancel does not name
   * the open recording (a late one for a recording already replaced) or nothing is open.
   */
  cancel(id: unknown): boolean {
    if (!this.open || !namesOpenRecording(this.id, id)) return false;
    this.reset();
    return true;
  }

  private armIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.end('idle'), VOICE_IDLE_MS);
    this.idleTimer.unref?.();
  }

  /** The server ends the recording: everything held is freed, then the client is told why. */
  private end(reason: VoiceEndReason): void {
    const id = this.id;
    this.reset();
    this.onEnded(reason, id);
  }

  /** Free everything held, and stop the timer. */
  reset(): void {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    this.open = false;
    this.id = undefined;
    this.mode = undefined;
    this.chunks = [];
    this.bytes = 0;
  }
}

/** The part of a socket the recording needs: somewhere to send, and its own close and error events. */
export interface VoiceSocket {
  readyState: number;
  OPEN: number;
  send(data: string): void;
  once(event: 'close' | 'error', listener: () => void): unknown;
}

/**
 * Make the recording for one socket. When the server ends it, the client gets a `transcription_status` error carrying the machine-readable
 * `reason` (the client words its own sentence; the text here is never shown). When the socket closes or errors, everything it held,
 * and its timer, is freed.
 */
export function bindVoiceRecording(ws: VoiceSocket): VoiceRecording {
  const recording = new VoiceRecording((reason, id) => {
    if (ws.readyState !== ws.OPEN) return;
    ws.send(JSON.stringify({ type: 'transcription_status', status: 'error', error: 'Recording ended', reason, ...(id !== undefined && { recordingId: id }) }));
  });
  const free = () => recording.reset();
  ws.once('close', free);
  ws.once('error', free);
  return recording;
}
