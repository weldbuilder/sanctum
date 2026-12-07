// GET /api/setup-status (session auth, per tenant): what is set up, what needs setting up, what is not working right now.
// The app reads it for its markers and notices (services/setup-status.ts says what each item means). Nothing in it is secret: ids, labels,
// a state and one sentence.
import { Router } from 'express';
import { currentSetupStatus, liveSources } from '../services/setup-status.js';

export const setupStatusRouter = Router();

setupStatusRouter.get('/', async (req, res) => {
  try {
    res.json(await currentSetupStatus(liveSources(req.app.locals)));
  } catch (err) {
    console.error('Setup status error:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Could not read the setup status.' });
  }
});
