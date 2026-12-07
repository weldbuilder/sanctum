import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { MindRoom } from './MindView';

const hiddenCalls = vi.hoisted(() => ({ n: 0, enabled: null as boolean | null }));
// Server rendering reads a zustand store's initial state only, so the Mind store is stood in for here.
vi.mock('../store/mind', () => ({ useMindStore: (pick: (s: object) => unknown) => pick({ enabled: hiddenCalls.enabled, data: null, fetchSurface: () => Promise.resolve() }) }));
vi.mock('../store/hidden', () => ({ useHidden: (pick: (s: { ids: string[] }) => unknown) => { hiddenCalls.n++; return pick({ ids: [] }); } }));

const room = (enabled: boolean, data: Parameters<typeof MindRoom>[0]['data']) => renderToStaticMarkup(<MemoryRouter><MindRoom enabled={enabled} data={data} /></MemoryRouter>);
const NOT = 'Not connected yet.';

describe('the Mind room with nothing behind it', () => {
  it('shows the room, one "Not connected yet" line and the way to Settings, when the Mind is off', () => {
    const out = room(false, { enabled: false });
    expect(out).toContain('the observatory');
    expect(out).toContain(NOT);
    expect(out).toMatch(/href="\/settings\?tab=mind"[^>]*>Open settings/);
    expect((out.match(/Not connected yet/g) ?? []).length).toBe(1);
  });
  it('says the same, once, when the Mind is on but no cache has landed', () => {
    const out = room(true, { enabled: true, weather: null, night: null, surface: null });
    expect((out.match(/Not connected yet/g) ?? []).length).toBe(1);
    expect(out).not.toContain('nothing fills this room yet');
  });
  it('invents nothing: no weather words, drive bars or dream text appear', () => {
    const out = room(false, { enabled: false }).split('<style>')[0];
    for (const w of ['valence', 'resting toward', 'seed', 'startle', 'orphan']) expect(out).not.toContain(w);
  });
});

describe('the Mind room with some data', () => {
  it('shows what is there and "Not connected yet" only in the sections that have no data', () => {
    const out = room(true, { enabled: true, weather: { texture: 'clear', valence: 0.4, at: new Date().toISOString() }, night: null, surface: null });
    expect(out).toContain('clear');
    expect(out).toContain('valence +0.4');
    const sections = out.split('<section').slice(1);
    const labelled = (l: string) => sections.find(x => x.includes(`aria-label="${l.replace("'", '&#x27;')}"`)) ?? '';
    expect(labelled('the weather')).not.toContain('Not connected yet');
    for (const l of ['the drives', "last night's dream", 'risen from the deep', "what's moving beneath"]) expect(labelled(l)).toContain(NOT);
  });
  it('a dreamless night with the cache present is quiet, not "not connected"', () => {
    const out = room(true, { enabled: true, weather: { texture: 'clear', at: new Date().toISOString() }, night: { dream: null, risen: [], at: new Date().toISOString() }, surface: null });
    const dream = out.split('<section').slice(1).find(x => x.includes('last night&#x27;s dream'));
    expect(dream).toBeUndefined();
  });
});

describe('the Observatory', () => {
  it('stays when the Mind is off: the same "Not connected yet" line and the way to Settings, no redirect', async () => {
    const { ObservatoryOff } = await import('./observatory/ObservatoryView');
    const out = renderToStaticMarkup(<MemoryRouter><ObservatoryOff /></MemoryRouter>);
    expect(out).toContain('Not connected yet.');
    expect(out).toMatch(/href="\/settings\?tab=mind"[^>]*>Open settings/);
    expect(out).toContain('the observatory');
    expect(out).toContain('href="/mind"');
  });
  it('is drawn in the room\'s own frame and on a panel (the skins\' plate), with its own tokens and no new hex', async () => {
    const { ObservatoryOff } = await import('./observatory/ObservatoryView');
    const out = renderToStaticMarkup(<MemoryRouter><ObservatoryOff /></MemoryRouter>);
    expect(out).toContain('class="ob-panel ob-off"');
    expect(out).toContain('.observatory-view {');
    expect(out).toContain('.ob-scroll {');
    const own = out.slice(out.indexOf('.ob-off {'));
    expect(own).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(own).toContain('var(--surface-panel-text');
  });
  it('the door to it in the Mind room is there, and gone when the Observatory is hidden', () => {
    const open = renderToStaticMarkup(<MemoryRouter><MindRoom enabled={false} data={{ enabled: false }} /></MemoryRouter>);
    const shut = renderToStaticMarkup(<MemoryRouter><MindRoom enabled={false} data={{ enabled: false }} observatoryHidden /></MemoryRouter>);
    expect(open).toContain('href="/mind/observatory"');
    expect(shut.split('<style>')[0]).not.toContain('/mind/observatory');
  });
});

describe('opening the Mind room directly', () => {
  it('calls the same hooks while the Mind store has not answered as after it has (else React throws on the next render)', async () => {
    const { MindView } = await import('./MindView');
    const hiddenReads = (): number => { hiddenCalls.n = 0; renderToStaticMarkup(<MemoryRouter><MindView /></MemoryRouter>); return hiddenCalls.n; };
    hiddenCalls.enabled = null;
    const whileLoading = hiddenReads();
    hiddenCalls.enabled = false;
    expect(whileLoading).toBe(hiddenReads());
    expect(whileLoading).toBeGreaterThan(0);
  });
});
