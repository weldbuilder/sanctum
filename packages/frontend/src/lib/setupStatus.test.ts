import { describe, it, expect } from 'vitest';
import type { SetupItem } from '@sanctum/shared';
import { identityLine } from './setupStatus';

const id = (over: Partial<SetupItem> = {}): SetupItem => ({ id: 'identity', label: 'Identity', state: 'needs_setup', hint: "Your companion's identity file still has blanks to fill in.", settings_tab: 'you', blanks: ['their name', 'your name', 'a line', 'a fourth'], ...over });

describe('identityLine', () => {
  it('says the hint and quotes the first three blanks', () => {
    expect(identityLine([id()])).toEqual({ hint: "Your companion's identity file still has blanks to fill in.", quoted: ['“their name”', '“your name”', '“a line”'] });
  });
  it('says nothing when nothing is left, or the status is not known yet', () => {
    expect(identityLine([id({ state: 'ready', blanks: undefined })])).toBeNull();
    expect(identityLine(null)).toBeNull();
    expect(identityLine([])).toBeNull();
  });
});

import { picturesMarker, roomMarker, tabMarkers, tabItems, markerLabel } from './setupStatus';
const mk = (id: string, state: SetupItem['state'], tab: SetupItem['settings_tab'] = 'mind'): SetupItem => ({ id, label: id, state, hint: `${id}.`, settings_tab: tab });

describe('markers', () => {
  const items = [mk('pictures', 'needs_setup'), mk('mind', 'needs_setup'), mk('memory', 'degraded'), mk('browser', 'ready', 'channels'), mk('discord', 'off', 'channels'), mk('google', 'degraded', 'channels')];
  it('a room shows a marker only for needs_setup or degraded; ready and off show none', () => {
    expect(roomMarker(items, '/files')?.state).toBe('needs_setup');
    expect(roomMarker(items, '/browser')).toBeNull();
    expect(roomMarker(items, '/home')).toBeNull();
    expect(roomMarker(null, '/files')).toBeNull();
    expect(roomMarker([mk('browser', 'off')], '/browser')).toBeNull();
  });
  it('the Mind room is about the Mind only: a memory problem marks Settings, not the room', () => {
    expect(roomMarker(items, '/mind')).toMatchObject({ state: 'needs_setup' });
    expect(roomMarker(items, '/mind')!.item.id).toBe('mind');
    expect(roomMarker([mk('mind', 'ready'), mk('memory', 'degraded')], '/mind')).toBeNull();
  });
  it('a hidden room, or a hidden Generate button for pictures, shows no marker and its tab loses it too', () => {
    expect(roomMarker(items, '/files', ['files'])).toBeNull();
    expect(roomMarker(items, '/files', ['files.generate'])).toBeNull();
    expect(picturesMarker(items)?.state).toBe('needs_setup');
    expect(picturesMarker(items, ['files.generate'])).toBeNull();
    expect(roomMarker(items, '/mind', ['mind'])).toBeNull();
    expect(tabMarkers(items).mind?.state).toBe('degraded');
    // hiding the Mind room (and Files) takes their markers away, but memory is a Settings matter and stays
    expect(tabMarkers(items, ['mind', 'files']).mind?.item.id).toBe('memory');
    expect(tabMarkers(items, ['mind']).mind?.item.id).toBe('memory');
    expect(tabMarkers([mk('mind', 'needs_setup'), mk('pictures', 'needs_setup')], ['mind', 'files']).mind).toBeUndefined();
  });
  it('a Settings tab is marked by the worst thing it fixes, and only by things that are not ready or off', () => {
    expect(tabMarkers(items).channels).toMatchObject({ state: 'degraded' });
    expect(tabMarkers([mk('discord', 'off', 'channels'), mk('browser', 'ready', 'channels')]).channels).toBeUndefined();
  });
  it('the label names the room and the words', () => {
    expect(markerLabel('Files', 'needs_setup')).toBe('Files, needs setup');
    expect(markerLabel('Mind', 'degraded')).toBe('Mind, not working right now');
  });
});

describe('what a Settings tab explains', () => {
  const items = [mk('pictures', 'needs_setup'), mk('memory', 'degraded'), mk('mind', 'needs_setup'), mk('summarizer', 'ready'), mk('discord', 'off', 'channels'), mk('fallback_brain', 'needs_setup', null), mk('google', 'needs_setup', 'status')];
  it('lists every marked item on the tab, not working first, and nothing for ready, off or an item with no tab', () => {
    expect(tabItems(items, 'mind').map((i) => i.id)).toEqual(['memory', 'pictures', 'mind']);
    expect(tabItems(items, 'channels')).toEqual([]);
    expect(tabItems(items, 'status').map((i) => i.id)).toEqual(['google']);
    expect(tabMarkers(items)).not.toHaveProperty('null');
    expect(Object.keys(tabMarkers(items)).sort()).toEqual(['mind', 'status']);
  });
  it('leaves out an item whose room is hidden', () => {
    expect(tabItems(items, 'mind', ['files', 'mind']).map((i) => i.id)).toEqual(['memory']);
  });
});
