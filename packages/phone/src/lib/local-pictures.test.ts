// Pictures stay on the device that chose them: they are left out of what is sent to the house, and put back when the house's copy is read.
import { describe, it, expect } from 'vitest';
import { leaveOutInlinePictures, keepLocalPictures } from './local-pictures';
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
    expect(sent.theme.modeWallpapers).toEqual({ light: { wallpaper: '/api/files/abc' } }); // a link is not a picture: it goes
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

describe('keepLocalPictures', () => {
  it("the house's copy has no picture, so this device's own stay", () => {
    const local = { id: 'tokyo', wallpaper: picture(50), modeWallpapers: { dark: { wallpaper: picture(60) } }, wallpapers: [picture(1), picture(2)] };
    const server = { id: 'nord', modeWallpapers: { light: { wallpaper: '/api/files/x' } } };
    const merged = keepLocalPictures(server, local) as any;
    expect(merged.id).toBe('nord');                    // the house wins for everything else
    expect(merged.wallpaper).toBe(local.wallpaper);
    expect(merged.wallpapers).toEqual(local.wallpapers);
    expect(merged.modeWallpapers).toEqual({ light: { wallpaper: '/api/files/x' }, dark: { wallpaper: local.modeWallpapers.dark.wallpaper } });
  });

  it("a picture the house does hold is not replaced, and a name the house has dropped stays dropped", () => {
    const merged = keepLocalPictures({ a: { avatar: '/api/files/1' } }, { a: { avatar: picture(5), name: 'Echo' }, b: { avatar: picture(6) } }) as any;
    expect(merged.a).toEqual({ avatar: '/api/files/1' });
    expect(merged.b).toEqual({ avatar: picture(6) });  // a contact only this device has keeps its picture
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
