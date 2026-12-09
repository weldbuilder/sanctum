// The Screening Room on the phone: what it shows once something is loaded, what the controls send, and the paste-or-upload form when nothing is.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { mount, findAll, click, hooks, type Mounted } from '../../../frontend/src/test-helpers/hookRuntime';

const calls: { url: string; method: string; body: any }[] = [];
let screening: any = null;
let offline = false;
vi.mock('../aerie', () => ({
  apiFetch: async (url: string, init: { method?: string; body?: string } = {}) => {
    if (offline && init.method) throw new Error('network');
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined });
    return { ok: true, json: async () => ({ screening }) };
  },
}));
vi.mock('./AppShell', () => ({ AppShell: ({ children }: { children: unknown }) => children }));

let ScreeningApp: (props: any) => any;
beforeAll(async () => {
  vi.resetModules();
  vi.doMock('react', async () => { const actual = await vi.importActual<typeof import('react')>('react'); return { ...actual, ...hooks, default: { ...actual, ...hooks } }; });
  ({ ScreeningApp } = await import('./ScreeningApp'));
});
afterAll(() => { vi.doUnmock('react'); vi.resetModules(); });

const themeColors = { textMuted: 'm', textMain: 't', accent: 'a', panelBg: 'b', panelBorder: 'c' };
const props = { onClose: () => {}, themeConfig: { light: themeColors, dark: themeColors }, themeMode: 'dark' };
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const textOf = (node: any): string => (node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node) : Array.isArray(node) ? node.map(textOf).join(' ') : textOf(node.props?.children));
const byLabel = (v: Mounted, label: string) => findAll(v.tree(), (e) => e.props['aria-label'] === label)[0];
let view: Mounted;

beforeEach(() => {
  calls.length = 0;
  offline = false;
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('window', { setInterval, clearInterval });
});
afterEach(() => { view?.unmount(); vi.unstubAllGlobals(); });

describe('with a screening loaded', () => {
  beforeEach(() => { screening = { title: 'Echo and Sam', status: 'paused', positionMs: 62_000, durationMs: 3_600_000 }; });

  it('shows the title and the position, and play, pause-by-the-same-button and the seek box send the clock actions', async () => {
    view = mount(ScreeningApp, props);
    await flush();
    const text = textOf(view.tree());
    expect(text).toContain('Echo and Sam');
    expect(text).toContain('1:02');
    click(byLabel(view, 'Play'));
    await flush();
    expect(calls.at(-1)).toMatchObject({ url: '/api/screening/clock', method: 'POST', body: { action: 'start' } });
    findAll(view.tree(), (e) => e.type === 'input')[0].props.onChange({ target: { value: '42:10' } });
    findAll(view.tree(), (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} }); // read again: the state change drew a new form
    await flush();
    expect(calls.at(-1)?.body).toEqual({ action: 'seek', positionMs: 2_530_000 });
  });

  it('sends no seek for a time that is not S, M:SS or H:MM:SS, and says so', async () => {
    view = mount(ScreeningApp, props);
    await flush();
    for (const bad of ['0x10', '1e3', '42:99', '1:']) {
      calls.length = 0;
      findAll(view.tree(), (e) => e.type === 'input')[0].props.onChange({ target: { value: bad } });
      findAll(view.tree(), (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} });
      await flush();
      expect(calls.filter((c) => c.method === 'POST'), bad).toEqual([]);
      expect(textOf(view.tree())).toContain('Type the time on your screen');
    }
  });

  it('ends the screening', async () => {
    view = mount(ScreeningApp, props);
    await flush();
    const end = findAll(view.tree(), (e) => e.type === 'button' && textOf(e).includes('End this screening'))[0];
    click(end);
    await flush();
    expect(calls.at(-1)).toMatchObject({ url: '/api/screening', method: 'DELETE' });
  });
});

describe('with nothing loaded', () => {
  it('offers paste and upload, and sends the title and text to load', async () => {
    screening = null;
    view = mount(ScreeningApp, props);
    await flush();
    expect(textOf(view.tree())).toContain('Nothing loaded yet');
    expect(findAll(view.tree(), (e) => e.type === 'input' && e.props.type === 'file')[0].props.accept).toContain('.srt');
    findAll(view.tree(), (e) => e.type === 'input' && e.props.placeholder === 'Title')[0].props.onChange({ target: { value: 'Echo and Sam' } });
    findAll(view.tree(), (e) => e.type === 'textarea')[0].props.onChange({ target: { value: '1\n00:00:01,000 --> 00:00:02,000\nHi\n' } });
    findAll(view.tree(), (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} });
    await flush();
    expect(calls.at(-1)).toMatchObject({ url: '/api/screening/load', method: 'POST', body: { title: 'Echo and Sam', subtitles: '1\n00:00:01,000 --> 00:00:02,000\nHi\n' } });
  });

  it('refuses a file over 1 MB with the server\'s sentence before reading it, and shows a network failure as one line', async () => {
    screening = null;
    view = mount(ScreeningApp, props);
    await flush();
    const text = vi.fn(async () => 'never read');
    findAll(view.tree(), (e) => e.type === 'input' && e.props.type === 'file')[0].props.onChange({ target: { files: [{ size: 1_000_001, name: 'big.srt', text }], value: '' } });
    await flush();
    expect(text).not.toHaveBeenCalled();
    expect(textOf(view.tree())).toContain('over 1 MB, far more than a film needs');
    offline = true;
    findAll(view.tree(), (e) => e.type === 'input' && e.props.placeholder === 'Title')[0].props.onChange({ target: { value: 'Echo and Sam' } });
    findAll(view.tree(), (e) => e.type === 'textarea')[0].props.onChange({ target: { value: '1\n00:00:01,000 --> 00:00:02,000\nHi\n' } });
    findAll(view.tree(), (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} });
    await flush();
    expect(textOf(view.tree())).toContain('That did not go through');
  });
});
