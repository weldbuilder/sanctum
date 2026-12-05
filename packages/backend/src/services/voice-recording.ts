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

/**
 * Why the server ended a recording itself. The client words its own sentence from this; it never shows server text.
 * 'busy': this connection's own earlier recordings are still being turned into text and there is no room for another.
 * 'server_busy': the whole app is busy turning other recordings into text (the process limits below). 'lost': a frame named a recording this
 * connection never had (the connection dropped and came back mid-recording). 'too_fast': its frames arrived faster than the allowance.
 * 'failed': the speech provider did not turn it into text (or took too long); the audio is dropped.
 */
export type VoiceEndReason = 'idle' | 'too_long' | 'busy' | 'server_busy' | 'lost' | 'too_fast' | 'failed';

/**
 * Most audio one SOCKET may hold at any moment: the open recording plus every finished recording still waiting for, or in, transcription.
 * Twice one recording, so a person can start dictating again while the last one is being turned into text, and no more than that.
 * A recording that would pass it is ended ('busy' when the cause is the earlier recordings, 'too_long' when it is too big alone).
 */
export const SOCKET_AUDIO_BUDGET_BYTES = 2 * MAX_RECORDING_BYTES;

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

/**
 * What the whole process may hold for transcription, however many sockets there are, and counting recordings whose socket has since closed
 * (a closed socket's transcription is let finish and post, as it always was, so it must stay inside these numbers).
 * Three at once and three recordings' worth of audio: sized for a household (a few people, a few devices), not a service. It lets a person
 * dictate while another transcription runs, and a second device do the same, and no more.
 */
export const MAX_TRANSCRIPTIONS_IN_FLIGHT = 3;
export const PROCESS_AUDIO_BUDGET_BYTES = 3 * MAX_RECORDING_BYTES;

/**
 * Longest the speech provider gets for one recording. A full 24 MB upload at 1 Mbit/s up takes 192 s, which is a slow home line; 300 s
 * covers that with about 100 s over for the provider to answer. (The three-slot limit above bounds what a long wait can cost.) After it the
 * request is cancelled, the audio freed, and the client (if still there) told the recording could not be turned into text.
 */
export const VOICE_TRANSCRIBE_TIMEOUT_MS = 300_000;

/** The numbers the voice handlers read at run time. Only tests change them (a real provider timeout is too long to wait for). */
export const voiceTuning = { transcribeMs: VOICE_TRANSCRIBE_TIMEOUT_MS };

/** Audio frames of one recording that may be refused for rate (and dropped) within 60 s before the recording is ended as too fast. */
export const VOICE_REFUSED_FRAMES_TOLERATED = 5;

/** The process-wide count of transcriptions running and audio bytes held for them (running, waiting its turn on a socket). */
export class VoiceLedger {
  held = 0;
  running = 0;
  /** Take room for a finished recording, or refuse. `startsNow`: it will run at once (not wait behind its own socket's earlier one). */
  admit(bytes: number, startsNow: boolean): boolean {
    if (this.held + bytes > PROCESS_AUDIO_BUDGET_BYTES) return false;
    if (startsNow && this.running >= MAX_TRANSCRIPTIONS_IN_FLIGHT) return false;
    this.held += bytes;
    return true;
  }
}
export const voiceLedger = new VoiceLedger();

export class VoiceRecording {
  open = false;
  id: string | undefined;
  /** What the open recording is for (see VoiceMode). */
  mode: VoiceMode | undefined;
  /** The audio type the client said it recorded (kept with the recording, not with the socket). */
  mime: string | undefined;
  /** Cancels that named no open recording (a late one, or a flood): counted, never answered. */
  cancelsIgnored = 0;
  chunks: Buffer[] = [];
  /** Bytes held in `chunks`. */
  bytes = 0;
  private startedAt = 0;
  /** Admission times of the voice frames let through in the last minute: at most VOICE_FRAMES_PER_MIN, so the limit holds for ANY 60 s. */
  private refusals: number[] = [];
  private stamps: number[] = [];
  private head = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bytes of finished recordings waiting for or in transcription. */
  pendingBytes = 0;
  private inFlight = false;
  private waiting: { run: () => Promise<void>; bytes: number; id?: string } | null = null;
  /** Dictation transcriptions in flight or waiting their turn, by recording id: what a cancel from the person calls to stop them. */
  private aborts = new Map<string, () => void>();
  private disposed = false;
  /** Ids this socket has started (recent ones), and ids already answered with 'lost'. Both bounded. */
  private known: string[] = [];
  private lostSent: string[] = [];

  /** `onEnded` runs when the server ends a recording itself (never when the client stops it). */
  constructor(
    private readonly onEnded: (reason: VoiceEndReason, recordingId?: string) => void = () => {},
    private readonly ledger: VoiceLedger = voiceLedger,
  ) {}

  /**
   * Count one voice frame against this socket's allowance: at most VOICE_FRAMES_PER_MIN frames in any 60 seconds (a sliding window, so no
   * window edge doubles it). False when it is spent: the caller drops the frame. Refused frames are not counted.
   */
  allowFrame(now = Date.now()): boolean {
    if (this.stamps.length < VOICE_FRAMES_PER_MIN) { this.stamps.push(now); return true; }
    if (now - this.stamps[this.head] >= 60_000) {
      this.stamps[this.head] = now;
      this.head = (this.head + 1) % VOICE_FRAMES_PER_MIN;
      return true;
    }
    return false;
  }

  /** Begin a new recording, dropping whatever the last one held. False (and nothing changes) when the id is malformed. */
  start(id: unknown, mode?: VoiceMode, mime?: string): boolean {
    if (id !== undefined && !validRecordingId(id)) return false;
    this.reset();
    this.open = true;
    this.id = id;
    this.mode = mode;
    this.mime = mime;
    if (id !== undefined) { this.known.push(id); if (this.known.length > 32) this.known.shift(); }
    this.startedAt = Date.now();
    this.armIdle();
    return true;
  }

  /** A frame named a recording that is not open. Say so once, and only for an id this socket never had (not for one it ended or replaced). */
  private noteUnknown(id: unknown): void {
    if (!validRecordingId(id) || this.known.includes(id) || this.lostSent.includes(id)) return;
    this.lostSent.push(id);
    if (this.lostSent.length > 32) this.lostSent.shift();
    this.onEnded('lost', id);
  }

  /** Add a chunk if it belongs to the open recording. */
  audio(id: unknown, data: Buffer): void {
    if (!this.open || !namesOpenRecording(this.id, id)) { this.noteUnknown(id); return; }
    if (data.length === 0) return; // empty chunks hold nothing and keep nothing alive
    if (Date.now() - this.startedAt > VOICE_MAX_MS || this.bytes + data.length > MAX_RECORDING_BYTES || this.chunks.length >= MAX_RECORDING_CHUNKS) {
      this.end('too_long');
      return;
    }
    if (this.bytes + data.length + this.pendingBytes > SOCKET_AUDIO_BUDGET_BYTES) {
      this.end('busy');
      return;
    }
    this.chunks.push(data);
    this.bytes += data.length;
    this.armIdle();
  }

  /**
   * Close the recording and hand over its audio, or null when the stop does not name the open recording, or when another finished
   * recording is already waiting behind the one being transcribed (this one is then ended with 'busy', its audio dropped).
   * The caller gives what it got to `inTurn`.
   */
  stop(id: unknown): Buffer[] | null {
    if (!this.open || !namesOpenRecording(this.id, id)) { this.noteUnknown(id); return null; }
    if (this.chunks.length > 0 && this.inFlight && this.waiting) { this.end('busy'); return null; }
    // The whole process has room for it, or it is refused (ended 'busy', audio dropped) rather than held.
    if (this.bytes > 0 && !this.ledger.admit(this.bytes, !this.inFlight)) { this.end('server_busy'); return null; }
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

  /**
   * An audio frame for this socket was refused for rate. With a recording open, a few such frames are dropped and the recording goes on
   * (a small gap in the audio, nothing stored); past VOICE_REFUSED_FRAMES_TOLERATED in 60 s the recording is ended, with the truthful reason,
   * rather than left to go quiet and be reported as idle. 'none': nothing is open.
   */
  refusedForRate(now = Date.now()): 'ended' | 'dropped' | 'none' {
    if (!this.open) return 'none';
    this.refusals = this.refusals.filter((t) => now - t < 60_000);
    this.refusals.push(now);
    if (this.refusals.length > VOICE_REFUSED_FRAMES_TOLERATED) { this.end('too_fast'); return 'ended'; }
    return 'dropped';
  }

  /** Does a frame carrying this id (or none) belong to the recording that is open right now? */
  namesOpen(id: unknown): boolean {
    return this.open && namesOpenRecording(this.id, id);
  }

  /**
   * Run a finished recording's transcription, one at a time per socket. While one is running the next waits (room for exactly one);
   * `stop` has already refused anything beyond that. Its audio counts in `pendingBytes` until its turn is over. A job may return a
   * function to run after that, outside the slot.
   */
  inTurn(bytes: number, job: () => Promise<void | (() => Promise<void>)>, id?: string): void {
    this.pendingBytes += bytes;
    const run = async () => {
      this.ledger.running++;
      let after: void | (() => Promise<void>) = undefined;
      try { after = await job(); } catch { /* the job reports its own failures */ }
      this.pendingBytes -= bytes;
      this.ledger.running--;
      this.ledger.held -= bytes;
      this.inFlight = false;
      const next = this.waiting;
      this.waiting = null;
      if (next && !this.disposed) { this.inFlight = true; void next.run(); }
      // What the job asked to happen once its audio is no longer held (posting the text and the agent's whole turn) runs outside the slot.
      if (after) { try { await after(); } catch { /* it reports its own failures */ } }
    };
    if (!this.inFlight) { this.inFlight = true; void run(); }
    else this.waiting = { run, bytes, id };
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

  /** Remember how to stop the transcription of a finished dictation (queued or running). Returns the function that forgets it. */
  trackTranscription(id: string, abort: () => void): () => void {
    this.aborts.set(id, abort);
    return () => { if (this.aborts.get(id) === abort) this.aborts.delete(id); };
  }

  /** The person left or cancelled while their words were being turned into text: stop that transcription (true when one was there to stop). */
  abortTranscription(id: unknown): boolean {
    if (typeof id !== 'string') return false;
    const abort = this.aborts.get(id);
    if (!abort) return false;
    this.aborts.delete(id);
    abort();
    // A dictation still waiting its turn is taken out of the queue now, with its audio, so the slot is free at once (not when the one in flight ends).
    if (this.waiting?.id === id) { this.pendingBytes -= this.waiting.bytes; this.ledger.held -= this.waiting.bytes; this.waiting = null; }
    return true;
  }

  /** The socket is gone: free everything it held, including a recording waiting for its turn, and stop the timer. */
  dispose(): void {
    this.disposed = true;
    for (const abort of [...this.aborts.values()]) { try { abort(); } catch { /* it was already over */ } }
    this.aborts.clear();
    if (this.waiting) { this.pendingBytes -= this.waiting.bytes; this.ledger.held -= this.waiting.bytes; this.waiting = null; }
    this.reset();
  }

  /** Free the open recording, and stop its timer. */
  reset(): void {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    this.open = false;
    this.id = undefined;
    this.mode = undefined;
    this.mime = undefined;
    this.refusals = [];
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
export function bindVoiceRecording(ws: VoiceSocket, ledger: VoiceLedger = voiceLedger): VoiceRecording {
  const recording = new VoiceRecording((reason, recordingId) => {
    if (ws.readyState !== ws.OPEN) return;
    ws.send(JSON.stringify({ type: 'transcription_status', status: 'error', error: 'Recording ended', reason, ...(recordingId ? { recordingId } : {}) }));
  }, ledger);
  const free = () => recording.dispose();
  ws.once('close', free);
  ws.once('error', free);
  return recording;
}
