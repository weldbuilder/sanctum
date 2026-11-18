// POST /api/client-errors: the app tells the server that a screen hit a problem, so the log says which one.
//
// Session auth (it sits behind authMiddleware in api.ts), a small rate limit, and a body of at most 4 KB. It writes ONE log line,
// `[client-error] route=/files message=... stack=...`, and answers 204. What it keeps is only code-level: the path (no query, no hash),
// the error's message (cut to 200 characters), and at most the first 20 lines of the stack, each cut to 200. Nothing else in the body is read,
// so a person's text, a name or a token a page held can never reach the log through this route.
import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';

export const CLIENT_ERROR_BODY_MAX = 4096;
export const CLIENT_ERROR_STACK_LINES = 20;
const MESSAGE_MAX = 200;
const LINE_MAX = 200;
const ROUTE_MAX = 80;

/** Control characters out, whitespace collapsed, then cut: one safe piece of a log line. */
function clean(v: unknown, max: number): string {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** The pathname only, from whatever the page sent; anything that is not a path is "unknown". */
export function cleanRoute(v: unknown): string {
  const path = clean(v, 300).split(/[?#]/)[0];
  return /^\/[A-Za-z0-9/_.\-]*$/.test(path) ? path.slice(0, ROUTE_MAX) : 'unknown';
}

/** The first 20 lines of a stack, each cut, joined on one line. */
export function cleanStack(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.split('\n').slice(0, CLIENT_ERROR_STACK_LINES).map((l) => clean(l, LINE_MAX)).filter(Boolean).join(' | ');
}

/** The one log line for a report. Tests read it. */
export function clientErrorLine(body: unknown): string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const stack = cleanStack(b.stack);
  return `[client-error] route=${cleanRoute(b.route)} message=${JSON.stringify(clean(b.message, MESSAGE_MAX))}${stack ? ` stack=${JSON.stringify(stack)}` : ''}`;
}

export const clientErrorLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: { error: 'Too many reports, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
  validate: { trustProxy: false },
});

export const clientErrorsRouter = Router();

clientErrorsRouter.post('/', clientErrorLimiter, (req: Request, res: Response) => {
  const declared = Number(req.headers['content-length']);
  let size = Number.isFinite(declared) ? declared : 0;
  if (!size) { try { size = Buffer.byteLength(JSON.stringify(req.body ?? {})); } catch { size = CLIENT_ERROR_BODY_MAX + 1; } }
  if (size > CLIENT_ERROR_BODY_MAX) { res.status(413).json({ error: 'Report too large.' }); return; }
  console.warn(clientErrorLine(req.body));
  res.status(204).end();
});
