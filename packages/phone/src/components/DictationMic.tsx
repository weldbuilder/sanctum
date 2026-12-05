// The mic in the composer: tap to record, tap to stop, and the words land in the message box for the person to read and send. Nothing sends on its
// own. It never hides: when voice is off, offline or not set up it stays, with a marker, and a tap says why in one plain line.
// Written for Sanctum.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Mic, Square, X, Loader2 } from 'lucide-react';
import { cn } from '../lib/utils';
import {
  useAerie, getState, startVoiceRecording, stopVoiceRecording, cancelVoiceRecording, clearTranscription, connectionLostWhileRecording, processingLost, isRecordingSupported, watchLiveness,
} from '../aerie';
import { measureHeaderBottom } from './ErrorToast';
import { setFloatReserve } from '../lib/float-reserve';
import { plainVoiceError } from '../lib/voice-lines';
import { useVoiceAvailability, refreshVoiceAvailability, VOICE_OFF_LINE, VOICE_NO_KEY_LINE } from '../lib/voice-status';

export interface DictationMicProps {
  /** Messages is the screen in front. Anything else (Back, Home, Lock, another app) lets the mic go. */
  active: boolean;
  disabled?: boolean;
  /** A Stop generating button is up: the line rides above it. */
  generating?: boolean;
  /** The theme's colour classes. */
  colors: { textMuted: string; textMain: string; accent: string; panelBg: string; panelBorder: string };
  onWords: (text: string) => void;
}


/** An answer that says voice is off ends the recording its own tap started only if it comes this soon after the tap. */
export const FIRST_SECONDS_MS = 2000;

const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

export function DictationMic({ active, disabled, generating, colors, onWords }: DictationMicProps) {
  const transcription = useAerie((s) => s.transcription);
  const connection = useAerie((s) => s.connectionState);
  const availability = useVoiceAvailability();
  const recording = transcription.status === 'recording';
  const transcribing = transcription.status === 'processing';
  const [notice, setNotice] = useState<string | null>(null); // a line of the phone's own: voice off, not set up, no recorder here
  const [seconds, setSeconds] = useState(0);
  // The question about the switch is asked in the BACKGROUND and never sits between a tap and the recording. Every late result checks `token` (taken at the tap,
  // and spent by anything that lets the mic go) and that Messages is still mounted, in front and visible before it does anything.
  const tokenRef = useRef(0);
  const mountedRef = useRef(true);
  const activeRef = useRef(active);
  activeRef.current = active;
  const tapAtRef = useRef(0);
  const availabilityRef = useRef<{ kind: string }>({ kind: 'unknown' });
  const hintRef = useRef<(() => void) | null>(null); // says the browser reports offline, to the liveness watch of a recording in progress
  const onWordsRef = useRef(onWords);
  onWordsRef.current = onWords;

  // The mic lets go: leaving Messages (Back, Home, the Lock control, another app), hiding the page, closing, or leaving while the permission
  // prompt is up. The recording is cancelled and thrown away: the tracks end, nothing reaches the speech service, the box stays as it was.
  useEffect(() => { if (!active) { tokenRef.current++; cancelVoiceRecording(); } else void refreshVoiceAvailability(); }, [active]);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; tokenRef.current++; }; }, []); // coming back to Messages asks the house again: Settings may have changed
  useEffect(() => {
    const letGo = () => { tokenRef.current++; cancelVoiceRecording(); };
    // Hidden lets go; visible again asks the house in the background (Settings may have changed while the page was away).
    const onVisibility = () => { if (document.visibilityState === 'hidden') letGo(); else if (activeRef.current) void refreshVoiceAvailability(); };
    // The browser says the network is gone: probe the line now (watchLiveness), and if that probe is not answered the mic is let go.
    const onOffline = () => hintRef.current?.();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', letGo);
    window.addEventListener('offline', onOffline);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', letGo);
      window.removeEventListener('offline', onOffline);
      letGo();
    };
  }, []);

  // A connection that drops mid-recording cannot carry it: let the mic go and say so.
  useEffect(() => { if (recording && connection !== 'connected') connectionLostWhileRecording(); }, [recording, connection]);

  // While recording, watch the line (aerie/socket.ts watchLiveness): it is given up on only after probes go unanswered for a tolerant while (a slow
  // link is not a dead one), and then the mic is let go. The browser saying offline is only a hint to probe now: it is wrong on some healthy setups
  // (a machine with only a local network, some VPNs), so on its own it never ends a recording.
  useEffect(() => {
    if (!recording) { hintRef.current = null; return; }
    const watch = watchLiveness(() => connectionLostWhileRecording());
    hintRef.current = watch.hint;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) watch.hint();
    return () => { watch.stop(); hintRef.current = null; };
  }, [recording]);

  // While the words are being turned into text the same line carries them back: if it drops, or the watch gives it up, they are lost, and the
  // spinner must not stay for good. A sentence says so, and the next tap records.
  useEffect(() => { if (transcribing && connection !== 'connected') processingLost(); }, [transcribing, connection]);
  useEffect(() => {
    if (!transcribing) return;
    const watch = watchLiveness(() => processingLost());
    return () => watch.stop();
  }, [transcribing]);

  // The words arrive: into the box, for the person to read. Only while Messages is in front.
  useEffect(() => {
    if (transcription.status !== 'complete') return;
    const words = (transcription.text ?? '').trim();
    if (active && words) onWordsRef.current(words);
    clearTranscription();
  }, [transcription.status, transcription.text, active]);

  // "You are offline" clears by itself the moment the line is back.
  useEffect(() => { if (transcription.reason === 'offline' && connection === 'connected') clearTranscription(); }, [transcription.reason, connection]);

  // The timer.
  useEffect(() => {
    if (!recording) { setSeconds(0); return; }
    const started = Date.now();
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 500);
    return () => clearInterval(t);
  }, [recording]);

  availabilityRef.current = availability;

  /** An answer from the background question. It does nothing unless it is still the answer to the latest tap and Messages is still here, in front and visible. */
  const onAnswer = useCallback((token: number, kind: string) => {
    if (token !== tokenRef.current || !mountedRef.current || !activeRef.current || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
    if (kind === 'ready' || kind === 'unknown') { setNotice((n) => (n === VOICE_OFF_LINE || n === VOICE_NO_KEY_LINE ? null : n)); return; }
    const line = kind === 'off' ? VOICE_OFF_LINE : VOICE_NO_KEY_LINE;
    // Off, or no key. A recording this very tap just started (the answer came within a couple of seconds) is ended, cleanly, with the sentence: it would not
    // have been allowed. One that has been running longer is never ended by an answer: the person is speaking, and stopping them is theirs to do.
    const st = getState().transcription.status;
    if (st === 'recording' && Date.now() - tapAtRef.current <= FIRST_SECONDS_MS) { tokenRef.current++; cancelVoiceRecording(); setNotice(line); }
  }, []);

  const tap = useCallback(() => {
    // A tap while recording stops it; while the microphone is still being asked for it cancels that start (the mic that arrives is handed back).
    if (recording) { stopVoiceRecording(); return; }
    setNotice(null);
    if (!isRecordingSupported()) { setNotice(plainVoiceError(undefined, 'unsupported')); return; }
    const token = ++tokenRef.current;
    tapAtRef.current = Date.now();
    // The switch is asked about in the background, in parallel, with a time limit; the tap itself never waits for it.
    void refreshVoiceAvailability().then((a) => onAnswer(token, a.kind), () => {});
    // From what is known already (as before): marked off or without its key, a tap says why. Otherwise it starts recording, right here in the tap.
    const known = availabilityRef.current.kind;
    if (known === 'off') { setNotice(VOICE_OFF_LINE); return; }
    if (known === 'no_key') { setNotice(VOICE_NO_KEY_LINE); return; }
    startVoiceRecording().catch(() => { /* the reason is already in the store, and the line shows it */ });
  }, [recording, onAnswer]);

  // What the line says: a failed recording (by its reason) first, else the phone's own notice.
  const errorLine = transcription.status === 'error' ? plainVoiceError(transcription.error, transcription.reason) : null;
  const line = errorLine ?? notice;
  // The line stays under the header (it scrolls inside a short window when the screen is short), and the messages are moved up out from under it.
  const [lineRoom, setLineRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!line || typeof document.querySelector !== 'function') { setLineRoom(null); setFloatReserve('voice', 0); return; }
    const wrap = document.querySelector('.aerie-composer-wrap');
    const header = measureHeaderBottom();
    const wrapTop = wrap ? wrap.getBoundingClientRect().top : null;
    if (wrapTop !== null && header !== null) setLineRoom(Math.max(44, wrapTop - header - (generating ? 56 : 8) - 8));
    const el = document.querySelector('[data-voice-line]');
    if (el && wrapTop !== null) setFloatReserve('voice', wrapTop - el.getBoundingClientRect().top);
    return () => setFloatReserve('voice', 0);
  }, [line, generating, lineRoom]);

  const dismiss = () => { setNotice(null); if (transcription.status === 'error') clearTranscription(); };

  const marked = availability.kind === 'off' || availability.kind === 'no_key' || connection !== 'connected' || !isRecordingSupported();
  const why = availability.kind === 'off' ? ' (switched off)' : availability.kind === 'no_key' ? ' (needs a speech key)' : connection !== 'connected' ? ' (offline)' : '';
  const label = transcribing ? 'Turning your words into text' : recording ? 'Stop recording' : `Voice typing${why}`;

  return (
    <>
      {line && (
        <div
          data-voice-line=""
          data-float-above=""
          role={errorLine ? 'alert' : 'status'}
          className={cn(
            'absolute left-4 right-4 z-40 flex items-start gap-2 rounded-[var(--shape-control)] border px-3 py-2 text-xs shadow-md',
            colors.panelBg, colors.panelBorder, colors.textMain,
          )}
          style={{ bottom: generating ? 'calc(100% + 3.5rem)' : 'calc(100% + 0.5rem)', ...(lineRoom !== null ? { maxHeight: lineRoom, overflowY: 'auto' as const } : {}) }}
        >
          <span className="min-w-0 flex-1">{line}</span>
          <button type="button" onClick={dismiss} className={cn('shrink-0 p-0.5', colors.textMuted)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}
      <button
        type="button"
        onClick={tap}
        disabled={disabled || transcribing}
        aria-label={label}
        aria-pressed={recording}
        title={label}
        className={cn('relative flex-shrink-0 rounded-full p-2 transition-all duration-300 disabled:opacity-50', recording ? colors.textMain : colors.textMuted, marked && !recording && 'opacity-70', 'hover:bg-white/5')}
      >
        {transcribing ? <Loader2 size={18} strokeWidth={1.5} className="animate-spin" />
          : recording ? <Square size={18} strokeWidth={1.5} fill="currentColor" />
          : <Mic size={18} strokeWidth={1.5} />}
        {marked && !recording && !transcribing && (
          <span data-voice-marker="" aria-hidden="true" className="absolute right-1 top-1 h-2 w-2 rounded-full border" style={{ borderColor: 'currentColor', background: 'currentColor' }} />
        )}
      </button>
      {recording && (
        <>
          <span className={cn('flex flex-shrink-0 items-center gap-1.5 text-xs tabular-nums', colors.textMain)} role="timer" aria-label={`Recording, ${clock(seconds)}`}>
            <span className="aerie-rec-dot" aria-hidden="true" />
            {clock(seconds)}
          </span>
          <button
            type="button"
            onClick={() => cancelVoiceRecording()}
            className={cn('flex-shrink-0 rounded-full p-2 transition-all duration-300', colors.textMuted, 'hover:bg-white/5')}
            aria-label="Cancel recording"
            title="Cancel recording"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </>
      )}
    </>
  );
}

