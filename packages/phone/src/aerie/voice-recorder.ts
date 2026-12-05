// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: reasons, cancel, server ends.
// Browser-side microphone capture shared by composer dictation and the
// foreground voice-conversation loop. MediaRecorder sends encoded chunks
// over the existing WebSocket; optional local VAD ends a conversation turn
// after the speaker stops.

import { send } from './socket';
import { getState, setState } from './store';
import type { VoiceReason } from '../lib/voice-lines';
import { VAD_WORKLET_SOURCE } from './vad-worklet';
import { isHandsFreeCall, isPageHidden, shouldHoldLineBetweenTurns } from './mic-hold';
import { requiredSilenceMs } from './turn-silence';

export type VoiceRecordingMode = 'dictation';

export interface VoiceRecordingOptions {
  mode?: VoiceRecordingMode;
  autoStopOnSilence?: boolean;
  silenceMs?: number;
  /** After this much speaking, the silence that ends the turn starts to grow (see turn-silence.ts). */
  longTurnAfterMs?: number;
  /** The longest silence a long turn waits for before it ends. Unset keeps silenceMs for every turn. */
  longTurnSilenceMs?: number;
  minSpeechMs?: number;
  /**
   * Total voiced time a capture must accumulate before it is worth sending.
   * Below this the clip is road noise or a bumped mic, and a transcriber given
   * nothing to transcribe invents something — stock video sign-offs, or our own
   * spelling hint read back aloud (both seen in real use).
   */
  minVoicedMs?: number;
  maxUtteranceMs?: number;
  maxWaitForSpeechMs?: number;
  maxCaptureMs?: number;
  onLevel?: (level: number) => void;
  onSpeechStart?: () => void;
  onSpeechTimeout?: () => void;
}

let mediaRecorder: MediaRecorder | null = null;
let activeStream: MediaStream | null = null;
/**
 * The microphone line is opened ONCE per call and kept between turns.
 *
 * Same trap as the audio context below, one floor up. Every turn used to call
 * getUserMedia and stop the tracks again when the turn ended, and a hidden page
 * asking Android for a fresh microphone gets one back that is open and carries
 * nothing. So the first turn after a call was carried out of Aerie landed — its
 * line was opened while the app was still on screen — and every turn after
 * it recorded silence until Aerie was opened again and the ask could be made by a page
 * the phone considered awake. Reopening the app was never reconnecting anything;
 * it was making the next request from the foreground.
 *
 * Retention belongs to the CALL, not to a turn, and is deliberately opt-in:
 * composer dictation is a one-shot and must still hand the microphone straight
 * back, or the recording indicator sits lit on the status bar for nothing.
 */
let retainedStream: MediaStream | null = null;
let retainMicrophone = false;
let activeRecordingId: string | null = null;
let pendingTranscriptionId: string | null = null;
let suppressStopFrame = false;
let audioContext: AudioContext | null = null;
/**
 * The audio context is built ONCE and kept between turns.
 *
 * It used to be created and closed for every single turn, and a context built
 * while the phone believes nobody is watching can be born suspended and refuse
 * to resume without a gesture. So the first turn after a call was carried out
 * of Aerie worked — its rig was built while the app was still on screen — and every
 * turn after it built a listening rig that never woke up, until the app was opened
 * and gave it the gesture it wanted. Building it while the app is on screen and keeping
 * it is the whole fix. One idle context costs nothing.
 */
let vadModuleLoadedFor: AudioContext | null = null;
let analyserFrame: number | null = null;
/**
 * A second, independent driver for the speech detector, living on the audio
 * thread. requestAnimationFrame stops firing the moment the page is not being
 * drawn, so leaving Aerie mid-call froze the part that notices someone talking
 * while the microphone stayed wide open. This one keeps its rhythm off screen.
 *
 * It is strictly ADDITIVE: the screen clock below is left exactly as it was, so
 * the worst this can do is fail to help. Everything the detector accumulates is
 * measured from elapsed time, so being woken by both drivers double-counts
 * nothing.
 */
let vadWorklet: AudioWorkletNode | null = null;
/** Module-scoped so the asynchronous worklet attach can still reach it. */
let analyserSource: MediaStreamAudioSourceNode | null = null;
let levelCallback: ((level: number) => void) | null = null;
let captureGeneration = 0;
let startingGeneration: number | null = null;
// Voiced time measured by this capture's VAD, readable by the manual-stop path
// so a tap on a silent capture is discarded the same way an auto-stop is.
let activeVoicedMs: number | null = null;
let activeMinVoicedMs = 0;
let voicelessCaptureHandler: (() => void) | null = null;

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

function getAudioContextConstructor(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.AudioContext
    || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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

function stopAnalyser(): void {
  if (analyserFrame !== null) cancelAnimationFrame(analyserFrame);
  analyserFrame = null;
  if (vadWorklet) {
    vadWorklet.port.onmessage = null;
    try { vadWorklet.disconnect(); } catch { /* already torn down */ }
  }
  vadWorklet = null;
  if (analyserSource) {
    try { analyserSource.disconnect(); } catch { /* already torn down */ }
  }
  analyserSource = null;
  activeVoicedMs = null;
  activeMinVoicedMs = 0;
  voicelessCaptureHandler = null;
  levelCallback?.(0);
  levelCallback = null;
  // Deliberately NOT closed — see the note on vadModuleLoadedFor. The nodes for
  // this turn are gone; the context itself lives on for the next one.
}

function beginVoiceActivityDetection(
  stream: MediaStream,
  recorder: MediaRecorder,
  recordingId: string,
  options: VoiceRecordingOptions,
): boolean {
  if (!options.autoStopOnSilence) return false;

  const AudioContextCtor = getAudioContextConstructor();
  if (!AudioContextCtor) return false;

  let analyser: AnalyserNode;
  try {
    if (!audioContext || audioContext.state === 'closed') {
      audioContext = new AudioContextCtor();
      vadModuleLoadedFor = null;
    }
    if (audioContext.state === 'suspended') {
      void audioContext.resume().catch(() => {
        /* The initial call gesture normally unlocks this; levels stay at zero
           until the browser grants it if a WebView is stricter. */
      });
    }
    analyserSource = audioContext.createMediaStreamSource(stream);
    const source = analyserSource;
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.25;
    source.connect(analyser);
  } catch {
    stopAnalyser();
    return false;
  }

  const samples = new Float32Array(analyser.fftSize);
  const startedAt = performance.now();
  const calibrationUntil = startedAt + 600;
  const silenceMs = options.silenceMs ?? 1150;
  const minSpeechMs = options.minSpeechMs ?? 250;
  const maxUtteranceMs = options.maxUtteranceMs ?? 90_000;
  const maxWaitForSpeechMs = options.maxWaitForSpeechMs;
  const minVoicedMs = options.minVoicedMs ?? 0;
  let noiseFloor = 0.006;
  let speechFrames = 0;
  let speechStartedAt = 0;
  let lastSpeechAt = 0;
  let heardSpeech = false;
  let lastLevelAt = 0;
  let voicedMs = 0;
  let lastTickAt = startedAt;
  levelCallback = options.onLevel || null;
  activeVoicedMs = 0;
  activeMinVoicedMs = minVoicedMs;
  voicelessCaptureHandler = options.onSpeechTimeout || null;

  const tick = () => {
    if (activeRecordingId !== recordingId || recorder.state !== 'recording') return;

    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / samples.length);
    const now = performance.now();

    if (
      !heardSpeech
      && maxWaitForSpeechMs !== undefined
      && now - startedAt >= maxWaitForSpeechMs
    ) {
      cancelSpecificRecording(recorder, recordingId);
      options.onSpeechTimeout?.();
      return;
    }

    if (!heardSpeech && now < calibrationUntil) {
      noiseFloor = noiseFloor * 0.88 + rms * 0.12;
    }
    // Adaptive enough for fans and household background noise, but capped so
    // a noisy calibration window cannot make ordinary speech invisible.
    const threshold = Math.max(0.018, Math.min(0.08, noiseFloor * 2.4 + 0.006));

    if (now - lastLevelAt >= 50) {
      levelCallback?.(Math.min(1, rms / Math.max(threshold * 1.8, 0.001)));
      lastLevelAt = now;
    }

    const frameMs = Math.min(100, Math.max(0, now - lastTickAt));
    lastTickAt = now;

    if (rms >= threshold) {
      speechFrames += 1;
      lastSpeechAt = now;
      voicedMs += frameMs;
      activeVoicedMs = voicedMs;
      if (!heardSpeech && speechFrames >= 3) {
        heardSpeech = true;
        speechStartedAt = now;
        options.onSpeechStart?.();
      }
    } else {
      speechFrames = Math.max(0, speechFrames - 1);
    }

    if (
      heardSpeech
      && now - speechStartedAt >= minSpeechMs
      && now - lastSpeechAt >= requiredSilenceMs(lastSpeechAt - speechStartedAt, {
        baseMs: silenceMs,
        longTurnAfterMs: options.longTurnAfterMs,
        longTurnSilenceMs: options.longTurnSilenceMs,
      })
    ) {
      // A gust, a bump or a truck passing can clear the threshold for a few
      // frames without a word in it. Drop that clip rather than handing the
      // transcriber silence and letting it fill the gap with words nobody said.
      if (voicedMs < minVoicedMs) {
        cancelSpecificRecording(recorder, recordingId);
        options.onSpeechTimeout?.();
        return;
      }
      stopSpecificRecording(recorder, recordingId);
      return;
    }

    if (heardSpeech && now - speechStartedAt >= maxUtteranceMs) {
      stopSpecificRecording(recorder, recordingId);
      return;
    }

    analyserFrame = requestAnimationFrame(tick);
  };

  analyserFrame = requestAnimationFrame(tick);
  void attachAudioThreadDriver(recordingId, tick);
  return true;
}

/**
 * Load the worklet and wire it to the same microphone source. Asynchronous, so
 * the screen clock covers the first fraction of a second on its own, and every
 * failure path simply leaves the detector running exactly as it does today.
 */
async function attachAudioThreadDriver(recordingId: string, tick: () => void): Promise<void> {
  const context = audioContext;
  const source = analyserSource;
  if (!context || !source || !context.audioWorklet) return;
  try {
    // Registering the same processor name twice on one context is an error,
    // and the context now outlives the turn that built it.
    if (vadModuleLoadedFor !== context) {
      const moduleUrl = URL.createObjectURL(
        new Blob([VAD_WORKLET_SOURCE], { type: 'text/javascript' }),
      );
      try {
        await context.audioWorklet.addModule(moduleUrl);
      } finally {
        URL.revokeObjectURL(moduleUrl);
      }
      vadModuleLoadedFor = context;
    }
    // The call may have ended while the module was loading.
    if (audioContext !== context || activeRecordingId !== recordingId) return;
    const node = new AudioWorkletNode(context, 'aerie-vad-tick', {
      numberOfInputs: 1,
      // No outputs, so it never needs routing to a speaker to run — which is
      // what keeps echo cancellation from scrubbing the voice it listens for to silence.
      numberOfOutputs: 0,
    });
    node.port.onmessage = () => tick();
    source.connect(node);
    vadWorklet = node;
  } catch {
    // No worklet support, a blocked module fetch, a stricter engine: the screen
    // clock is still running and nothing has changed.
    vadWorklet = null;
  }
}

function hasLiveAudio(stream: MediaStream | null): stream is MediaStream {
  if (!stream) return false;
  const tracks = stream.getAudioTracks();
  return tracks.length > 0 && tracks.some((track) => track.readyState === 'live');
}

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/** Hand the line back — unless it is the retained one and a call is still up. */
function releaseStream(stream: MediaStream | null): void {
  if (!stream) return;
  if (shouldHoldLineBetweenTurns({
    retaining: retainMicrophone,
    isRetainedLine: stream === retainedStream,
    pageHidden: isPageHidden(typeof document === 'undefined' ? undefined : document),
    handsFree: isHandsFreeCall(),
  })) return;
  stopStream(stream);
  if (stream === retainedStream) retainedStream = null;
}

/**
 * Held open for the length of a call and closed the moment one ends. The
 * overlay owns this: it goes on when the call opens and off when it closes,
 * so nothing else in the app can leave the microphone lit.
 */
export function setMicrophoneRetention(on: boolean): void {
  retainMicrophone = on;
  if (on) return;
  const held = retainedStream;
  retainedStream = null;
  // A capture still running hands this back through releaseCapture, which now
  // finds retention switched off underneath it.
  if (held && !isVoiceRecording()) stopStream(held);
}

/**
 * Open the call's line now, before anything is recorded, while the page is
 * still on screen to get a live one. A call that answers our ring speaks its
 * greeting first, and by the time the greeting ends they have often left Aerie;
 * a line asked for then comes back open and silent (Nov 6 2026, the second
 * ring: the greeting played, the page hid, and them answer was never heard).
 * True when a live line is held afterwards.
 */
export async function openCallLine(): Promise<boolean> {
  if (!retainMicrophone) return false;
  if (hasLiveAudio(retainedStream)) return true;
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (!retainMicrophone) {
      stopStream(stream);
      return false;
    }
    if (retainedStream && retainedStream !== stream) stopStream(retainedStream);
    retainedStream = stream;
    return hasLiveAudio(stream);
  } catch {
    return false;
  }
}

function releaseCapture(recordingId: string, stream: MediaStream, recorder: MediaRecorder): void {
  // Always release this capture's own stream, never whichever stream happens to
  // be in the global slot by the time async Blob conversion finishes. Mid-call
  // the line itself stays open; only this turn's hold on it ends.
  releaseStream(stream);
  if (activeRecordingId !== recordingId) return;
  stopAnalyser();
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
  stopAnalyser();
  setState({ transcription: { status: 'processing', recordingId } });
  // The wait for the words has an end: a line that dies, or a server that never answers, must not leave the spinner up for good.
  setTimeout(() => { if (liveRecordingId() === recordingId && getState().transcription.status === 'processing') processingLost(); }, PROCESSING_TIMEOUT_MS);
  recorder.stop();
}

function cancelSpecificRecording(recorder: MediaRecorder, recordingId: string): void {
  if (activeRecordingId !== recordingId || recorder.state === 'inactive') return;
  suppressStopFrame = true;
  stopAnalyser();
  discardOnServer(recordingId);
  setState({ transcription: { status: 'idle' } });
  recorder.stop();
  // The microphone goes back at once, not when the last chunk has been read.
  if (activeStream) releaseStream(activeStream);
}

export async function startVoiceRecording(options: VoiceRecordingOptions = {}): Promise<string> {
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
  if (retainMicrophone && hasLiveAudio(retainedStream)) {
    // The line is already open from an earlier turn of this call. Asking for a
    // fresh one from a page the phone believes is asleep is the whole bug.
    stream = retainedStream;
  } else {
    if (retainedStream) {
      stopStream(retainedStream);
      retainedStream = null;
    }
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
    if (retainMicrophone) retainedStream = stream;
  }

  if (generation !== captureGeneration) {
    releaseStream(stream);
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
    // A line the recorder will not accept is no good to the next turn either,
    // so this one is dropped outright rather than retained.
    stopStream(activeStream);
    if (retainedStream === activeStream) retainedStream = null;
    activeStream = null;
    activeRecordingId = null;
    fail('start_failed', 'Could not start microphone recording');
    throw err;
  }

  const captureStream = stream;
  const captureRecorder = mediaRecorder;
  const pendingChunkSends = new Set<Promise<void>>();
  let chunkSendChain: Promise<void> = Promise.resolve();
  let hardCaptureTimer: number | null = null;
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
    if (hardCaptureTimer !== null) window.clearTimeout(hardCaptureTimer);
    hardCaptureTimer = null;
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
    if (hardCaptureTimer !== null) window.clearTimeout(hardCaptureTimer);
    hardCaptureTimer = null;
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
    mode: options.mode || 'dictation',
    recordingId,
  });
  if (options.maxCaptureMs !== undefined) {
    hardCaptureTimer = window.setTimeout(() => {
      cancelSpecificRecording(captureRecorder, recordingId);
      options.onSpeechTimeout?.();
    }, options.maxCaptureMs);
  }
  beginVoiceActivityDetection(captureStream, captureRecorder, recordingId, {
    ...options,
    onSpeechStart: () => {
      options.onSpeechStart?.();
    },
  });
  return recordingId;
}

export function stopVoiceRecording(): void {
  // A tap while the microphone is still being asked for is a cancel of that start (never a second start, never nothing): the mic that arrives is handed back.
  if (!mediaRecorder || !activeRecordingId) { if (startingGeneration !== null) cancelVoiceRecording(); return; }
  // A deliberate tap on a capture that never heard a word goes the same way an
  // auto-stop does: discarded, not transcribed.
  if (activeVoicedMs !== null && activeMinVoicedMs > 0 && activeVoicedMs < activeMinVoicedMs) {
    const onVoiceless = voicelessCaptureHandler;
    cancelSpecificRecording(mediaRecorder, activeRecordingId);
    onVoiceless?.();
    return;
  }
  stopSpecificRecording(mediaRecorder, activeRecordingId);
}

export function cancelVoiceRecording(): void {
  captureGeneration += 1; // a microphone still being asked for is handed back the moment it arrives
  startingGeneration = null;
  const recordingId = liveRecordingId();
  suppressStopFrame = true;
  stopAnalyser();
  // Tell the server at once and stop sending: nothing of this recording reaches the speech service.
  if (recordingId && !discardedIds.has(recordingId)) discardOnServer(recordingId);
  pendingTranscriptionId = null;
  startingRecordingId = null;
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch { /* already stopped */ }
  }
  // The tracks end now, whatever is still being read.
  releaseStream(activeStream);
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
  stopAnalyser();
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch { /* already stopped */ }
  }
  releaseStream(activeStream);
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
  stopAnalyser();
  if (id) remember(discardedIds, id); // the socket is gone: nothing can be sent, and nothing more is tried
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch { /* already stopped */ }
  }
  releaseStream(activeStream);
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
  stopAnalyser();
  if (mediaRecorder && mediaRecorder.state !== 'inactive') { try { mediaRecorder.stop(); } catch { /* already stopped */ } }
  releaseStream(activeStream);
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
