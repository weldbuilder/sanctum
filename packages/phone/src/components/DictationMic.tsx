// The mic in the composer: tap to record, tap to stop, and the words land in the message box for the person to read and send. Nothing sends on its
// own. It never hides: when voice is off, offline or not set up it stays, with a marker, and a tap says why in one plain line.
// Written for Sanctum.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Mic, Square, X, Loader2 } from 'lucide-react';
import { cn } from '../lib/utils';
import {
  useAerie, startVoiceRecording, stopVoiceRecording, cancelVoiceRecording, clearTranscription, connectionLostWhileRecording, isRecordingSupported, proveAliveOrReconnect,
} from '../aerie';
import { measureHeaderBottom } from './ErrorToast';
import { setFloatReserve } from '../lib/float-reserve';
import { plainVoiceError } from '../lib/voice-lines';
import { useVoiceAvailability, VOICE_OFF_LINE, VOICE_NO_KEY_LINE } from '../lib/voice-status';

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

/** How often a recording checks that its line is alive. */
export const CONNECTION_WATCH_MS = 4000;

const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

export function DictationMic({ active, disabled, generating, colors, onWords }: DictationMicProps) {
  const transcription = useAerie((s) => s.transcription);
  const connection = useAerie((s) => s.connectionState);
  const availability = useVoiceAvailability();
  const recording = transcription.status === 'recording';
  const transcribing = transcription.status === 'processing';
  const [notice, setNotice] = useState<string | null>(null); // a line of the phone's own: voice off, not set up, no recorder here
  const [seconds, setSeconds] = useState(0);
  const onWordsRef = useRef(onWords);
  onWordsRef.current = onWords;

  // The mic lets go: leaving Messages (Back, Home, the Lock control, another app), hiding the page, closing, or leaving while the permission
  // prompt is up. The recording is cancelled and thrown away: the tracks end, nothing reaches the speech service, the box stays as it was.
  useEffect(() => { if (!active) cancelVoiceRecording(); }, [active]);
  useEffect(() => {
    const letGo = () => cancelVoiceRecording();
    const onVisibility = () => { if (document.visibilityState === 'hidden') letGo(); };
    // The browser says the network is gone: a recording cannot reach the house, and the socket may take minutes to notice (a heartbeat that timed
    // out leaves it closing). Let the mic go now and say so.
    const onOffline = () => connectionLostWhileRecording();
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

  // While recording, do not wait for the 30-second heartbeat to find out the line is dead: every few seconds ask whether the browser still has a
  // network and make the socket prove it is alive (a dead one is dropped at once, which lets the mic go above). A microphone that is live with
  // nothing able to carry it, and nobody told, is the worst this screen can do.
  useEffect(() => {
    if (!recording) return;
    const watch = setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) connectionLostWhileRecording();
      else proveAliveOrReconnect();
    }, CONNECTION_WATCH_MS);
    return () => clearInterval(watch);
  }, [recording]);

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

  const tap = useCallback(async () => {
    if (recording) { stopVoiceRecording(); return; }
    setNotice(null);
    if (!isRecordingSupported()) { setNotice(plainVoiceError(undefined, 'unsupported')); return; }
    if (availability.kind === 'off') { setNotice(VOICE_OFF_LINE); return; }
    if (availability.kind === 'no_key') { setNotice(VOICE_NO_KEY_LINE); return; }
    try { await startVoiceRecording(); } catch { /* the reason is already in the store, and the line shows it */ }
  }, [recording, availability.kind]);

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

