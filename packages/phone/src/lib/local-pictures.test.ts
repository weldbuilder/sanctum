// Pictures stay on the device that chose them: they are left out of what is sent to the house, and put back when the house's copy is read.
import { describe, it, expect } from 'vitest';
import { leaveOutInlinePictures, keepLocalPictures, isDeviceLocalPath } from './local-pictures';
import { makeSyncNotifier, SYNC_FAILED_MESSAGE } from './sync-notice';

const CAP = 256 * 1024;
const picture = (bytes: number, kind = 'jpeg') => `data:image/${kind};base64,${'A'.repeat(bytes)}`;

describe('leaveOutInlinePictures', () => {
  it('a 444 KB wallpaper does not go to the house, and a palette change still fits under its cap', () => {
    const theme = { id: 'nord', wallpaper: picture(444 * 1024), lockScreenWallpaper: picture(30 * 1024, 'png'), wallpapers: [picture(1000), picture(2000)], modeWallpapers: { dark: { wallpaper: picture(5000) }, light: { wallpaper: '/api/files/abc' } } };
    const sent = leaveOutInlinePictures({ theme, contacts: { echo: { name: 'Echo', avatar: picture(300 * 1024) } }, appSettings: { clock: 'big' } }) as any;
    expect(Buffer.byteLength(JSON.stringify(sent))).toBeLessThan(CAP);
    expect(sent.theme.id).toBe('nord');
    expect(sent.theme.wallpaper).toBeUndefined();
    expect(sent.theme.lockScreenWallpaper).toBeUndefined();
    expect(sent.theme.wallpapers).toBeUndefined();            // a list with a picture in it is left out whole, not half-sent
    expect(sent.theme.modeWallpapers).toBeUndefined();        // only pictures were in it: nothing left to send
    expect(sent.contacts.echo).toEqual({ name: 'Echo' });  // the contact stays, without the picture
    expect(sent.appSettings).toEqual({ clock: 'big' });
  });

  it('does not change what it was given, and leaves ordinary strings (even ones that mention data:) alone', () => {
    const blob = { theme: { wallpaper: picture(10) }, note: 'data: not a picture', n: 3, flag: false, none: null };
    const copy = JSON.parse(JSON.stringify(blob));
    const sent = leaveOutInlinePictures(blob) as any;
    expect(blob).toEqual(copy);
    expect(sent).toEqual({ note: 'data: not a picture', n: 3, flag: false, none: null });
  });
});

describe('what stays on the device', () => {
  it('the wallpapers, the custom emoji and your own picture are never sent, links in them included; the per-mode slideshow switch is not a picture and goes', () => {
    const sent = leaveOutInlinePictures({ theme: { id: 'nord', wallpaper: '/api/files/a', lockScreenWallpaper: '/api/files/b', wallpapers: ['/api/files/c'], slideshowEnabled: true, modeWallpapers: { dark: { wallpapers: ['/api/files/z'], slideshowEnabled: true }, light: { wallpaper: '/api/files/y' } } }, appSettings: { customEmojis: [{ shortcode: 'x', url: '/api/files/d' }], userAvatar: '/api/files/e', userAvatarColor: '#fff', osName: 'Mine' } }) as any;
    expect(sent).toEqual({ theme: { id: 'nord', slideshowEnabled: true, modeWallpapers: { dark: { slideshowEnabled: true } } }, appSettings: { userAvatarColor: '#fff', osName: 'Mine' } });
  });

  it('only at the places the settings keep them: the same names elsewhere are ordinary settings', () => {
    for (const path of [['theme', 'wallpaper'], ['theme', 'lockScreenWallpaper'], ['theme', 'wallpapers'], ['theme', 'modeWallpapers', 'dark', 'wallpapers'], ['theme', 'modeWallpapers', 'light', 'wallpaper'], ['appSettings', 'userAvatar'], ['appSettings', 'customEmojis']]) expect(isDeviceLocalPath(path), path.join('.')).toBe(true);
    for (const path of [['appSettings', 'wallpaper'], ['theme', 'userAvatar'], ['contacts', 'echo', 'userAvatar'], ['theme', 'modeWallpapers', 'dark', 'slideshowEnabled'], ['theme', 'modeWallpapers', 'wallpapers'], ['appSettings', 'nested', 'customEmojis'], ['extras', 'wallpaper']]) expect(isDeviceLocalPath(path), path.join('.')).toBe(false);
    const sent = leaveOutInlinePictures({ appSettings: { nested: { wallpaper: 'preset-1' }, wallpapers: ['k'] }, contacts: { echo: { userAvatar: '/api/files/me' } } }) as any;
    expect(sent).toEqual({ appSettings: { nested: { wallpaper: 'preset-1' }, wallpapers: ['k'] }, contacts: { echo: { userAvatar: '/api/files/me' } } });
  });

  it('two devices: B saves with empty lists, and A, reading the house, keeps its own wallpapers, emoji and picture (links in them too)', () => {
    const a = { theme: { id: 'tokyo', wallpapers: ['data:image/png;base64,AAAA', 'data:image/png;base64,BBBB', '/api/files/x'] }, appSettings: { customEmojis: [{ shortcode: 'x', url: 'data:image/png;base64,CCCC' }], userAvatar: 'data:image/png;base64,DDDD', osName: 'A' } };
    const b = { theme: { id: 'nord', wallpapers: [] as string[] }, appSettings: { customEmojis: [] as unknown[], userAvatar: undefined, osName: 'B' } };
    const house = leaveOutInlinePictures(b) as any;       // what B's save leaves at the house
    const readByA = { theme: keepLocalPictures(house.theme, a.theme, ['theme']), appSettings: keepLocalPictures(house.appSettings, a.appSettings, ['appSettings']) } as any;
    expect(readByA.theme.id).toBe('nord');               // the rest follows the house
    expect(readByA.appSettings.osName).toBe('B');
    expect(readByA.theme.wallpapers).toEqual(a.theme.wallpapers);
    expect(readByA.appSettings.customEmojis).toEqual(a.appSettings.customEmojis);
    expect(readByA.appSettings.userAvatar).toBe(a.appSettings.userAvatar);
  });

  it('a house copy from before (carrying empty lists, or a value) never replaces the device\'s own', () => {
    const local = { wallpapers: ['/api/files/x'], wallpaper: '/api/files/w' };
    expect(keepLocalPictures({ wallpapers: [], wallpaper: '', n: 1 }, local, ['theme'])).toEqual({ ...local, n: 1 });
    expect(keepLocalPictures({ wallpapers: ['/api/files/other'] }, local, ['theme'])).toMatchObject({ wallpapers: ['/api/files/x'] });
    const own = { customEmojis: [{ shortcode: 'x' }], userAvatar: '/api/files/me' };
    expect(keepLocalPictures({ customEmojis: [], userAvatar: '' }, own, ['appSettings'])).toEqual(own);
  });

  it('a per-mode slideshow keeps the device\'s own pictures while its on/off switch follows the house', () => {
    const local = { modeWallpapers: { dark: { wallpapers: ['/api/files/mine'], slideshowEnabled: false } } };
    const house = { modeWallpapers: { dark: { slideshowEnabled: true } } };
    expect(keepLocalPictures(house, local, ['theme'])).toEqual({ modeWallpapers: { dark: { wallpapers: ['/api/files/mine'], slideshowEnabled: true } } });
  });

  it('a mode the house has no entry for keeps the device\'s own wallpapers (links too)', () => {
    const local = { modeWallpapers: { dark: { wallpapers: ['/api/files/mine'], slideshowEnabled: true } } };
    expect(keepLocalPictures({ modeWallpapers: { light: { slideshowEnabled: false } } }, local, ['theme'])).toEqual({ modeWallpapers: { light: { slideshowEnabled: false }, dark: local.modeWallpapers.dark } });
  });

  it('a device with none of its own leaves the house copy as it is', () => {
    expect(keepLocalPictures({ wallpapers: ['/api/files/other'] }, {}, ['theme'])).toEqual({ wallpapers: ['/api/files/other'] });
  });
});

describe('keepLocalPictures', () => {
  it("the house's copy has no picture, so this device's own stay", () => {
    const local = { id: 'tokyo', wallpaper: picture(50), modeWallpapers: { dark: { wallpaper: picture(60) } }, wallpapers: [picture(1), picture(2)] };
    const server = { id: 'nord', modeWallpapers: { light: { wallpaper: '/api/files/x' } } };
    const merged = keepLocalPictures(server, local, ['theme']) as any;
    expect(merged.id).toBe('nord');                    // the house wins for everything else
    expect(merged.wallpaper).toBe(local.wallpaper);
    expect(merged.wallpapers).toEqual(local.wallpapers);
    expect(merged.modeWallpapers.dark).toEqual(local.modeWallpapers.dark);
  });

  it("a picture the house does hold is not replaced, and a contact only this device has keeps its picture", () => {
    const merged = keepLocalPictures({ a: { avatar: '/api/files/1' } }, { a: { avatar: picture(5), name: 'Echo' }, b: { avatar: picture(6) } }, ['contacts']) as any;
    expect(merged.a).toEqual({ avatar: '/api/files/1' });
    expect(merged.b).toEqual({ avatar: picture(6) });
  });
});

describe('telling the person when the house did not take the settings', () => {
  it('speaks once for a run of failures, plainly, and again after a save has worked', () => {
    const said: string[] = [];
    const saved = makeSyncNotifier((m) => said.push(m));
    saved(false); saved(false); saved(false);
    expect(said).toEqual([SYNC_FAILED_MESSAGE]);
    saved(true);
    saved(false);
    expect(said).toHaveLength(2);
    expect(SYNC_FAILED_MESSAGE).toMatch(/this phone/i);
    expect(SYNC_FAILED_MESSAGE).not.toMatch(/\b4\d\d\b|\b5\d\d\b|error code/i);
  });
});
