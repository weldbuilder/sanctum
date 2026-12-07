// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: reasons, cancel, server ends.
// Browser-side microphone capture for composer dictation. MediaRecorder sends encoded chunks
// over the existing WebSocket. (The upstream voice-call parts, silence detection and a held-open line, were removed: Sanctum never runs them.)

import { send } from './socket';
import { getState, setState } from './store';
import type { VoiceReason } from '../lib/voice-lines';

export type VoiceRecordingMode = 'dictation';

let mediaRecorder: MediaRecorder | null = null;
let activeStream: MediaStream | null = null;
let activeRecordingId: string | null = null;
let pendingTranscriptionId: string | null = null;
let suppressStopFrame = false;
let captureGeneration = 0;
let startingGeneration: number | null = null;
/** Recordings thrown away here; a frame that is still on its way for one of them is not sent. Kept by id so a late event of an old recording cannot act for a new one. */
const discardedIds = new Set<string>();
/** Recordings the server ended itself (idle, too long): the recorder stops and nothing more is sent for them. */
const endedIds = new Set<string>();
function remember(set: Set<string>, id: string): void {
  set.add(id);
  if (set.size > 20) set.delete(set.values().next().value as string);
}

/** The recording (or its transcript) the screen is waiting on, if any. */
function liveRecordingId(): string | null {
  return activeRecordingId ?? pendingTranscriptionId;
}

/**
 * Does a `transcription_status` frame belong to what is on screen? A frame that names a recording must name the one in progress (or the one
 * whose words are awaited); a late notice for a recording that was cancelled, replaced or left behind is not shown. A frame with no id
 * (an older server) is taken as it always was.
 */
export function ownsRecording(id: string | undefined): boolean {
  if (id === undefined) return true;
  return id === liveRecordingId() || id === startingRecordingId;
}
let startingRecordingId: string | null = null;

function fail(reason: VoiceReason, error: string): void {
  setState({ transcription: { status: 'error', error, reason } });
}

function pickMimeType(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
    return 'audio/webm';
  }
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function makeRecordingId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `voice-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunkSize)));
  }
  return btoa(binary);
}

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

function releaseCapture(recordingId: string, stream: MediaStream, recorder: MediaRecorder): void {
  // Always release this capture's own stream, never whichever stream happens to
  // be in the global slot by the time async Blob conversion finishes. Mid-call
  // the line itself stays open; only this turn's hold on it ends.
  stopStream(stream);
  if (activeRecordingId !== recordingId) return;
  if (activeStream === stream) activeStream = null;
  if (mediaRecorder === recorder) mediaRecorder = null;
  activeRecordingId = null;
  suppressStopFrame = false;
}

/** Tell the server to throw a recording away. Nothing is said back for it, and nothing reaches the speech service. */
export function discardOnServer(recordingId: string): void {
  remember(discardedIds, recordingId);
  send({ type: 'voice_cancel', recordingId });
}

/**
 * How long the phone waits for the words of a finished recording: a little longer than the server's own limit on a transcription (300 s), so the server's
 * answer, whatever it is, always comes first when the line is alive. After this the words are given up on, with a sentence, and the next tap records.
 */
export const PROCESSING_TIMEOUT_MS = 320_000;

function stopSpecificRecording(recorder: MediaRecorder, recordingId: string): void {
  if (activeRecordingId !== recordingId || recorder.state === 'inactive') return;
  setState({ transcription: { status: 'processing', recordingId } });
  // The wait for the words has an end: a line that dies, or a server that never answers, must not leave the spinner up for good.
  setTimeout(() => { if (liveRecordingId() === recordingId && getState().transcription.status === 'processing') processingLost(); }, PROCESSING_TIMEOUT_MS);
  recorder.stop();
}

export async function startVoiceRecording(mode: VoiceRecordingMode = 'dictation'): Promise<string> {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') return activeRecordingId || '';
  if (activeRecordingId) {
    // The recorder has stopped but its final MediaRecorder blob is still
    // converting. Refuse a handoff until that capture releases instead of
    // letting old audio bleed into a new recording.
    throw new Error('The previous microphone turn is still closing');
  }
  if (startingGeneration !== null) return '';

  // Nothing is recorded for a line that cannot carry it: the mic does not open.
  if (getState().connectionState !== 'connected') {
    fail('offline', 'You are offline, so voice typing can\'t start.');
    return '';
  }

  const generation = ++captureGeneration;
  startingGeneration = generation;
  startingRecordingId = null;

  setState({ transcription: { status: 'recording' } });

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (err) {
    if (startingGeneration === generation) startingGeneration = null;
    if (generation !== captureGeneration) return '';
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') fail('mic_blocked', 'Microphone permission denied');
    else if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError') fail('no_mic', 'Could not access microphone');
    else fail('start_failed', 'Could not access microphone');
    throw err;
  }

  if (generation !== captureGeneration) {
    stopStream(stream);
    if (startingGeneration === generation) startingGeneration = null;
    return '';
  }
  if (startingGeneration === generation) startingGeneration = null;
  activeStream = stream;

  const mimeType = pickMimeType();
  const recordingId = makeRecordingId();
  activeRecordingId = recordingId;
  startingRecordingId = recordingId;
  pendingTranscriptionId = null;
  suppressStopFrame = false;
  setState({ transcription: { status: 'recording', recordingId } });

  try {
    mediaRecorder = mimeType
      ? new MediaRecorder(activeStream, { mimeType })
      : new MediaRecorder(activeStream);
  } catch (err) {
    stopStream(activeStream);
    activeStream = null;
    activeRecordingId = null;
    fail('start_failed', 'Could not start microphone recording');
    throw err;
  }

  const captureStream = stream;
  const captureRecorder = mediaRecorder;
  const pendingChunkSends = new Set<Promise<void>>();
  let chunkSendChain: Promise<void> = Promise.resolve();
  const actualMimeType = captureRecorder.mimeType || mimeType || 'audio/webm';

  captureRecorder.addEventListener('dataavailable', (event) => {
    if (!event.data || event.data.size === 0) return;
    if (discardedIds.has(recordingId) || endedIds.has(recordingId)) return; // thrown away, or ended by the server: nothing more goes for it
    // Short EVI chunks must retain recorder order. ArrayBuffer conversion is
    // asynchronous, so serialize the sends instead of trusting completion
    // order when several 100ms blobs are in flight at once.
    const task = chunkSendChain
      .then(() => blobToBase64(event.data))
      .then((data) => send({ type: 'voice_audio', data, recordingId }))
      .catch(() => {
        /* one broken chunk should not tear down the microphone */
      });
    chunkSendChain = task;
    pendingChunkSends.add(task);
    void task.finally(() => {
      pendingChunkSends.delete(task);
    });
  });

  captureRecorder.addEventListener('stop', () => {
    pendingTranscriptionId = recordingId;
    const pending = Array.from(pendingChunkSends);
    void Promise.allSettled(pending).then(() => {
      const cancelled = suppressStopFrame || discardedIds.has(recordingId);
      if (endedIds.has(recordingId)) {
        // The server ended it and has already dropped the audio: no stop, no cancel.
        pendingTranscriptionId = null;
      } else if (cancelled) {
        if (!discardedIds.has(recordingId)) discardOnServer(recordingId);
        pendingTranscriptionId = null;
      } else {
        send({ type: 'voice_stop', recordingId });
        pendingTranscriptionId = recordingId;
      }
      releaseCapture(recordingId, captureStream, captureRecorder);
    });
  });

  captureRecorder.addEventListener('error', () => {
    suppressStopFrame = true;
    discardOnServer(recordingId);
    fail('start_failed', 'Microphone recording failed');
  });

  try {
    captureRecorder.start(1000);
  } catch (err) {
    releaseCapture(recordingId, captureStream, captureRecorder);
    fail('start_failed', 'Could not start microphone recording');
    throw err;
  }
  // Start the backend turn only after MediaRecorder has accepted the stream.
  // dataavailable cannot fire until a later task, so the header still follows
  // this control frame.
  send({
    type: 'voice_start',
    mimeType: actualMimeType,
    mode,
    recordingId,
  });
  return recordingId;
}

export function stopVoiceRecording(): void {
  // A tap while the microphone is still being asked for is a cancel of that start (never a second start, never nothing): the mic that arrives is handed back.
  if (!mediaRecorder || !activeRecordingId) { if (startingGeneration !== null) cancelVoiceRecording(); return; }
  stopSpecificRecording(mediaRecorder, activeRecordingId);
}

export function cancelVoiceRecording(): void {
  captureGeneration += 1; // a microphone still being asked for is handed back the moment it arrives
  startingGeneration = null;
  const recordingId = liveRecordingId();
  suppressStopFrame = true;
  // Tell the server at once and stop sending: nothing of this recording reaches the speech service.
  if (recordingId && !discardedIds.has(recordingId)) discardOnServer(recordingId);
  pendingTranscriptionId = null;
  startingRecordingId = null;
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch { /* already stopped */ }
  }
  // The tracks end now, whatever is still being read.
  stopStream(activeStream);
  activeStream = null;
  activeRecordingId = null;
  mediaRecorder = null;
  setState({ transcription: { status: 'idle' } });
}

/**
 * The server ended the recording itself (no sound for a while, too long) and has dropped its audio. The recorder stops, the microphone is
 * released, nothing more is sent for it, and the screen shows its own sentence. A notice for any other recording is ignored.
 */
/** Is this the recording being made right now (its microphone open, its audio going out)? */
export function isRecordingInProgress(recordingId: string | undefined): boolean {
  if (getState().transcription.status !== 'recording') return false;
  // A frame that names no recording is about the one in progress (an older server names none).
  return recordingId === undefined || recordingId === activeRecordingId || recordingId === startingRecordingId;
}

export function serverEndedRecording(recordingId: string | undefined, reason: VoiceReason): void {
  if (!ownsRecording(recordingId)) return;
  const ending = recordingId ?? liveRecordingId();
  if (ending) remember(endedIds, ending);
  suppressStopFrame = true;
  captureGeneration += 1;
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch { /* already stopped */ }
  }
  stopStream(activeStream);
  activeStream = null;
  activeRecordingId = null;
  mediaRecorder = null;
  pendingTranscriptionId = null;
  startingRecordingId = null;
  fail(reason, reason === 'idle' ? 'The recording stopped because no sound was arriving.' : 'The recording ended.');
}

/** The connection dropped while recording: the recording cannot reach the server, so it is let go and the person is told so. */
export function connectionLostWhileRecording(): void {
  if (!activeRecordingId && !pendingTranscriptionId) return;
  const id = liveRecordingId();
  suppressStopFrame = true;
  captureGeneration += 1;
  if (id) remember(discardedIds, id); // the socket is gone: nothing can be sent, and nothing more is tried
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch { /* already stopped */ }
  }
  stopStream(activeStream);
  activeStream = null;
  activeRecordingId = null;
  mediaRecorder = null;
  pendingTranscriptionId = null;
  startingRecordingId = null;
  fail('connection', 'The connection dropped.');
}

/**
 * The words are not coming: the connection dropped while they were being turned into text (or the liveness watch gave the line up, or the wait ran out).
 * Whatever the recorder still holds is let go (the microphone included, even if the last chunks were still being sent), the pending recording is
 * forgotten so a late answer is not shown, and the screen says the words were lost. The next tap records.
 */
export function processingLost(): void {
  if (getState().transcription.status !== 'processing') return;
  const id = liveRecordingId();
  if (id) remember(discardedIds, id);
  suppressStopFrame = true;
  if (mediaRecorder && mediaRecorder.state !== 'inactive') { try { mediaRecorder.stop(); } catch { /* already stopped */ } }
  stopStream(activeStream);
  activeStream = null;
  activeRecordingId = null;
  mediaRecorder = null;
  pendingTranscriptionId = null;
  startingRecordingId = null;
  fail('words_lost', 'Your words were lost.');
}

export function clearTranscription(): void {
  pendingTranscriptionId = null;
  startingRecordingId = null;
  setState({ transcription: { status: 'idle' } });
}

export function isRecordingSupported(): boolean {
  return (
    typeof navigator !== 'undefined'
    && !!navigator.mediaDevices
    && typeof navigator.mediaDevices.getUserMedia === 'function'
    && typeof MediaRecorder !== 'undefined'
  );
}

export function isVoiceRecording(): boolean {
  return !!mediaRecorder && mediaRecorder.state === 'recording';
}
