import { describe, expect, it } from 'vitest';
import { HIDEABLE_ITEMS } from '@sanctum/shared';
import { hiddenNote, hideableForPath, navShown, routeGate, withShown } from './hidden';

describe('the hidden list', () => {
  it('offers rooms and Files features, never Home or Settings', () => {
    const ids = HIDEABLE_ITEMS.map(i => i.id);
    expect(ids).toEqual(['chat', 'notes', 'files', 'browser', 'command', 'mind', 'observatory', 'files.generated', 'files.stickers', 'files.references', 'files.generate']);
    expect(ids).not.toContain('home');
    expect(ids).not.toContain('settings');
  });
  it('switching an item off adds it, on removes it; the order is the list\'s own and an unknown id changes nothing', () => {
    expect(withShown([], 'mind', false)).toEqual(['mind']);
    expect(withShown(['mind'], 'chat', false)).toEqual(['chat', 'mind']);
    expect(withShown(['chat', 'mind'], 'chat', true)).toEqual(['mind']);
    expect(withShown(['mind'], 'mind', true)).toEqual([]);
    expect(withShown(['mind'], 'nope', false)).toEqual(['mind']);
    expect(withShown(['stale'], 'mind', false)).toEqual(['mind']);
  });
  it('maps a room route to its item; Home and Settings map to nothing', () => {
    expect(hideableForPath('/files')?.id).toBe('files');
    expect(hideableForPath('/canvas')?.id).toBe('notes');
    expect(hideableForPath('/mind/observatory')?.id).toBe('observatory');
    expect(hideableForPath('/home')).toBeNull();
    expect(hideableForPath('/settings')).toBeNull();
  });
  it('the note after a redirect is one plain sentence pair that says how to bring it back', () => {
    expect(hiddenNote('Files')).toBe('Files is hidden. Show it again in Settings, Look.');
  });
});

describe('a hidden room\'s route', () => {
  it('goes to Home with a note; a shown room, Home and Settings show; a room waits until the list is known', () => {
    expect(routeGate('/files', ['files'], true)).toEqual({ kind: 'redirect', note: 'Files is hidden. Show it again in Settings, Look.' });
    expect(routeGate('/mind/observatory', ['observatory'], true)).toMatchObject({ kind: 'redirect' });
    expect(routeGate('/files', ['mind'], true)).toEqual({ kind: 'show' });
    expect(routeGate('/files', [], false)).toEqual({ kind: 'wait' });
    expect(routeGate('/home', ['files', 'mind'], true)).toEqual({ kind: 'show' });
    expect(routeGate('/settings', ['files'], true)).toEqual({ kind: 'show' });
  });
  it('the menu drops a hidden room and keeps the rest; nothing is hidden by default', () => {
    expect(navShown('/files', ['files'])).toBe(false);
    expect(navShown('/chat', ['files'])).toBe(true);
    expect(navShown('/home', ['files'])).toBe(true);
    expect(navShown('/settings', ['files'])).toBe(true);
    for (const r of ['/home', '/chat', '/canvas', '/files', '/browser', '/command', '/mind', '/settings']) expect(navShown(r, [])).toBe(true);
  });
});
