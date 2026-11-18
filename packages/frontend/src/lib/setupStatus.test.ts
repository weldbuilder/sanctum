import { describe, it, expect } from 'vitest';
import { identityLine, type SetupItem } from './setupStatus';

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

import { picturesMarker, roomMarker, tabMarkers, markerLabel } from './setupStatus';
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
  it('Mind takes the worse of the Mind and memory: not working right now beats needs setup', () => {
    expect(roomMarker(items, '/mind')).toMatchObject({ state: 'degraded' });
    expect(roomMarker(items, '/mind')!.item.id).toBe('memory');
  });
  it('a hidden room, or a hidden Generate button for pictures, shows no marker and its tab loses it too', () => {
    expect(roomMarker(items, '/files', ['files'])).toBeNull();
    expect(roomMarker(items, '/files', ['files.generate'])).toBeNull();
    expect(picturesMarker(items)?.state).toBe('needs_setup');
    expect(picturesMarker(items, ['files.generate'])).toBeNull();
    expect(roomMarker(items, '/mind', ['mind'])).toBeNull();
    expect(tabMarkers(items).mind?.state).toBe('degraded');
    expect(tabMarkers(items, ['mind', 'files']).mind).toBeUndefined();
    expect(tabMarkers(items, ['mind']).mind?.item.id).toBe('pictures');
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
