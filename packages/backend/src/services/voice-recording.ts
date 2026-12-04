/**
 * One socket's voice recording: the audio held so far and the checks that decide whether a frame may join it.
 * Kept apart from ws.ts so the rules can be tested without a socket. ws.ts owns the wire; this owns the state.
 */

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
  chunks: Buffer[] = [];

  /** Begin a new recording, dropping whatever the last one held. False (and nothing changes) when the id is malformed. */
  start(id: unknown): boolean {
    if (id !== undefined && !validRecordingId(id)) return false;
    this.reset();
    this.open = true;
    this.id = id;
    return true;
  }

  /** Add a chunk if it belongs to the open recording. */
  audio(id: unknown, data: Buffer): void {
    if (!this.open || !namesOpenRecording(this.id, id)) return;
    this.chunks.push(data);
  }

  /** Close the recording and hand over its audio, or null when the stop does not name the open recording. */
  stop(id: unknown): Buffer[] | null {
    if (!this.open || !namesOpenRecording(this.id, id)) return null;
    const chunks = this.chunks;
    this.reset();
    return chunks;
  }

  /** Free everything held. */
  reset(): void {
    this.open = false;
    this.id = undefined;
    this.chunks = [];
  }
}
