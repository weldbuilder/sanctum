import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VoiceEndedNotice } from './VoiceEndedNotice';
import { transcriptionFromStatus, voiceEndedNotice } from './voiceSession';

describe('the notice when the server ends a recording', () => {
  it('is a plain sentence by reason, in the composer notice element', () => {
    const idle = renderToStaticMarkup(<VoiceEndedNotice reason="idle" />);
    expect(idle).toBe('<div class="upload-error" role="status" data-testid="voice-ended-notice">The recording stopped because no sound was arriving. Tap the mic to try again.</div>');
    const long = renderToStaticMarkup(<VoiceEndedNotice reason="too_long" />);
    expect(long).toContain('class="upload-error" role="status"');
    expect(long).toContain('That recording reached the length limit, so it was stopped.');
  });
  it('shows nothing without a reason', () => {
    expect(renderToStaticMarkup(<VoiceEndedNotice reason={null} />)).toBe('');
    expect(renderToStaticMarkup(<VoiceEndedNotice reason={undefined} />)).toBe('');
    expect(voiceEndedNotice('whatever' as never)).toBeNull();
  });
  it('the sentences carry no jargon, no blame and no raw text', () => {
    for (const r of ['idle', 'too_long', 'busy', 'server_busy', 'lost', 'too_fast', 'failed'] as const) {
      const t = voiceEndedNotice(r)!;
      expect(t).not.toMatch(/error|fail|invalid|exceed|timeout|server|websocket|you (did|should)/i);
    }
  });
});

describe('transcriptionFromStatus', () => {
  it('keeps a known reason and drops one it has no sentence for', () => {
    expect(transcriptionFromStatus({ status: 'error', error: 'Recording ended', reason: 'idle' }).reason).toBe('idle');
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: 'too_long' }).reason).toBe('too_long');
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: 'busy' }).reason).toBe('busy');
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: 'lost' }).reason).toBe('lost');
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: 'server_busy' }).reason).toBe('server_busy');
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: 'too_fast' }).reason).toBe('too_fast');
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: 'failed' }).reason).toBe('failed');
    expect(transcriptionFromStatus({ status: 'error', error: 'x', reason: 'weird' }).reason).toBeNull();
    expect(transcriptionFromStatus({ status: 'error', error: 'No speech detected' }).reason).toBeNull();
  });
  it('processing and complete carry no reason', () => {
    expect(transcriptionFromStatus({ status: 'processing' })).toEqual({ status: 'processing', text: null, error: null, reason: null });
    expect(transcriptionFromStatus({ status: 'complete', text: 'hi Sam' })).toEqual({ status: 'complete', text: 'hi Sam', error: null, reason: null });
  });
});
