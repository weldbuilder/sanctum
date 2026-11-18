import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { RouteErrorBoundary, RouteErrorCard } from './RouteErrorBoundary';
import { errorReport } from '../lib/clientErrors';

afterEach(() => vi.unstubAllGlobals());

describe('the error card', () => {
  const html = renderToStaticMarkup(<MemoryRouter><RouteErrorCard /></MemoryRouter>);
  it('says the screen hit a problem, with Reload and Back to Home, on the skins\' own plate', () => {
    expect(html).toContain('This screen hit a problem.');
    expect(html).toContain('>Reload</button>');
    expect(html).toMatch(/<a class="route-error-btn" href="\/home"[^>]*>Back to Home<\/a>/);
    expect(html).toContain('class="home-card route-error-card"');
  });
  it('uses tokens only: no hex colour', () => {
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(html).toContain('var(--skin-trim, var(--text-secondary))');
    expect(html).toContain('color: var(--surface-panel-text)');
  });
});

describe('the boundary', () => {
  it('shows the card once a child has thrown, and the children before', () => {
    expect(RouteErrorBoundary.getDerivedStateFromError(new Error('boom'))).toEqual({ error: expect.any(Error) });
    const ok = renderToStaticMarkup(<MemoryRouter><RouteErrorBoundary route="/files"><p>fine</p></RouteErrorBoundary></MemoryRouter>);
    expect(ok).toContain('<p>fine</p>');
    const b = new RouteErrorBoundary({ route: '/files' });
    b.state = { error: new Error('boom') };
    expect(renderToStaticMarkup(<MemoryRouter>{b.render()}</MemoryRouter>)).toContain('This screen hit a problem.');
  });

  it('posts the route and message once per error, even when React reports it twice', () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    const b = new RouteErrorBoundary({ route: '/files?x=1' });
    const err = new Error('boom');
    b.componentDidCatch(err);
    b.componentDidCatch(err);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/client-errors$/);
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body);
    expect(body.route).toBe('/files');
    expect(body.message).toBe('boom');
    b.componentDidCatch(new Error('another'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('caps the report: message 200, stack 20 lines', () => {
    const e = new Error('m'.repeat(400));
    e.stack = Array.from({ length: 40 }, (_, i) => `at f${i}`).join('\n');
    const r = errorReport(e, '/mind#top');
    expect(r.message).toHaveLength(200);
    expect(r.stack.split('\n')).toHaveLength(20);
    expect(r.route).toBe('/mind');
  });
});
