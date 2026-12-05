// A voice note in a bubble: play or pause, a scrubber, the time. Its words are the bubble's own text, underneath. An address that is not safe to play
// is refused, and the bubble says so. Written for Sanctum.
import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, AlertCircle } from 'lucide-react';
import { cn } from '../lib/utils';
import { claimSpeaker, formatClock, safeAudioUrl, seekTarget } from '../lib/audio-safe';

export function VoiceNotePlayer({ url }: { url: string }) {
  const safe = safeAudioUrl(url);
  const audioRef = useRef<HTMLAudioElement>(null);
  const releaseRef = useRef<(() => void) | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => () => { releaseRef.current?.(); audioRef.current?.pause(); }, []);

  if (!safe) {
    return (
      <div role="note" data-voice-note-refused="" className="mb-2 flex w-fit items-center gap-2 rounded-full border border-current/20 px-3 py-1.5 text-[11px] opacity-80">
        <AlertCircle size={14} aria-hidden="true" />
        This voice note's link is not one of Sanctum's own files, so it is not opened or played.
      </div>
    );
  }

  const toggle = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (!el.paused) { el.pause(); return; }
    releaseRef.current?.();
    releaseRef.current = claimSpeaker(() => el.pause()); // anything else that was speaking stops
    try { await el.play(); setFailed(false); } catch { setFailed(true); setPlaying(false); }
  };

  return (
    <div className="mb-2 flex w-full min-w-[12rem] max-w-xs items-center gap-2 rounded-full border border-current/20 bg-black/20 p-1.5" data-voice-note="">
      <audio
        ref={audioRef}
        src={safe}
        preload="metadata"
        onLoadedMetadata={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setTime(0); releaseRef.current?.(); releaseRef.current = null; }}
        onError={() => setFailed(true)}
      />
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); void toggle(); }}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
        style={{ background: 'var(--aerie-selected-fill)', color: 'var(--aerie-on-accent)' }}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
      >
        {playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" className="ml-0.5" />}
      </button>
      <input
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        value={seekTarget(time, duration)}
        disabled={!duration}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => { const el = audioRef.current; const to = seekTarget(Number(e.target.value), duration); if (el) el.currentTime = to; setTime(to); }}
        className={cn('h-1 min-w-0 flex-1 cursor-pointer accent-current', !duration && 'opacity-50')}
        aria-label="Seek in voice note"
        aria-valuetext={`${formatClock(time)} of ${formatClock(duration)}`}
      />
      <span className="shrink-0 pr-1.5 text-[10px] font-medium tabular-nums opacity-80">
        {failed ? 'Cannot play' : `${formatClock(time)} / ${formatClock(duration)}`}
      </span>
    </div>
  );
}
