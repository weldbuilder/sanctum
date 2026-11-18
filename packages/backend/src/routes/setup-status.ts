// GET /api/setup-status (session auth, per tenant): what is set up, what needs setting up, what is not working right now.
// The app reads it for its markers and notices (services/setup-status.ts says what each item means). Nothing in it is secret: ids, labels,
// a state and one sentence.
import { Router } from 'express';
import { identityBlanksNow } from '../services/identity/blanks.js';
import { currentSetupStatus, liveSources, type SetupSources } from '../services/setup-status.js';

export const setupStatusRouter = Router();

/** Tests replace the sources; the app uses its own services. */
export const setupStatusHooks: { sources?: (locals: Record<string, any>) => SetupSources } = {};

setupStatusRouter.get('/', async (req, res) => {
  try {
    const src = setupStatusHooks.sources?.(req.app.locals) ?? liveSources(req.app.locals, identityBlanksNow);
    res.json(await currentSetupStatus(src));
  } catch (err) {
    console.error('Setup status error:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Could not read the setup status.' });
  }
});
