// Modified for Sanctum, 2026: print the sign-in address, keep listening if no browser opens or it blocks, and say plainly when the port is busy.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function escapeHtml(value) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, (ch) => map[ch]);
}
function htmlPage(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p></body></html>`;
}

function parseRedirectUri(redirectUri) {
  let url;
  try {
    url = new URL(redirectUri);
  } catch {
    throw new Error('redirect URI must be a valid URL');
  }
  if (url.protocol !== 'http:') throw new Error('redirect URI must use http');
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('redirect URI hostname must be localhost or 127.0.0.1');
  if (!url.port || !/^\d+$/.test(url.port)) throw new Error('redirect URI must include an explicit numeric port');
  if (!url.pathname || url.pathname === '/') throw new Error('redirect URI must include a callback pathname');
  return url;
}

function openSystemBrowser(url) {
  if (process.platform === 'darwin') return execFileAsync('/usr/bin/open', [url], { maxBuffer: 1024 * 1024 });
  if (process.platform === 'win32') return execFileAsync('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, maxBuffer: 1024 * 1024 });
  return execFileAsync('xdg-open', [url], { maxBuffer: 1024 * 1024 });
}

export function createOAuthFlow({ fetch, now = () => Date.now(), openUrl = openSystemBrowser, randomState = () => randomUUID(), maxRequests = 6, timeoutMs = 5 * 60 * 1000 } = {}) {
  if (typeof fetch !== 'function') throw new Error('fetch is required');

  async function start({ clientId, clientSecret, redirectUri, scope }) {
    const parsed = parseRedirectUri(redirectUri);
    const state = randomState();
    let settled = false;
    let requests = 0;
    let server;
    let timer;
    let resolveResult;
    let rejectResult;
    const result = new Promise((resolve, reject) => { resolveResult = resolve; rejectResult = reject; });

    const settle = (payload, isError = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { server.close(); } catch {}
      queueMicrotask(() => { if (isError) rejectResult(payload); else resolveResult(payload); });
    };
    const fail = (message) => { settle(message instanceof Error ? message : new Error(message), true); };

    server = createServer(async (req, res) => {
      requests += 1;
      if (requests > maxRequests) {
        res.writeHead(429, { 'content-type': 'text/html; charset=utf-8' });
        res.end(htmlPage('OAuth failed', 'Too many requests were received.'));
        fail('OAuth request limit exceeded');
        return;
      }
      const remote = req.socket?.remoteAddress;
      if (remote !== '127.0.0.1' && remote !== '::ffff:127.0.0.1' && remote !== '::1') {
        res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' });
        res.end(htmlPage('OAuth failed', 'Invalid remote address.'));
        fail('Invalid OAuth remote address');
        return;
      }
      if (req.method !== 'GET' || req.url === undefined) {
        res.writeHead(405, { 'content-type': 'text/html; charset=utf-8' });
        res.end(htmlPage('OAuth failed', 'Unsupported request.'));
        return;
      }
      const url = new URL(req.url, `http://127.0.0.1:${parsed.port}`);
      if (url.pathname !== parsed.pathname) {
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
        res.end(htmlPage('OAuth failed', 'Callback path mismatch.'));
        return;
      }
      if (url.searchParams.get('state') !== state) {
        res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
        res.end(htmlPage('OAuth failed', 'State mismatch.'));
        fail('OAuth state mismatch');
        return;
      }
      const error = url.searchParams.get('error');
      if (error) {
        res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
        res.end(htmlPage('OAuth failed', `Authorization failed: ${error}`));
        fail(`OAuth denied: ${error}`);
        return;
      }
      const code = url.searchParams.get('code');
      if (!code) {
        res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
        res.end(htmlPage('OAuth failed', 'Missing authorization code.'));
        fail('OAuth code missing');
        return;
      }
      const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
      const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const tokenRes = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { Authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' }, body });
      const tokenText = await tokenRes.text();
      let tokenData = null;
      try { tokenData = tokenText ? JSON.parse(tokenText) : null; } catch {}
      if (!tokenRes.ok) {
        res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' });
        res.end(htmlPage('OAuth failed', 'Token exchange failed.'));
        fail(`Token exchange failed (${tokenRes.status})`);
        return;
      }
      const refreshToken = tokenData?.refresh_token;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(htmlPage('Spotify connected', 'You may close this browser window.'));
      settle({ code, refreshToken, accessToken: tokenData?.access_token ?? null, expiresIn: tokenData?.expires_in ?? null });
    });

    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(Number(parsed.port), '127.0.0.1', resolve); }).catch((error) => {
      throw new Error(error?.code === 'EADDRINUSE' ? `Port ${parsed.port} is already in use. Close what is using it, or store a redirect-uri with a free port (and add that address to your Spotify app).` : `Cannot listen on 127.0.0.1:${parsed.port}: ${error?.code ?? 'unknown error'}`);
    });
    timer = setTimeout(() => fail('OAuth timeout'), timeoutMs);
    const authUrl = new URL('https://accounts.spotify.com/authorize');
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('scope', scope);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('state', state);
    const opener = openUrl === null ? openSystemBrowser : openUrl;
    process.stderr.write(`Sign in at this address (a browser that can reach 127.0.0.1:${parsed.port} will do):\n${authUrl}\n`);
    // Not awaited: a browser that stays open (a text browser) must not hold up the listener, and it is closed once sign-in ends.
    const opening = Promise.resolve(opener(authUrl.toString()));
    opening.catch((err) => process.stderr.write(`No browser could be opened here (${String(err?.message ?? err).split('\n')[0]}). Open the address above yourself; still listening.\n`));
    return result.finally(() => { clearTimeout(timer); opening.child?.kill(); });
  }

  return { parseRedirectUri, start, openSystemBrowser };
}
