// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: no weather, Spotify; Unlock button.
import React, { useState, useEffect } from 'react';
import { motion, useAnimation, PanInfo } from 'motion/react';
import { ClockFaceBody } from './LockClock';
import { LockGrid } from './LockGrid';
import type { GridSpot } from '../lib/grid-place';
import type { LockGridPiece } from '../lib/lock-grid';
import { ageLabel, type ClockAt, type LockFace, type LockPiece, type LockPosition, type LockShow, type LockSize, type UnreadSummary } from '../lib/lock-clock';
import type { AppDef } from '../lib/apps';
import { lockCardInk, useLockCardLook, type LockCardChoice } from '../lib/lock-cards';

interface LockFaceDot {
  url: string | null;
  color: string | null;
  name: string;
}

interface LockScreenProps {
  onUnlock: () => void;
  wallpaper?: string;
  face: LockFace;
  position: LockPosition;
  size: LockSize;
  /** Left and right corner shortcuts; a null corner is empty. */
  shortcuts: (AppDef | null)[];
  /** Opens an app straight from the lock screen, the way a phone's corners do. */
  onOpenApp: (app: AppDef) => void;
  show: LockShow;
  unread: UnreadSummary;
  faces: LockFaceDot[];
  /** The Messages app, for the card's tap. */
  messagesApp?: AppDef;
  /** How the cards look: dark, light, or auto, read off the wallpaper behind
   *  them (Settings > Lock screen; lib/lock-cards.ts). Unset is dark. */
  cards?: LockCardChoice;
  /** Where this face's clock was dragged, and how a new spot is kept: hold
   *  the clock, drag it, and let go. */
  clockAt?: ClockAt | null;
  onMoveClock?: (at: ClockAt) => void;
  /** Which pieces are showing, and how one is tucked away: dragged up into
   *  the strip at the top. Settings brings it back. */
  showClock?: boolean;
  onHide?: (piece: LockPiece) => void;
  /** Where each piece sits on the lock screen's grid (lib/lock-grid.ts, theirs,
   *  Nov 8 2026), and how a new place is kept. */
  spots?: Partial<Record<LockGridPiece, GridSpot>>;
  onPlace?: (spots: Record<LockGridPiece, GridSpot>) => void;
  /** The cards' tint (lib/lock-cards.ts lockCardBacksOf); off, they float. */
  cardBacks?: boolean;
}

export function LockScreen({ onUnlock, wallpaper, face, position, size, shortcuts, onOpenApp, show, unread, faces, messagesApp, cards = 'dark', clockAt = null, showClock = true, onHide, spots = {}, onPlace, cardBacks = true }: LockScreenProps) {
  const [time, setTime] = useState(new Date());
  const controls = useAnimation();

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // One look for every card on the lock screen, theirs or read off the wallpaper.
  const look = useLockCardLook(cards, wallpaper);
  const ink = lockCardInk(look, cardBacks);
  const messagesCardUp = show !== 'nothing' && unread.count > 0;

  const handleDragEnd = (event: any, info: PanInfo) => {
    if (info.offset.y < -100) {
      onUnlock();
    } else {
      controls.start({ y: 0, transition: { type: 'spring', stiffness: 300, damping: 20 } });
    }
  };

  return (
    <motion.div 
      data-lock-frame=""
      className="absolute inset-0 z-50 flex flex-col items-center justify-end overflow-hidden bg-black text-white"
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{ y: '-100%', opacity: 0, transition: { duration: 0.4, ease: 'easeInOut' } }}
    >
      {/* Wallpaper Background */}
      {wallpaper && (
        <>
          <div aria-hidden="true" className="aerie-lock-wall-blur absolute inset-0 z-0" style={{ backgroundImage: `url(${wallpaper})` }} />
          <div 
            className="aerie-lock-wall absolute inset-0 z-0 bg-cover bg-center opacity-60"
            style={{ backgroundImage: `url(${wallpaper})` }}
          />
        </>
      )}
      {!wallpaper && (
        <div className="absolute inset-0 z-0 bg-gradient-to-b from-slate-900 to-black opacity-80" />
      )}

      {/* Every piece on the grid (components/LockGrid.tsx):
          the clock in them face and size, the weather in its look, who's
          written, a note on the fridge, and what is playing. Holding one
          lifts it; nothing slides out of anything's way. */}
      <LockGrid
        face={face}
        saved={spots}
        legacy={{ clock: clockAt, weather: null }}
        onPlace={onPlace}
        onHide={onHide ? (id) => { if (id === 'clock') onHide(id); } : undefined}
        items={[
          { id: 'messages', present: messagesCardUp, full: true, node: (
          <button
            type="button"
            onClick={() => messagesApp && onOpenApp(messagesApp)}
            className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left ${ink.card}`}
          >
            <span className="flex shrink-0 -space-x-2">
              {faces.slice(0, 3).map((f, i) => (
                <span
                  key={f.name + i}
                  className={`h-[26px] w-[26px] overflow-hidden rounded-full border-2 ${ink.face}`}
                  style={{ borderColor: f.color || ink.ring, zIndex: 3 - i }}
                >
                  {f.url && <img src={f.url} alt="" className="h-full w-full object-cover" />}
                </span>
              ))}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">
                {unread.count === 1 ? '1 new message' : `${unread.count} new messages`}
                {unread.newestAt !== null && (
                  <span className={`font-normal ${ink.muted}`}> · {ageLabel(unread.newestAt, time.getTime())}</span>
                )}
              </span>
              {show === 'first-line' && unread.firstLine && (
                <span className={`block truncate text-xs ${ink.line}`}>{unread.firstLine}</span>
              )}
            </span>
          </button>
          ) },
          { id: 'clock', present: showClock, hideable: true, node: <ClockFaceBody face={face} size={size} now={time} /> },
                  ]}
      />

      {/* The two corner shortcuts. Each opens its app straight away. */}
      {shortcuts.map((app, i) => app && (
        <button
          key={(i === 0 ? 'left-' : 'right-') + app.id}
          type="button"
          onClick={() => onOpenApp(app)}
          aria-label={app.name}
          className="absolute z-20 flex h-[52px] w-[52px] items-center justify-center rounded-full border border-white/15 bg-black/40"
          style={{ bottom: 'calc(var(--sab, 0px) + 36px)', [i === 0 ? 'left' : 'right']: 28 }}
        >
          <app.icon size={22} strokeWidth={1.6} className="text-white" />
        </button>
      ))}

      {/* Bottom Section: Swipe to Unlock */}
      <motion.div 
        className="z-10 mb-12 flex flex-col items-center"
        drag="y"
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={0.2}
        onDragEnd={handleDragEnd}
        animate={controls}
      >
        {/* A real button as well as the swipe, so a keyboard (Enter, Space) or a tap unlocks it too. */}
        <button type="button" onClick={onUnlock} aria-label="Unlock" className="flex flex-col items-center rounded-xl px-6 pb-2 outline-offset-4">
          <motion.div 
            className="mb-4 h-1 w-12 rounded-full bg-white/30"
            animate={{ y: [0, -10, 0] }}
            transition={{ repeat: Infinity, duration: 2, ease: "easeInOut" }}
          />
          <p className="text-sm font-medium tracking-widest text-white/50 uppercase">
            Swipe up to unlock
          </p>
        </button>
      </motion.div>
    </motion.div>
  );
}
