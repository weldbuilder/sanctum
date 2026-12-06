/**
 * Why the server ended a voice recording itself, and the one sentence each reason is shown as. The server sends only the reason; the
 * client words it from this table, so no server or provider text is ever shown. A new reason is one new line here, and the compiler
 * then flags every place that has to know about it.
 * 'busy': this connection's own earlier recordings are still being turned into text. 'server_busy': the whole app is busy with
 * other recordings. 'lost': a frame named a recording this connection never had. 'too_fast': frames arrived faster than the allowance.
 * 'failed': the speech provider did not turn it into text (or took too long).
 */
export type VoiceEndReason = 'idle' | 'too_long' | 'busy' | 'server_busy' | 'lost' | 'too_fast' | 'failed';

export const VOICE_END_NOTICES: Record<VoiceEndReason, string> = {
  idle: 'The recording stopped because no sound was arriving. Tap the mic to try again.',
  too_long: 'That recording reached the length limit, so it was stopped.',
  busy: 'Your earlier recordings are still being turned into text. Tap the mic to try again in a moment.',
  server_busy: 'Sanctum is busy turning other recordings into text. Tap the mic to try again in a moment.',
  too_fast: 'That recording was arriving faster than it could be taken in, so it was stopped. Tap the mic to try again.',
  failed: 'That recording could not be turned into text. Tap the mic to try again.',
  lost: 'The connection dropped during that recording, so it was lost. Tap the mic to try again.',
};

/** A string that is one of the table's own keys (not 'toString' and the like, and not a non-string whose text looks like one). */
export function isVoiceEndReason(x: unknown): x is VoiceEndReason {
  return typeof x === 'string' && Object.prototype.hasOwnProperty.call(VOICE_END_NOTICES, x);
}
