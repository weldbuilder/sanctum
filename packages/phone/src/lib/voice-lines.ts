// The sentences voice typing shows, chosen by a machine-readable reason and never by matching the wording of an error. Each is plain and blames no one.
// A reason comes from the server (idle, too_long, no_audio, not_configured, no_speech, failed) or from the phone itself (the rest).

export type VoiceReason =
  | 'idle' | 'too_long' | 'busy' | 'server_busy' | 'lost' | 'too_fast' | 'no_audio' | 'not_configured' | 'no_speech' | 'failed'
  | 'words_lost' | 'mic_blocked' | 'no_mic' | 'connection' | 'offline' | 'start_failed' | 'unsupported';

const LINES: Record<VoiceReason, string> = {
  words_lost: 'Your words were lost: the connection dropped, or the answer took too long, before they came back. Tap the mic to try again.',
  mic_blocked: 'The microphone is blocked. Allow it for this page in your browser or phone settings, then tap the mic to try again.',
  no_mic: 'No microphone was found. Check that one is connected and that no other app is using it.',
  no_speech: 'No speech was heard. Try again a little closer to the microphone.',
  not_configured: 'Voice typing is missing its speech key, so it cannot turn your words into text. The key goes in Sanctum\'s settings.',
  no_audio: 'Nothing was recorded. Tap the mic and try again.',
  connection: 'The connection dropped, so this recording was not kept. Tap the mic to try again.',
  offline: 'You are offline, so voice typing can\'t start.',
  lost: 'The connection dropped during that recording, so it was lost. Tap the mic to try again.',
  too_fast: 'That recording sent audio faster than the server accepts, so it was stopped. Tap the mic to try again.',
  server_busy: 'Sanctum is busy turning other recordings into text. Tap the mic to try again in a moment.',
  busy: 'Your earlier recordings are still being turned into text. Tap the mic to try again in a moment.',
  idle: 'The recording stopped because no sound was arriving.',
  too_long: 'The recording stopped because it ran too long. Try a shorter one.',
  failed: 'The recording could not be turned into text. Tap the mic to try again.',
  start_failed: 'The recording could not start. Tap the mic to try again.',
  unsupported: 'This browser can\'t record audio, so voice typing is not available here.',
};

export const isVoiceReason = (r: unknown): r is VoiceReason => typeof r === 'string' && Object.prototype.hasOwnProperty.call(LINES, r);

/** The most characters of a server's own words that are shown, when no reason says what to say. */
export const MAX_RAW_VOICE_TEXT = 300;

/**
 * The one sentence for an error. A known reason always decides it. Without one, the server's own words are shown only when there are some and
 * they are short enough to be a sentence; otherwise a general line. A provider's raw text never gets here by choice: the server says
 * `failed` for it and logs the rest.
 */
export function plainVoiceError(raw: string | undefined | null, reason?: string | null): string {
  if (isVoiceReason(reason)) return LINES[reason];
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text !== '' && text.length <= MAX_RAW_VOICE_TEXT) return text;
  return LINES.failed;
}

/** The reasons that are the app's own words about the line the person is on, shown without an error colour or a retry nudge. */
export const NO_RETRY_REASONS: readonly VoiceReason[] = ['offline', 'unsupported'];
