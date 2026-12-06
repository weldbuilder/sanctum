// The voice-note player as it draws: an address that is not one of this house's own files makes no audio element at all (so nothing is fetched from
// anywhere just by the bubble being on screen), and says so; one that is gets its player.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mount, findAll, hooks } from '../../../frontend/src/test-helpers/hookRuntime';

let VoiceNotePlayer: (props: { url: string }) => any;
beforeAll(async () => {
  vi.resetModules();
  vi.doMock('react', async () => { const actual = await vi.importActual<typeof import('react')>('react'); return { ...actual, ...hooks, default: { ...actual, ...hooks } }; });
  ({ VoiceNotePlayer } = await import('./VoiceNotePlayer'));
});
afterAll(() => { vi.doUnmock('react'); vi.resetModules(); });

describe('VoiceNotePlayer', () => {
  it.each(['https://cdn.example.com/a.mp3', 'http://x.test/a.mp3', 'javascript:alert(1)', '/api/files/%2e%2e/%2e%2e/api/setup-status', '//evil.example/a.mp3'])('refuses %s: no audio element, and a line that says so', (url) => {
    const v = mount(VoiceNotePlayer, { url });
    expect(findAll(v.tree(), (e) => e.type === 'audio')).toEqual([]);
    expect(findAll(v.tree(), (e) => 'data-voice-note-refused' in e.props).length).toBe(1);
  });
  it('plays a stored file of this house, with a scrubber, and loads only its metadata until it is played', () => {
    const v = mount(VoiceNotePlayer, { url: '/api/files/3f2a9c1e-0d2b-4c55-9d1e-0a1b2c3d4e5f' });
    const audio = findAll(v.tree(), (e) => e.type === 'audio')[0];
    expect(audio.props.src).toBe('/api/files/3f2a9c1e-0d2b-4c55-9d1e-0a1b2c3d4e5f');
    expect(audio.props.preload).toBe('metadata');
    expect(findAll(v.tree(), (e) => e.props.type === 'range' && e.props['aria-label'] === 'Seek in voice note').length).toBe(1);
  });
});
