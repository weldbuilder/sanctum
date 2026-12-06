/**
 * VoiceRecorder — mic button for the Composer.
 *
 * Behaviour:
 *   Press/hold (or click) → start recording (MediaRecorder → WS chunks)
 *   Release/click again   → stop recording → backend transcribes
 *   While processing      → spinner; on complete → fires onTranscript
 *
 * Styled to the Hearth palette: ember amber when active, muted at rest.
 * Ported from the reference app's VoiceRecorder.svelte → React 19.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useChatStore } from '../store/chat';
import { TapGuard, VoiceSession, readBlobBase64, stopTracks, withMic } from './voiceSession';

interface Props {
  onTranscript: (text: string) => void;
  disabled?: boolean;
  /**
   * The composer has no room for the mic right now (a reply is streaming into an empty box and its button is Stop). The recorder stays mounted
   * (unmounting it ends a recording and sends it), and draws nothing while idle; while recording or waiting for the words it still draws,
   * so the person can see and stop it.
   */
  hidden?: boolean;
}

function formatDuration(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function VoiceRecorder({ onTranscript, disabled = false, hidden = false }: Props) {
  const send = useChatStore(s => s.send);
  const transcription = useChatStore(s => s.transcription);
  const clearTranscription = useChatStore(s => s.clearTranscription);
  const connectionState = useChatStore(s => s.connectionState);

  const [recording, setRecording] = useState(false);
  const [duration, setDuration] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);

  const sessionRef = useRef<VoiceSession | null>(null);
  const tapGuardRef = useRef(new TapGuard());
  const mountedRef = useRef(true);
  const durationIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const processing = transcription.status === 'processing';
  // A recording the server ended is explained in the composer (VoiceEndedNotice); it is not also a badge here.
  const transcriptionFailed = transcription.status === 'error' && !transcription.reason;

  // When transcription completes, fire callback and reset
  useEffect(() => {
    if (transcription.status === 'complete' && transcription.text) {
      onTranscript(transcription.text);
      clearTranscription();
    }
  }, [transcription.status, transcription.text, onTranscript, clearTranscription]);

  // The server ended the recording: stop at once, release the mic, and send nothing more for it.
  // 'failed' is not that: it comes after a stop and names no recording, so it must not end the one that is open now.
  useEffect(() => {
    if (!transcription.reason || transcription.reason === 'failed') return;
    sessionRef.current?.serverEndedRecording();
    setRecording(false);
    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }
  }, [transcription.reason]);

  // The connection dropped while recording: nothing more can reach the server, and the new connection will not know this recording.
  // End it now, with the same notice the server gives for a recording it does not have, rather than recording into the void.
  useEffect(() => {
    if (!recording || connectionState === 'connected') return;
    useChatStore.setState({ transcription: { status: 'error', text: null, error: 'Connection lost', reason: 'lost' } });
  }, [recording, connectionState]);

  const stopRecording = useCallback(() => {
    sessionRef.current?.requestStop();
    setRecording(false);
    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }
  }, []);

  const startRecording = useCallback(async () => {
    setLocalError(null);
    clearTranscription();

    try {
      await withMic(
        () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }),
        (stream) => {
          // The screen went away while the browser was asking: do not start, and let withMic release the mic.
          if (!mountedRef.current) return false;

          const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : 'audio/mp4'; // Safari fallback

          const mr = new MediaRecorder(stream, { mimeType });
          const session = new VoiceSession({
            send,
            readChunk: readBlobBase64,
            stopRecorder: () => { if (mr.state !== 'inactive') mr.stop(); },
            releaseMic: () => stopTracks(stream),
          });
          sessionRef.current = session;

          session.begin();

          mr.ondataavailable = (event) => {
            if (event.data.size > 0) session.chunk(event.data);
          };
          mr.onstop = () => session.recorderStopped();
          mr.onerror = () => stopRecording();

          mr.start(250);
          setRecording(true);
          setDuration(0);
          durationIntervalRef.current = setInterval(() => setDuration(d => d + 1), 1000);
        },
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setLocalError('Microphone access denied');
      } else {
        setLocalError('Failed to access microphone');
      }
    }
  }, [send, clearTranscription, stopRecording]);

  // The tap guard keeps a second tap from starting a second recording while the first is still opening the mic; it is always released.
  const toggle = useCallback(() => {
    void tapGuardRef.current.run(async () => {
      if (recording) stopRecording();
      else await startRecording();
    });
  }, [recording, startRecording, stopRecording]);

  // Clean up on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current?.requestStop();
      if (durationIntervalRef.current) clearInterval(durationIntervalRef.current);
    };
  }, []);

  // Never the server's or a provider's own words: a fixed line.
  const displayError = localError ?? (transcriptionFailed ? 'The recording could not be turned into text. Tap the mic to try again.' : null);

  if (hidden && !recording && !processing) return null;

  return (
    <>
      <div className="vr-wrap">
        {displayError && (
          <span className="vr-error" title={displayError}>mic</span>
        )}

        <button
          className={`vr-btn${recording ? ' recording' : ''}${processing ? ' processing' : ''}`}
          onClick={toggle}
          disabled={disabled || processing}
          aria-label={recording ? 'Stop recording' : processing ? 'Processing…' : 'Voice input'}
          title={recording ? 'Stop' : processing ? 'Processing…' : 'Voice input'}
          type="button"
        >
          {processing ? (
            <span className="vr-spinner" aria-hidden="true" />
          ) : recording ? (
            /* Stop square */
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="5" y="5" width="14" height="14" rx="2" />
            </svg>
          ) : (
            /* Mic outline */
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
              <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
              <line x1="12" y1="18" x2="12" y2="22" />
              <line x1="9" y1="22" x2="15" y2="22" />
            </svg>
          )}
        </button>

        {recording && (
          <span className="vr-duration" aria-live="polite">{formatDuration(duration)}</span>
        )}
      </div>

      <style>{`
        .vr-wrap {
          display: flex;
          align-items: center;
          gap: 0.3125rem;
          flex-shrink: 0;
        }

        /* Mic button — quiet at rest, ember when live */
        .vr-btn {
          width: 2rem;
          height: 2rem;
          display: grid;
          place-items: center;
          background: transparent;
          border: none;
          border-radius: 999px;
          color: var(--text-muted, #6a6258);
          cursor: pointer;
          flex-shrink: 0;
          transition:
            color var(--tx-fast, 240ms ease),
            background var(--tx-fast, 240ms ease),
            transform 140ms ease;
        }

        .vr-btn:hover:not(:disabled) {
          color: var(--text-secondary, #a09689);
          background: rgba(255, 255, 255, 0.04);
        }

        .vr-btn:active:not(:disabled) {
          transform: scale(0.945);
        }

        /* Recording — ember amber, pulsing */
        .vr-btn.recording {
          color: var(--amber, #c9a87c);
          /* Warm amber halo */
          box-shadow: 0 0 0 1px rgba(201, 168, 124, 0.22), 0 0 12px rgba(201, 168, 124, 0.16);
          animation: vrEmberBreath 1.8s ease-in-out infinite;
        }

        @keyframes vrEmberBreath {
          0%, 100% { box-shadow: 0 0 0 1px rgba(201, 168, 124, 0.18), 0 0 8px rgba(201, 168, 124, 0.12); }
          50%       { box-shadow: 0 0 0 1px rgba(201, 168, 124, 0.35), 0 0 18px rgba(201, 168, 124, 0.24); }
        }

        /* Processing — wait cursor, opacity dimmed */
        .vr-btn.processing {
          opacity: 0.6;
          cursor: wait;
        }

        .vr-btn:disabled:not(.processing) {
          cursor: not-allowed;
          opacity: 0.35;
        }

        /* Duration — mono, muted, minimal width */
        .vr-duration {
          font-size: 0.6875rem;
          font-family: var(--font-mono, monospace);
          color: var(--amber-dim, #a08960);
          min-width: 2.25rem;
          font-variant-numeric: tabular-nums;
          letter-spacing: 0.02em;
        }

        /* Error badge — shown as a tiny dot, not prose */
        .vr-error {
          font-size: 0.5rem;
          color: var(--status-error-text);
          font-family: var(--font-mono, monospace);
          text-transform: uppercase;
          letter-spacing: 0.06em;
          max-width: 2rem;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        /* Spinner — bronze border, transparent top */
        .vr-spinner {
          display: block;
          width: 14px;
          height: 14px;
          border: 1.75px solid rgba(201, 168, 124, 0.35);
          border-top-color: var(--amber, #c9a87c);
          border-radius: 50%;
          animation: vrSpin 0.75s linear infinite;
        }

        @keyframes vrSpin { to { transform: rotate(360deg); } }
      `}</style>
    </>
  );
}
