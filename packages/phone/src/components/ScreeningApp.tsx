// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: paste or upload, no fetch.
// The Screening Room. The person watches on their own service with the subtitles on; the companion reads along on the house's
// clock (routes/screening.ts). This is the room on the phone: what is loaded and where the clock is, the controls to keep it
// with the picture, and a box to paste subtitles or pick an .srt or .vtt file.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clapperboard, Pause, Play, RotateCcw, RotateCw, Upload } from 'lucide-react';
import { AppShell } from './AppShell';
import { apiFetch } from '../aerie';
import { cn } from '../lib/utils';
import type { ThemeConfig } from '../lib/theme';

interface Screening {
  title: string;
  status: 'paused' | 'playing';
  positionMs: number;
  durationMs: number;
}

// The server's cap and its sentence (services/screening.ts), checked here first so a big file is refused before it is read and sent.
const SUBTITLES_MAX_BYTES = 1_000_000;
const TOO_BIG = 'That subtitle file is over 1 MB, far more than a film needs. Check it is an .srt or .vtt file.';

interface Props {
  onClose: () => void;
  themeConfig: ThemeConfig;
  themeMode: 'light' | 'dark';
}

/** h:mm:ss, or m:ss under an hour. */
function clockText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** "45", "42:10" or "1:02:30" into milliseconds; null for anything else. Keep in step with `res screening seek` in tools/res.mjs. */
function parseClock(text: string): number | null {
  const m = /^(\d+)(?::([0-5]\d))?(?::([0-5]\d))?$/.exec(text.trim());
  return m && m.slice(1).filter((p) => p !== undefined).reduce((t, p) => t * 60 + Number(p), 0) * 1000;
}

export function ScreeningApp({ onClose, themeConfig, themeMode }: Props) {
  const colors = themeConfig[themeMode];
  const [s, setS] = useState<Screening | null>(null);
  const [loadedAt, setLoadedAt] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seekText, setSeekText] = useState('');
  const [title, setTitle] = useState('');
  const [subtitles, setSubtitles] = useState('');
  const [replacing, setReplacing] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const take = useCallback((body: unknown) => {
    if (body && typeof body === 'object' && 'screening' in body) {
      setS((body as { screening: Screening | null }).screening);
      setLoadedAt(Date.now());
    }
  }, []);

  const load = useCallback(async () => {
    const res = await apiFetch('/api/screening');
    take(await res.json().catch(() => null));
  }, [take]);

  // The companion can start, pause or seek too, so look again now and then, and when the page is shown again, but not while it is hidden.
  useEffect(() => {
    void load();
    const again = () => { if (document.visibilityState !== 'hidden') void load(); };
    const timer = window.setInterval(again, 5_000);
    document.addEventListener('visibilitychange', again);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', again); };
  }, [load]);
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(tick);
  }, []);

  const position = s ? Math.min(s.durationMs || Infinity, s.positionMs + (s.status === 'playing' ? now - loadedAt : 0)) : 0;

  async function send(path: string, method: string, body?: object): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/screening${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const out = await res.json().catch(() => null);
      if (!res.ok) { setError((out && out.message) || 'That did not go through'); return false; }
      take(out);
      return true;
    } catch {
      setError('That did not go through');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const clock = (action: string, extra: object = {}) => void send('/clock', 'POST', { action, ...extra });

  async function pickFile(file: File | undefined) {
    if (!file) return;
    if (file.size > SUBTITLES_MAX_BYTES) { setError(TOO_BIG); return; }
    setError(null);
    setSubtitles(await file.text());
    if (!title.trim()) setTitle(file.name.replace(/\.(srt|vtt)$/i, ''));
  }

  const panel = cn('rounded-[var(--shape-surface)] border p-4', colors.panelBg, colors.panelBorder);
  const button = cn('flex items-center justify-center rounded-[var(--shape-control)] border transition active:scale-95 disabled:opacity-40', colors.panelBorder);
  const input = cn('min-w-0 rounded-[var(--shape-control)] border bg-transparent px-3 py-2 text-sm outline-none', colors.panelBorder, colors.textMain);
  const loading = !s || replacing;

  return (
    <AppShell title="Screening Room" icon={Clapperboard} onClose={onClose} themeConfig={themeConfig} themeMode={themeMode}>
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto scrollbar-hide">
        <section className={panel}>
          <div className={cn('text-[11px] font-semibold uppercase tracking-[.16em]', colors.textMuted)}>Now showing</div>
          <div className="mt-1 text-xl font-semibold leading-tight">{s ? s.title : 'Nothing loaded yet'}</div>
          {s ? (
            <>
              <div className="mt-4 flex items-baseline justify-center gap-2">
                <span className="font-mono text-5xl tabular-nums tracking-tight">{clockText(position)}</span>
                {s.durationMs > 0 && <span className={cn('font-mono text-sm tabular-nums', colors.textMuted)}>/ {clockText(s.durationMs)}</span>}
              </div>
              {s.durationMs > 0 && (
                <div className="mt-3 h-1.5 overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, currentColor 12%, transparent)' }}>
                  <div className="h-full rounded-full" style={{ width: `${Math.min(100, (position / s.durationMs) * 100)}%`, background: colors.accent }} />
                </div>
              )}
              <div className="mt-4 flex items-center justify-center gap-3">
                <button type="button" className={cn(button, 'h-12 w-12')} disabled={busy} onClick={() => clock('seek', { positionMs: Math.max(0, position - 10_000) })} aria-label="Back ten seconds">
                  <RotateCcw size={20} />
                </button>
                <button
                  type="button"
                  className={cn(button, 'h-16 w-16 rounded-full')}
                  style={{ background: colors.accent, color: 'var(--aerie-on-accent)', borderColor: colors.accent }}
                  disabled={busy}
                  onClick={() => clock(s.status === 'playing' ? 'pause' : 'start')}
                  aria-label={s.status === 'playing' ? 'Pause' : 'Play'}
                >
                  {s.status === 'playing' ? <Pause size={26} /> : <Play size={26} className="translate-x-0.5" />}
                </button>
                <button type="button" className={cn(button, 'h-12 w-12')} disabled={busy} onClick={() => clock('seek', { positionMs: position + 10_000 })} aria-label="Forward ten seconds">
                  <RotateCw size={20} />
                </button>
              </div>
              <form
                className="mt-4 flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const ms = parseClock(seekText);
                  if (ms === null) { setError('Type the time on your screen, like 42:10'); return; }
                  clock('seek', { positionMs: ms });
                  setSeekText('');
                }}
              >
                <input className={cn(input, 'flex-1')} inputMode="numeric" placeholder="Match my screen, e.g. 42:10" value={seekText} onChange={(e) => setSeekText(e.target.value)} />
                <button type="submit" className={cn(button, 'h-10 px-4 text-sm font-medium')} disabled={busy || !seekText.trim()}>Set</button>
              </form>
              <button type="button" className={cn('mt-3 text-xs underline', colors.textMuted)} disabled={busy} onClick={() => void send('', 'DELETE')}>End this screening</button>
            </>
          ) : (
            <p className={cn('mt-2 text-sm', colors.textMuted)}>Paste the subtitles for what you are watching, or pick an .srt or .vtt file. Turn them on where you watch too, and we read along.</p>
          )}
        </section>

        <section className={panel}>
          {s && !replacing ? (
            <button type="button" className={cn('text-[11px] font-semibold uppercase tracking-[.16em]', colors.textMuted)} onClick={() => setReplacing(true)}>Watch something else</button>
          ) : null}
          {loading && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (subtitles.length > SUBTITLES_MAX_BYTES) { setError(TOO_BIG); return; }
                void send('/load', 'POST', { title, subtitles }).then((ok) => { if (ok) { setTitle(''); setSubtitles(''); setReplacing(false); } });
              }}
            >
              <div className={cn('text-[11px] font-semibold uppercase tracking-[.16em]', colors.textMuted)}>What are we watching?</div>
              <input className={cn(input, 'w-full')} placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
              <textarea className={cn(input, 'h-32 w-full resize-none font-mono text-xs')} placeholder="Paste the subtitles here" value={subtitles} onChange={(e) => setSubtitles(e.target.value)} />
              <input ref={fileInput} type="file" accept=".srt,.vtt,text/vtt" className="hidden" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ''; }} />
              <div className="flex gap-2">
                <button type="button" className={cn(button, 'h-10 flex-1 gap-2 text-sm font-medium')} onClick={() => fileInput.current?.click()}><Upload size={15} /> Pick a file</button>
                <button type="submit" className={cn(button, 'h-10 flex-1 text-sm font-medium')} disabled={busy || !title.trim() || !subtitles.trim()}>{busy ? 'Loading…' : 'Load'}</button>
              </div>
            </form>
          )}
          {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        </section>
      </div>
    </AppShell>
  );
}
