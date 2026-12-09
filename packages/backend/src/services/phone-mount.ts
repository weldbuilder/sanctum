// The phone layout at /p/: the built packages/phone files, static, then its index.html for any other /p/ path (the app is one page).
// Household (tenant) mode is out of scope: /p/ answers one line saying so. Without a build, one line saying that.
import express, { Router, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const PHONE_TENANT_LINE = 'The Custom layout is not available for households yet.';
export const PHONE_NOT_BUILT_LINE = 'The Custom layout has not been built on this server. Run npm run build.';

const line = (res: Response, status: number, text: string): void => {
  res.status(status).type('text/plain').send(text);
};

/** The router for `app.use('/p', ...)`. `buildPaths` are the places the build may be (the first that exists is used, looked for on each request so a rebuild shows without a restart). */
export function phoneMount(opts: { buildPaths: string[]; tenantMode: boolean }): Router {
  const router = Router();
  if (opts.tenantMode) {
    router.use((_req: Request, res: Response) => line(res, 200, PHONE_TENANT_LINE));
    return router;
  }
  const buildDir = (): string | undefined => opts.buildPaths.find((p) => existsSync(join(p, 'index.html')));
  const statics = new Map<string, ReturnType<typeof express.static>>();
  router.use((req: Request, res: Response, next) => {
    const dir = buildDir();
    if (!dir) { line(res, 404, PHONE_NOT_BUILT_LINE); return; }
    let serve = statics.get(dir);
    if (!serve) { serve = express.static(dir, { index: false }); statics.set(dir, serve); }
    serve(req, res, (err?: unknown) => {
      if (err) { next(err); return; }
      // A file that is not there but looks like one (has an extension) is a 404, not the app; any other path is the app.
      if (req.method !== 'GET' && req.method !== 'HEAD') { line(res, 404, 'Not found'); return; }
      if (/\.[A-Za-z0-9]{1,8}$/.test(req.path)) { line(res, 404, 'Not found'); return; }
      res.sendFile(join(dir, 'index.html'));
    });
  });
  return router;
}
