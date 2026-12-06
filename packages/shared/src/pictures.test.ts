import { describe, it, expect } from 'vitest';
import { leaveOutInlinePictures, isDeviceLocalPath } from './pictures.js';

// The phone layout and the server both run this one copy, so one table of cases is the agreement between them.
const CAP = 256 * 1024;
const picture = (bytes: number, kind = 'jpeg') => `data:image/${kind};base64,${'A'.repeat(bytes)}`;

describe('leaveOutInlinePictures', () => {
  it('a 444 KB wallpaper does not go to the house, and a palette change still fits under its cap', () => {
    const theme = { id: 'nord', wallpaper: picture(444 * 1024), lockScreenWallpaper: picture(30 * 1024, 'png'), wallpapers: [picture(1000), picture(2000)], modeWallpapers: { dark: { wallpaper: picture(5000) }, light: { wallpaper: '/api/files/abc' } } };
    const sent = leaveOutInlinePictures({ theme, contacts: { echo: { name: 'Echo', avatar: picture(300 * 1024) } }, appSettings: { clock: 'big' } }) as any;
    expect(JSON.stringify(sent).length).toBeLessThan(CAP);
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
});
