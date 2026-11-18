import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { clipPrompt, PICTURES_NEEDS_SETUP, generateError, readGenerated, shareError, statusReason } from './imageGen';

describe('image generation helpers', () => {

  it('turns status into one reason line, or none when offered', () => {
    expect(statusReason(null)).toBeNull();
    expect(statusReason({ configured: true, offered: true })).toBeNull();
    expect(statusReason({ configured: false, offered: false, reason: 'not_configured' }))
      .toBe('Picture making needs a provider and its key.');
    expect(statusReason({ configured: true, offered: false, reason: 'app_write_off' }))
      .toBe('Companion app writes are off in Settings → permissions');
  });


  it('maps provider error classes to a line', () => {
    const e = (detail: string) => generateError(502, { error: 'provider_error', provider: 'runware', detail });
    expect(e('content_blocked')).toBe('The provider refused this prompt');
    expect(e('auth')).toBe('Provider key was rejected');
    expect(e('billing')).toBe('Provider account is out of credit');
    expect(e('rate_limit')).toBe('Rate limited, try again in a minute');
    expect(e('timeout')).toBe('The provider took too long');
    expect(e('server')).toBe('Generation failed');
    expect(e('network')).toBe('Generation failed');
    expect(generateError(504, null)).toBe('The provider took too long');
    expect(generateError(400, { error: 'prompt_required' })).toBe('Write a prompt first');
    expect(generateError(403, null)).toContain('Companion app writes are off');
    expect(generateError(409, null)).toBe('Picture making needs a provider and its key.');
    expect(generateError(500, null)).toBe('Generation failed');
  });

  it('says what a failed share means', () => {
    expect(shareError(404)).toBe('No open chat to share into');
    expect(shareError(404, { error: 'thread_not_found' })).toBe('No open chat to share into');
    expect(shareError(404, { error: 'file_not_found' })).toBe('That file is gone');
    expect(shareError(500)).toBe('Could not share to chat (500)');
  });

  it('reads generated items newest first and tolerates both list shapes', () => {
    const files = [
      { fileId: 'a', filename: 'a.png', size: 5, createdAt: '2026-01-01T00:00:00Z', meta: { source: 'image-gen', prompt: 'old', provider: 'runware', createdAt: '2026-01-01T00:00:00Z' } },
      { fileId: 'b', filename: 'b.png', size: 7, createdAt: '2026-02-01T00:00:00Z', meta: { prompt: 'new', provider: 'replicate', createdAt: '2026-02-01T00:00:00Z' } },
      { filename: 'no-id.png' },
    ];
    const urlOf = (id: string) => `/api/files/${id}`;
    const a = readGenerated({ files }, urlOf);
    expect(a.map(x => x.id)).toEqual(['b', 'a']);
    expect(a[0]).toMatchObject({ url: '/api/files/b', prompt: 'new', provider: 'replicate', size: 7 });
    expect(readGenerated(files, urlOf)).toHaveLength(2);
    expect(readGenerated(null, urlOf)).toEqual([]);
  });

  it('reads the references a picture was drawn from (none for a plain one, junk dropped)', () => {
    const urlOf = (id: string) => id;
    const [a, b] = readGenerated({ files: [
      { fileId: 'a', meta: { createdAt: '2', references: ['Echo', 4, 'Sam'] } },
      { fileId: 'b', meta: { createdAt: '1' } },
    ] }, urlOf);
    expect(a.references).toEqual(['Echo', 'Sam']);
    expect(b.references).toEqual([]);
  });

  it('clips a prompt to one line', () => {
    expect(clipPrompt('a\n  b')).toBe('a b');
    expect(clipPrompt('x'.repeat(100), 10)).toBe('xxxxxxxxx…');
  });
});

describe('the Generate button area says what the status endpoint says', () => {
  it('the not-configured line is the backend hint for pictures, word for word', () => {
    const backend = readFileSync(new URL('../../../../backend/src/services/setup-status.ts', import.meta.url), 'utf8');
    expect(backend).toContain(`'${PICTURES_NEEDS_SETUP}'`);
  });
});
