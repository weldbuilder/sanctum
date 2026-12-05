import { describe, it, expect, vi } from 'vitest';
import { createReader, readMessage, readAloudError, MAX_SENT_FOR_SPEECH, type PlayingAudio } from './read-aloud-player';
import { claimSpeaker, formatClock, safeAudioUrl, seekTarget } from './audio-safe';
import { toPhoneMessage, voiceNotesOf } from '../aerie/adapter';

const tick = () => new Promise((r) => setTimeout(r, 0));
function rig(answer: (text: string) => { ok: boolean; status: number } | Promise<never> = () => ({ ok: true, status: 200 })) {
  const asked: string[] = [];
  const audios: Array<PlayingAudio & { paused: boolean; disposed: boolean }> = [];
  const reader = createReader({
    fetchSpeech: async (text, signal) => {
      asked.push(text);
      const r = await answer(text);
      if (signal.aborted) throw new Error('aborted');
      return { ...r, blob: async () => new Blob(['x']) };
    },
    makeAudio: () => {
      const audio = { paused: false, disposed: false, onended: null, onerror: null, play: async () => {}, pause() { this.paused = true; } } as PlayingAudio & { paused: boolean; disposed: boolean };
      audios.push(audio);
      return { audio, dispose: () => { audio.disposed = true; } };
    },
  });
  return { reader, asked, audios };
}

describe('read aloud', () => {
  it('loads, plays, and says which message is being read', async () => {
    const { reader, asked } = rig();
    const p = reader.start('m1', 'Hello there');
    expect(reader.get()).toMatchObject({ phase: 'loading', messageId: 'm1' });
    await p;
    expect(reader.get()).toMatchObject({ phase: 'playing', messageId: 'm1' });
    expect(asked).toEqual(['Hello there']);
    reader.stop();
  });
  it('a second tap on the same message stops it; the audio is paused and released', async () => {
    const { reader, audios } = rig();
    await reader.start('m1', 'Hello');
    await reader.start('m1', 'Hello');
    expect(reader.get().phase).toBe('idle');
    expect(audios[0].paused).toBe(true);
    expect(audios[0].disposed).toBe(true);
  });
  it('starting another message stops the first; only one speaks', async () => {
    const { reader, audios } = rig();
    await reader.start('m1', 'one');
    await reader.start('m2', 'two');
    expect(reader.get()).toMatchObject({ phase: 'playing', messageId: 'm2' });
    expect(audios[0].paused).toBe(true);
    expect(audios[1].paused).toBe(false);
    reader.stop();
  });
  it('a voice note (or anything else that claims the speaker) stops it', async () => {
    const { reader } = rig();
    await reader.start('m1', 'one');
    const stopNote = vi.fn();
    claimSpeaker(stopNote);
    expect(reader.get().phase).toBe('idle');
  });
  it('stop while it is still loading ends it, and the late answer is not played', async () => {
    let finish!: () => void;
    const { reader, audios } = rig(() => new Promise((r) => { finish = () => r({ ok: true, status: 200 } as never); }));
    const p = reader.start('m1', 'slow');
    reader.stop();
    finish();
    await p; await tick();
    expect(reader.get().phase).toBe('idle');
    expect(audios.length).toBe(0);
  });
  it('a refused request says why in one plain sentence, by status, and can be dismissed', async () => {
    for (const [status, words] of [[503, /not set up/], [400, /nothing in this message/], [401, /sign in/], [500, /did not work/]] as const) {
      const { reader } = rig(() => ({ ok: false, status }));
      await reader.start('m1', 'text');
      expect(reader.get().phase).toBe('error');
      expect(reader.get().error).toMatch(words);
      reader.dismiss();
      expect(reader.get().phase).toBe('idle');
    }
    expect(readAloudError(null)).toBe(readAloudError(500));
  });
  it('sends the whole message up to a cap far past what the server reads (so the server cuts, with the whole text in view), and nothing at all for blank text', async () => {
    const { reader, asked } = rig();
    expect(MAX_SENT_FOR_SPEECH).toBeGreaterThanOrEqual(1_000_000);
    await reader.start('m0', 'b'.repeat(150_000));
    expect(asked[0].length).toBe(150_000);
    reader.stop();
    await reader.start('m1', 'a'.repeat(MAX_SENT_FOR_SPEECH + 5000));
    expect(asked[1].length).toBe(MAX_SENT_FOR_SPEECH);
    reader.stop();
    await reader.start('m2', '   ');
    expect(asked.length).toBe(2);
    expect(reader.get().phase).toBe('error');
  });
});

describe('which audio addresses are played', () => {
  const U = '3f2a9c1e-0d2b-4c55-9d1e-0a1b2c3d4e5f';
  it('every shape the server produces for a stored file plays: /api/files/<uuid>, and behind /c/<companion id> in household mode', () => {
    for (const ok of [`/api/files/${U}`, ` /api/files/${U} `, `/c/echo/api/files/${U}`, `/c/a1-b2/api/files/${U}`, `/c/${'a'.repeat(32)}/api/files/${U}`, '/c/0/api/files/' + U]) expect(safeAudioUrl(ok), ok).not.toBeNull();
  });
  it('everything else is refused: other schemes, other hosts, other paths, and every way of reaching another path through this one', () => {
    for (const bad of [
      'javascript:alert(1)', 'data:audio/mp3;base64,AAA', 'http://example.com/a.mp3', 'https://cdn.example.com/a.mp3', '//evil.example/a.mp3', '/\\evil', 'blob:https://x/1', 'file:///etc/passwd', 'vbscript:x',
      '', '  ', '/a b', '/x/../y', 'https://', '/api/files/a\nb', null, undefined, 7, {},
      '/api/setup-status', '/api/files', '/api/files/', '/api/files/../setup-status', '/api/files/%2e%2e/%2e%2e/api/setup-status', '/api/files/%2E%2E%2Fsecret', '/api/files/a%2fb',
      '/api/files/%252e%252e/x', '/api/files/..', '/api/files/.', '/api/files/a/b', '/api/files/a?x=1', '/api/files/a#x', '/api/files/a\\b', '/api/files/\u202eevil', '/c/a/b/api/files/x', '/c//api/files/x',
      '/api/filesx/abc', '/x/api/files/abc', '/api/files/' + 'a'.repeat(300),
      // sibling routes and ids that are not the server's shape
      '/api/files/recent', '/api/files/browse', '/api/files/places', '/api/files/raw', '/api/files/read', '/api/files/abc.mp3', '/api/files/abc', `/api/files/${U}.`, `/api/files/${U}.mp3`, `/api/files/${U.toUpperCase()}`, `/api/files/${U}x`, `/api/files/${U.slice(1)}`,
      `/c/Echo/api/files/${U}`, `/c/-x/api/files/${U}`, `/c/${'a'.repeat(33)}/api/files/${U}`, `/c/echo/extra/api/files/${U}`, `/c//api/files/${U}`, `/c/ec ho/api/files/${U}`, `/c/echo/../api/files/${U}`, `/c/api/files/${U}`,
    ]) expect(safeAudioUrl(bad), String(bad)).toBeNull();
  });
  it('an uppercase uuid is not the shape the server makes (it makes lowercase), and a lowercase one with an uppercase letter anywhere is refused', () => {
    expect(safeAudioUrl('/api/files/ABCDEF12-0D2B-4C55-9D1E-0A1B2C3D4E5F')).toBeNull();
    expect(safeAudioUrl('/api/files/abcdef12-0d2b-4c55-9d1e-0a1b2c3d4e5F')).toBeNull();
    expect(safeAudioUrl('/api/files/abcdef12-0d2b-4c55-9d1e-0a1b2c3d4e5f')).not.toBeNull();
  });
  it('the sums of the player', () => {
    expect(formatClock(83.4)).toBe('1:23');
    expect(formatClock(NaN)).toBe('0:00');
    expect(formatClock(-5)).toBe('0:00');
    expect(seekTarget(5, 10)).toBe(5);
    expect(seekTarget(50, 10)).toBe(10);
    expect(seekTarget(-1, 10)).toBe(0);
    expect(seekTarget(3, 0)).toBe(0);
    expect(seekTarget(NaN, 10)).toBe(0);
  });
});

describe('a companion\'s voice note', () => {
  const row = (metadata: Record<string, unknown>, content = 'The words said') => ({ id: 'v1', thread_id: 't', role: 'companion', content, content_type: 'text', metadata, created_at: '2026-01-01T00:00:00Z', platform: 'web' }) as never;
  it('is played by its own player: its clip is not drawn as a file, and its words stay as the text', () => {
    const m = toPhoneMessage(row({ source: 'voice', attachments: [{ fileId: 'f', filename: 'voice-note.mp3', contentType: 'audio', url: '/api/files/f', mimeType: 'audio/mpeg' }] }));
    expect(m.voiceNotes).toEqual(['/api/files/f']);
    expect(m.content).toBe('The words said');
    expect(m.content).not.toContain('FILE');
  });
  it('a message with a picture and a clip keeps the picture as it was', () => {
    const m = toPhoneMessage(row({ attachments: [{ contentType: 'image', url: '/api/files/p.png' }, { contentType: 'audio', url: '/api/files/c.mp3' }] }));
    expect(m.voiceNotes).toEqual(['/api/files/c.mp3']);
    expect(m.content).toContain('[IMG]:/api/files/p.png');
  });
  it('no clip, no player', () => {
    expect(toPhoneMessage(row({})).voiceNotes).toBeUndefined();
    expect(voiceNotesOf(null)).toEqual([]);
    expect(voiceNotesOf({ attachments: [{ contentType: 'audio' }, null, 5] })).toEqual([]);
  });
});

describe('the speaker button sends the message\'s own text', () => {
  it('not the phone-cleaned words: "__init__" and "ls *.txt" go as written, and the attachment markers stay behind', () => {
    const started: Array<[string, string]> = [];
    const reader = { start: async (id: string, text: string) => { started.push([id, text]); } };
    expect(readMessage(reader, { id: 'a', content: 'run ls *.txt and __init__ [IMG]:/api/files/p.png', attachmentTail: '[IMG]:/api/files/p.png' })).toBe(true);
    expect(started).toEqual([['a', 'run ls *.txt and __init__']]);
  });
  it('and starts nothing for a message with nothing to say', () => {
    const started: unknown[] = [];
    expect(readMessage({ start: async (...a: unknown[]) => { started.push(a); } }, { id: 'b', content: '```\ncode\n```' })).toBe(false);
    expect(started).toEqual([]);
  });
});
