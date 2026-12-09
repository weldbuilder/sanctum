// The Screening Room's routes. The person watches on their own service; Sanctum holds the subtitle cues and a clock.
//   screeningRouter (mounted at /api/screening, behind the session):
//     GET /                  the screening, or null
//     POST /load             {title, subtitles}  pasted text, or an .srt/.vtt file's contents; replaces what was loaded
//     POST /clock            {action: 'start' | 'pause' | 'seek', positionMs?}
//     DELETE /               end the screening
//   screeningInternalRouter (mounted at /api/internal/screening, internal token; the clock also behind the app-write gate):
//     GET /                  the screening, or null
//     GET /scene?lookbackMs  what is on screen now
//     GET /since             what was said since the last look (advances the mark)
//     POST /clock            the same as the person's
// There is no route that returns a cue after the clock: the read functions in services/screening.ts clamp.
import { Router, type Response } from 'express';
import { appWriteGate } from '../middleware/app-write.js';
import {
  ScreeningError, type Screening, currentScreening, endScreening, loadScreening, pauseClock, sceneAt, sceneSince, seekClock, startClock, DEFAULT_LOOKBACK_MS,
} from '../services/screening.js';

const STATUS = { too_large: 413, no_cues: 400, none: 404 } as const;

/** Run a screening call; a ScreeningError becomes its sentence and status, anything else is a 500. */
function reply(res: Response, run: () => unknown): void {
  try {
    res.json(run());
  } catch (e) {
    if (e instanceof ScreeningError) { res.status(STATUS[e.code]).json({ error: e.code, message: e.message }); return; }
    console.error('[Screening] failed:', e instanceof Error ? e.name : 'error');
    res.status(500).json({ error: 'screening_failed', message: 'The Screening Room could not do that.' });
  }
}

/** The companion is told where the clock is and nothing derived from the cues after it, so no runtime or length. */
const forCompanion = ({ durationMs: _durationMs, ...rest }: Screening) => rest;

/** The clock route, shared by both doors: start, pause, or seek to a position. Anything else is a 400. */
function clockRoute(view: (s: Screening) => unknown) {
  return (req: { body?: unknown }, res: Response): void => {
    const { action, positionMs } = (req.body ?? {}) as { action?: unknown; positionMs?: unknown };
    if (action === 'start') return reply(res, () => ({ screening: view(startClock()) }));
    if (action === 'pause') return reply(res, () => ({ screening: view(pauseClock()) }));
    if (action === 'seek' && typeof positionMs === 'number' && Number.isFinite(positionMs)) return reply(res, () => ({ screening: view(seekClock(positionMs)) }));
    res.status(400).json({ error: 'bad_request', message: 'action must be start, pause, or seek with a numeric positionMs (milliseconds)' });
  };
}

export const screeningRouter = Router();

screeningRouter.get('/', (_req, res) => reply(res, () => ({ screening: currentScreening() })));

screeningRouter.post('/load', (req, res) => {
  const { title, subtitles } = (req.body ?? {}) as { title?: unknown; subtitles?: unknown };
  if (typeof title !== 'string' || !title.trim() || typeof subtitles !== 'string' || !subtitles.trim()) {
    res.status(400).json({ error: 'bad_request', message: 'Give it a title and the subtitle text.' });
    return;
  }
  reply(res, () => ({ screening: loadScreening(title.trim().slice(0, 120), subtitles) }));
});

screeningRouter.post('/clock', clockRoute((s) => s));

screeningRouter.delete('/', (_req, res) => reply(res, () => { endScreening(); return { screening: null }; }));

export const screeningInternalRouter = Router();

screeningInternalRouter.get('/', (_req, res) => reply(res, () => { const s = currentScreening(); return { screening: s && forCompanion(s) }; }));

screeningInternalRouter.get('/scene', (req, res) => {
  const asked = Number(req.query.lookbackMs);
  reply(res, () => sceneAt(Number.isFinite(asked) ? asked : DEFAULT_LOOKBACK_MS));
});

screeningInternalRouter.get('/since', (_req, res) => reply(res, () => sceneSince()));

screeningInternalRouter.post('/clock', appWriteGate, clockRoute(forCompanion));
