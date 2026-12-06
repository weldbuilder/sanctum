// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: unused weather code removed.
// The lock screen's clock, in whichever face their person picked, modeled on a
// phone's own Personalize page. The lock screen draws it over the wallpaper
// and Settings draws the very same thing small, so the preview picked from
// is never a different drawing from what the lock screen shows.
import React, { useEffect, useState } from 'react';
import { clockParts, type ClockAt, type LockFace, type LockPosition, type LockSize } from '../lib/lock-clock';
import { ExtraFace, EXTRA_LOCK_PX } from './ClockFaces';

// Medium is today's clock on every face, so nothing changes until another
// size is picked; every face takes one, not only the classic.
const CLASSIC_SIZE: Record<LockSize, string> = { xs: 'text-3xl', s: 'text-4xl', m: 'text-5xl', l: 'text-7xl', xl: 'text-8xl' };
const STACKED_PX: Record<LockSize, number> = { xs: 80, s: 104, m: 136, l: 168, xl: 200 };
const DATELINE_PX: Record<LockSize, number> = { xs: 28, s: 36, m: 46, l: 60, xl: 74 };

/** The clock's own drawing in a face and size, with nothing about where it
 *  sits: the lock screen's grid places it (lib/lock-grid.ts), and the
 *  preview below centres it. */
export function ClockFaceBody({ face, size, now }: { face: LockFace; size: LockSize; now: Date }) {
  const t = clockParts(now);
  if (face === 'stacked') {
    return (
      <div className="flex flex-col items-center text-white">
        <span className="font-normal tabular-nums drop-shadow-lg" style={{ fontSize: STACKED_PX[size], lineHeight: 0.9 }}>{t.hour}</span>
        <span className="font-normal tabular-nums drop-shadow-lg" style={{ fontSize: STACKED_PX[size], lineHeight: 0.9 }}>{t.minute}</span>
        <span className="mt-5 text-base font-medium text-white/85 drop-shadow-md">{t.dateShort}</span>
      </div>
    );
  }
  if (face === 'serif' || face === 'outline' || face === 'analog' || face === 'script' || face === 'words' || face === 'ring') {
    return (
      <div className="flex flex-col items-center text-white">
        <ExtraFace look={face} t={t} px={EXTRA_LOCK_PX[face][size]} shadow />
      </div>
    );
  }
  if (face === 'dateline') {
    return (
      <div className="flex items-baseline justify-center gap-3 whitespace-nowrap text-white">
        <span className="tabular-nums drop-shadow-lg" style={{ fontSize: DATELINE_PX[size], lineHeight: 1 }}>{t.short}</span>
        <span className="text-sm font-medium text-white/85 drop-shadow-md">{t.dateShort}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center whitespace-nowrap text-white">
      <h1 className={`${CLASSIC_SIZE[size]} font-light tracking-tight drop-shadow-lg`}>{t.classic}</h1>
      <p className="mt-1 text-sm font-medium text-white/80 drop-shadow-md">{t.dateLong}</p>
    </div>
  );
}

// The phone the preview is drawn at, then shrunk to fit: the faces are laid
// out in real pixels, so they are drawn full size and scaled as one picture.
const PREVIEW_W = 390;
const PREVIEW_H = 844;

/** A small, live copy of the lock screen for Settings. */
export function LockPreview({
  face,
  position,
  size,
  wallpaper,
  width,
  at = null,
  showClock = true,
}: {
  face: LockFace;
  position: LockPosition;
  size: LockSize;
  wallpaper?: string;
  width: number;
  /** Where this face's clock was dragged on the lock screen, if it was. */
  at?: ClockAt | null;
  /** False when the clock is tucked away, so the live preview matches. */
  showClock?: boolean;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const scale = width / PREVIEW_W;
  return (
    <div
      className="relative overflow-hidden bg-black"
      style={{ width, height: PREVIEW_H * scale, borderRadius: 14 * (width / 96) }}
      aria-hidden="true"
    >
      <div
        className="absolute left-0 top-0"
        style={{ width: PREVIEW_W, height: PREVIEW_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}
      >
        {wallpaper ? (
          <div className="absolute inset-0 bg-cover bg-center opacity-60" style={{ backgroundImage: `url(${wallpaper})` }} />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-b from-slate-900 to-black opacity-80" />
        )}
        {/* Every face centered in its preview, so the faces
            compare side by side; where it sits is the lock screen's grid's job. */}
        {showClock && (
          <div className="absolute inset-0 flex items-center justify-center">
            <ClockFaceBody face={face} size={size} now={now} />
          </div>
        )}
      </div>
    </div>
  );
}
