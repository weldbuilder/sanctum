// Skill library routes (docs/SKILLS.md). Mounted only in effect while `skills.library` is on; otherwise every route answers 404.
//
// The person's routes sit behind the session alone: the internal token must never publish, approve, roll back or retire, or a companion could
// share its own skill unreviewed. The companion's routes sit behind the internal token, and those that write also behind the app-write switch.
//
//   GET  /api/skill-library                         session   live skills with versions and authors, proposals waiting, the ledger
//   POST /api/skill-library/core                    session   {from, name?}  publish the companion's own skill `from` as core (a new version if it exists)
//   POST /api/skill-library/promote                 session   {name, version?}  a shared version becomes core as it is (author and provenance kept)
//   POST /api/skill-library/proposals/:id/approve   session   the proposal becomes the shared skill's next version
//   POST /api/skill-library/proposals/:id/reject    session
//   POST /api/skill-library/rollback                session   {tier, name, version}
//   POST /api/skill-library/retire                  session   {tier, name}
//   POST /api/skill-library/adopt | /drop           session   {name}  for this companion
//   GET  /api/internal/skill-library                internal  what this companion sees, tier by tier (the discovery call)
//   POST /api/internal/skill-library/propose        internal + app-write   {name, note?}  offer one of its own skills to the shared tier
//   POST /api/internal/skill-library/adopt | /drop  internal + app-write   {name}
import { Router, type NextFunction, type Request, type Response } from 'express';
import { join } from 'node:path';
import { authMiddleware } from '../middleware/auth.js';
import { internalOnly } from '../middleware/internal-token.js';
import { appWriteGate } from '../middleware/app-write.js';
import { getSanctumConfig } from '../config.js';
import { companionId } from '../tenancy/context.js';
import {
  SkillLibraryError, adopt, approve, drop, libraryRoot, promote, libraryState, propose, publishCore, readLedger, reject, retire, rollback, skillsFor,
} from '../services/skill-library.js';

export const skillLibraryRouter = Router();
export const skillLibraryInternalRouter = Router();

type Locals = { root: string; personal: string };
const ctx = (res: Response) => res.locals as Locals;

function enabled(_req: Request, res: Response, next: NextFunction): void {
  const cfg = getSanctumConfig();
  const root = libraryRoot(cfg);
  if (!root) { res.status(404).json({ error: 'skill_library_off' }); return; }
  Object.assign(res.locals, { root, personal: join(cfg.agent.cwd, '.claude', 'skills') });
  next();
}

/** Run one library call and answer with its result; a refusal is a 400/404/409 with its sentence. */
const handle = (fn: (req: Request, l: Locals) => unknown) => (req: Request, res: Response): void => {
  try { res.json({ ok: true, result: fn(req, ctx(res)) ?? null }); } catch (e) {
    if (!(e instanceof SkillLibraryError)) { console.error('[skill-library]', e); res.status(500).json({ error: 'skill_library_failed' }); return; }
    res.status(e.code === 'unknown' || e.code === 'not_pending' ? 404 : e.code === 'taken' ? 409 : 400).json({ error: e.code, detail: e.message });
  }
};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const tierOf = (v: unknown): 'core' | 'shared' => (v === 'core' ? 'core' : 'shared');

skillLibraryRouter.use(authMiddleware, enabled);
skillLibraryRouter.get('/', handle((_req, l) => {
  const { live, versions, proposals, adopted } = libraryState(l.root);
  return {
    skills: skillsFor(l.root, companionId(), l.personal),
    library: [...live.values()].map((s) => ({
      ...s,
      versions: [...(versions.get(`${s.tier}/${s.name}`) ?? new Map()).entries()].map(([version, author]) => ({ version, author })),
      adoptedBy: [...adopted.entries()].filter(([, names]) => names.has(s.name)).map(([c]) => c),
    })),
    proposals: [...proposals.entries()].map(([id, p]) => ({ id, ...p })),
    companion: companionId(),
    ledger: readLedger(l.root).slice(-200).reverse(),
  };
}));
skillLibraryRouter.post('/core', handle((req, l) => {
  const from = str(req.body?.from);
  return publishCore(l.root, str(req.body?.name) || from, join(l.personal, from));
}));
skillLibraryRouter.post('/promote', handle((req, l) => promote(l.root, str(req.body?.name), req.body?.version === undefined ? undefined : Number(req.body.version))));
skillLibraryRouter.post('/proposals/:id/approve', handle((req, l) => approve(l.root, String(req.params.id))));
skillLibraryRouter.post('/proposals/:id/reject', handle((req, l) => reject(l.root, String(req.params.id))));
skillLibraryRouter.post('/rollback', handle((req, l) => rollback(l.root, tierOf(req.body?.tier), str(req.body?.name), Number(req.body?.version))));
skillLibraryRouter.post('/retire', handle((req, l) => retire(l.root, tierOf(req.body?.tier), str(req.body?.name))));
skillLibraryRouter.post('/adopt', handle((req, l) => adopt(l.root, companionId(), str(req.body?.name), 'person')));
skillLibraryRouter.post('/drop', handle((req, l) => drop(l.root, companionId(), str(req.body?.name), 'person')));

skillLibraryInternalRouter.use(internalOnly, enabled);
skillLibraryInternalRouter.get('/', handle((_req, l) => skillsFor(l.root, companionId(), l.personal)));
skillLibraryInternalRouter.post('/propose', appWriteGate, handle((req, l) => {
  const name = str(req.body?.name);
  return { proposal: propose(l.root, companionId(), name, join(l.personal, name), str(req.body?.note) || undefined) };
}));
skillLibraryInternalRouter.post('/adopt', appWriteGate, handle((req, l) => adopt(l.root, companionId(), str(req.body?.name), companionId())));
skillLibraryInternalRouter.post('/drop', appWriteGate, handle((req, l) => drop(l.root, companionId(), str(req.body?.name), companionId())));
