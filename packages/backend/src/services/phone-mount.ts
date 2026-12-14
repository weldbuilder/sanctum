// The phone layout at /p/: the built packages/phone files, static, then its index.html for any other /p/ path (the app is one page).
// Tenant mode: each companion has its own phone at its own address (household `/c/<id>/p/`, per-tenant its host's `/p/`), with its own
// installable identity: the page and `manifest.webmanifest` carry that companion's name, icon, id, start URL and scope. The build's
// files (`/p/assets/...`) are the same for every companion and are served to anyone. Household `/p/` with no companion opens the house.
import express, { Router, type Request, type Response } from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PHONE_NOT_BUILT_LINE = 'The Custom layout has not been built on this server. Run npm run build.';

/** The companion a phone page is for: its path prefix (`/c/<id>` in household mode, '' on its own host), name and icon URL. */
export interface PhoneIdentity { prefix: string; name: string; icon: string | null }

const line = (res: Response, status: number, text: string): void => {
  res.status(status).type('text/plain').send(text);
};
const attr = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The web app manifest for one companion: its own id and scope, so a device installs each companion as its own app. */
export function phoneManifest(who: PhoneIdentity): Record<string, unknown> {
  const at = `${who.prefix}/p/`;
  return {
    name: who.name, short_name: who.name, description: `${who.name}, in the phone layout.`,
    id: at, start_url: at, scope: at,
    display: 'standalone', background_color: '#151319', theme_color: '#151319', orientation: 'portrait',
    icons: [
      ...(who.icon ? [{ src: who.icon, sizes: 'any', purpose: 'any' }] : []),
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  };
}

/** The built page, made this companion's: its title, home-screen name, icon and manifest. */
export function phonePage(html: string, who: PhoneIdentity): string {
  const name = attr(who.name);
  let out = html
    .replace(/<title>[^<]*<\/title>/, `<title>${name}</title>`)
    .replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]*"/, `$1${name}"`)
    .replace(/(<link rel="manifest" href=")[^"]*"/, `$1${attr(who.prefix)}/p/manifest.webmanifest"`);
  if (who.icon) out = out.replace(/(<link rel="apple-touch-icon"[^>]*href=")[^"]*"/, `$1${attr(who.icon)}"`);
  return out;
}

/** The router for `app.use('/p', ...)`. `buildPaths` are the places the build may be (the first that exists is used, looked for on each request so a
 *  rebuild shows without a restart). `identity` is given in tenant mode: the companion of the request, or null when there is none (household `/p/`). */
export function phoneMount(opts: { buildPaths: string[]; identity?: (req: Request) => PhoneIdentity | null }): Router {
  const router = Router();
  const buildDir = (): string | undefined => opts.buildPaths.find((p) => existsSync(join(p, 'index.html')));
  const statics = new Map<string, ReturnType<typeof express.static>>();
  router.use((req: Request, res: Response, next) => {
    const dir = buildDir();
    if (!dir) { line(res, 404, PHONE_NOT_BUILT_LINE); return; }
    const who = opts.identity ? opts.identity(req) : undefined;
    if (who && req.method === 'GET' && req.path === '/manifest.webmanifest') {
      res.type('application/manifest+json').set('Cache-Control', 'no-cache').send(JSON.stringify(phoneManifest(who)));
      return;
    }
    let serve = statics.get(dir);
    if (!serve) { serve = express.static(dir, { index: false }); statics.set(dir, serve); }
    serve(req, res, (err?: unknown) => {
      if (err) { next(err); return; }
      // A file that is not there but looks like one (has an extension) is a 404, not the app; any other path is the app.
      if (req.method !== 'GET' && req.method !== 'HEAD') { line(res, 404, 'Not found'); return; }
      if (/\.[A-Za-z0-9]{1,8}$/.test(req.path)) { line(res, 404, 'Not found'); return; }
      if (who === undefined) { res.sendFile(join(dir, 'index.html')); return; }
      if (who === null) { res.redirect(302, '/'); return; } // no companion named: the house chooses one
      res.type('html').set('Cache-Control', 'no-cache').send(phonePage(readFileSync(join(dir, 'index.html'), 'utf8'), who));
    });
  });
  return router;
}
