// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: single-companion speaker, gifs, voice notes.
// Bridges the Aerie message model to the phone's Message shape.
// Phase 2: synthesize the phone's inline content sentinels so the existing
// MessageBubble renders unchanged. A structured-segment refactor comes later.

import type { Message as AerieMessage, MessageSegment } from './protocol';
import type { Message as PhoneMessage } from '../types';
import { noteGuestAvatar } from '../lib/guest-avatars';
import { getSingleCompanionSlug } from '../lib/single-companion';

// Extract the emoji list from Aerie's structured metadata.reactions.
export function reactionsToEmojiList(metadata: Record<string, unknown> | null): string[] {
  if (!metadata || typeof metadata !== 'object') return [];
  const reactions = (metadata as { reactions?: unknown }).reactions;
  if (!Array.isArray(reactions)) return [];
  return reactions
    .map((r) => (r && typeof r === 'object' ? (r as { emoji?: string }).emoji : undefined))
    .filter((e): e is string => typeof e === 'string');
}

// Synthesize the phone's inline content sentinels from Aerie's content_type.
function synthesizeContent(km: AerieMessage): string {
  // Sanctum also has 'gif' rows, which the carried type does not list.
  switch (km.content_type as string) {
    case 'image':
      return km.content.startsWith('[IMG]:') ? km.content : `[IMG]: ${km.content}`;
    case 'audio':
      return km.content.startsWith('[VOICE]:') ? km.content : `[VOICE]: ${km.content}`;
    case 'file': {
      const name = (km.metadata as { filename?: string } | null)?.filename || 'file';
      return km.content.startsWith('[FILE:') ? km.content : `[FILE:${name}]: ${km.content}`;
    }
    case 'gif': {
      // A gif the companion sends has no text; its address is in the metadata. Only an https address is shown.
      const url = (km.metadata as { gif_url?: unknown } | null)?.gif_url;
      return typeof url === 'string' && /^https:\/\//i.test(url) ? `${km.content} [IMG]:${url}`.trim() : km.content;
    }
    default:
      return km.content;
  }
}

// Render metadata.attachments (files uploaded via /api/files) as the phone's
// inline content sentinels so MessageBubble shows them.
function sentinelFor(a: unknown): string {
  if (!a || typeof a !== 'object') return '';
  const att = a as { url?: string; filename?: string; contentType?: string; mimeType?: string };
  if (!att.url) return '';
  // A voice note is played by its own player (voiceNotesOf), not drawn as a file.
  if (isAudioAttachment(att)) return '';
  // A film is stored as a plain 'file', so it is told apart by its mime.
  if (att.mimeType?.startsWith('video/')) return ` [VIDEO]:${att.url}`;
  if (att.contentType === 'image') return ` [IMG]:${att.url}`;
  return ` [FILE:${att.filename || 'file'}]:${att.url}`;
}

function isAudioAttachment(att: { contentType?: string; mimeType?: string }): boolean {
  return att.contentType === 'audio' || (typeof att.mimeType === 'string' && att.mimeType.startsWith('audio/'));
}

/** The addresses of the voice notes a message carries (a companion's voice note stores its clip as an audio attachment). */
export function voiceNotesOf(metadata: Record<string, unknown> | null): string[] {
  const out: string[] = [];
  for (const a of attachmentList(metadata)) {
    const att = a as { url?: unknown; contentType?: string; mimeType?: string } | null;
    if (att && typeof att.url === 'string' && att.url && isAudioAttachment(att)) out.push(att.url);
  }
  return out;
}

function attachmentList(metadata: Record<string, unknown> | null): unknown[] {
  if (!metadata || typeof metadata !== 'object') return [];
  const atts = (metadata as { attachments?: unknown }).attachments;
  return Array.isArray(atts) ? atts : [];
}

function attachmentSentinels(metadata: Record<string, unknown> | null): string {
  return attachmentList(metadata).map(sentinelFor).join('');
}

/**
 * The sentinels of the attachments that name whose they are, per companion
 * slug (their person's ask, Nov 10 2026: a picture always landed on the last bubble of a
 * message, whoever took it). The voice splitter hangs each under that voice.
 */
function voiceTailsFor(metadata: Record<string, unknown> | null): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const a of attachmentList(metadata)) {
    const voice = a && typeof a === 'object' ? (a as { voice?: unknown }).voice : undefined;
    if (typeof voice !== 'string' || !voice) continue;
    const sentinel = sentinelFor(a);
    if (!sentinel) continue;
    out[voice] = `${out[voice] || ''}${sentinel}`;
  }
  return Object.keys(out).length ? out : undefined;
}

// A Discord message about their person that the companions did not answer carries
// why (ownerMention) and where (discordChannelName). This turns that into the
// same words the notification used, so the message their person tapped through to is
// recognizable in the thread. A kind the backend never writes gets no label.
function ownerMentionLabel(metadata: Record<string, unknown> | null): string | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const { ownerMention, discordChannelName } = metadata as {
    ownerMention?: unknown;
    discordChannelName?: unknown;
  };
  if (ownerMention !== 'mention' && ownerMention !== 'reply' && ownerMention !== 'name') return undefined;
  const what = ownerMention === 'reply' ? 'replied to you' : 'mentioned you';
  return typeof discordChannelName === 'string' && discordChannelName
    ? `${what} in #${discordChannelName}`
    : what;
}

// Pull the interleaved text/tool/thinking segments the backend persists in
// metadata.segments so finalized companion replies can show tool calls.
function extractSegments(metadata: Record<string, unknown> | null): MessageSegment[] | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const segs = (metadata as { segments?: unknown }).segments;
  if (!Array.isArray(segs) || segs.length === 0) return undefined;
  const valid = segs.filter(
    (s): s is MessageSegment =>
      !!s && typeof s === 'object' && typeof (s as { type?: unknown }).type === 'string',
  );
  return valid.length > 0 ? valid : undefined;
}

export function toPhoneMessage(km: AerieMessage): PhoneMessage {
  // The phone's Message model uses 'inbound' for the phone owner's own
  // messages and 'outbound' for the other party (see MessageBubble/App.tsx).
  const isOwnMessage = km.role === 'user';
  const direction: PhoneMessage['direction'] = isOwnMessage ? 'inbound' : 'outbound';
  const type: PhoneMessage['type'] = km.content_type === 'audio' ? 'voice' : 'text';
  // Discord-bridged messages carry the sender's Discord identity in
  // metadata; prefer the display name (what the server calls them) over
  // the raw username so guests render under their actual name.
  const discordMeta =
    km.platform === 'discord'
      ? (km.metadata as {
          discordUsername?: string;
          discordDisplayName?: string;
          discordAvatarUrl?: string;
          discordUserId?: string;
        } | null)
      : null;
  const discordUsername = discordMeta?.discordDisplayName || discordMeta?.discordUsername;
  noteGuestAvatar(discordMeta?.discordUserId, discordMeta?.discordAvatarUrl, km.created_at);
  const attachmentTail = attachmentSentinels(km.metadata).trim();
  const voiceNotes = voiceNotesOf(km.metadata);
  return {
    id: km.id,
    timestamp: km.created_at,
    direction,
    content: `${synthesizeContent(km)} ${attachmentTail}`.trim(),
    attachmentTail: attachmentTail || undefined,
    voiceNotes: voiceNotes.length > 0 ? voiceNotes : undefined,
    voiceTails: voiceTailsFor(km.metadata),
    read: km.read_at ? 1 : 0,
    // A timer's reminder is the house speaking, not a companion, so it sits in
    // the middle like any other system line.
    isSystem: km.role === 'system' || (km.metadata as { source?: unknown } | null)?.source === 'timer',
    type,
    reactions: reactionsToEmojiList(km.metadata),
    status: isOwnMessage ? 'read' : km.read_at ? 'read' : 'delivered',
    sender: km.role === 'system' ? (discordUsername || 'System') : undefined,
    senderAvatar: discordUsername ? discordMeta?.discordAvatarUrl : undefined,
    senderId: discordUsername ? discordMeta?.discordUserId : undefined,
    via: discordUsername ? 'Discord' : undefined,
    // Only a guest's message can be about their person; their own rows never are.
    mentionLabel: km.role === 'system' && discordUsername ? ownerMentionLabel(km.metadata) : undefined,
    // The oldest treehouse rows (May and early June 2026) predate both the
    // metadata and the voice headers, and name their author only in
    // companion_id, as a slug. Theirs, Oct 31 2026: a search hit landed on one
    // and we had no faces. A companion_id that is a uuid matches no slug.
    companionSlug: speakerSlug(km),
    segments: extractSegments(km.metadata),
    replyToId: km.reply_to_id ?? undefined,
    replyToPreview: km.reply_to_preview ?? undefined,
    editedAt: km.edited_at ?? undefined,
    transcript:
      type === 'voice'
        ? ((km.metadata as { transcript?: string } | null)?.transcript ?? undefined)
        : undefined,
    isVoiceInput: extractIsVoiceInput(km.metadata),
    prosody: extractProsody(km.metadata),
  };
}

/** Who spoke a message. Sanctum's rows carry no companion id, so a companion
 *  message with no slug of its own gets the single companion's. */
export function speakerSlug(km: AerieMessage, fallback: string | null = getSingleCompanionSlug()): string | undefined {
  const own = (km.metadata as { companionSlug?: unknown } | null)?.companionSlug;
  if (typeof own === 'string' && own) return own;
  const id = (km as { companion_id?: string | null }).companion_id;
  if (typeof id === 'string' && id) return id;
  return km.role === 'companion' && fallback ? fallback : undefined;
}

function extractIsVoiceInput(metadata: Record<string, unknown> | null): boolean | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const source = (metadata as { source?: unknown }).source;
  if (source === 'voice_mode') return true;
  const prosody = (metadata as { prosody?: unknown }).prosody;
  if (prosody && typeof prosody === 'object' && Object.keys(prosody).length > 0) return true;
  return undefined;
}

function extractProsody(metadata: Record<string, unknown> | null): Record<string, number> | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const prosody = (metadata as { prosody?: unknown }).prosody;
  if (!prosody || typeof prosody !== 'object' || Array.isArray(prosody)) return undefined;
  const entries = Object.entries(prosody as Record<string, unknown>)
    .filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

// A synthetic phone message for the in-progress streamed reply.
export function streamingToPhoneMessage(messageId: string, tokens: string): PhoneMessage {
  return {
    id: `streaming-${messageId}`,
    timestamp: new Date().toISOString(),
    direction: 'outbound',
    content: tokens,
    read: 1,
    type: 'text',
    status: 'delivered',
  };
}
