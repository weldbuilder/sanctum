// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: dictation exports only.
// Public surface of the Aerie integration layer.

export type {
  Message as AerieMessage,
  Thread,
  ThreadSummary,
  PresenceStatus,
  Canvas,
  MessageSegment,
  SystemStatus,
  McpServerInfo,
  CommandRegistryEntry,
  ClientMessage,
  ServerMessage,
  Reaction,
} from './protocol';

export type { AerieState, ConnectionState, ToolEvent, ThinkingEvent, ContextUsage, AuthState } from './store';
export { getState, setState, useAerie } from './store';

export {
  useConnectionState,
  useAuth,
  useMessages,
  useThreads,
  useActiveThreadId,
  usePresence,
  useStatusWord,
  useStatuses,
  useUnreadCounts,
  useLastError,
  useContextUsage,
  useCompactionNotice,
  useRateLimitInfo,
  useLoadingThread,
  useCommandRegistry,
  useSystemStatus,
  useIsStreaming,
  useStreaming,
  useStreamingSegments,
  useTotalUnread,
  buildStreamingSegments,
} from './hooks';

export {
  connect,
  disconnect,
  proveAliveOrReconnect,
  watchLiveness,
  LIVENESS_PROBE,
  send,
  loadThread,
  loadThreadAround,
  loadThreads,
  loadOlderMessages,
  switchThread,
  createThread,
  pinThread,
  unpinThread,
  sendUserMessage,
  sendUserMessageToThread,
  deleteMessage,
  editMessage,
  regenerateMessage,
  addReaction,
  removeReaction,
  stopGeneration,
  sendCommand,
  mcpToggle,
  mcpReconnect,
  markRead,
  requestStatus,
  sendWatch,
  retryFailedSend,
  dismissFailedSend,
} from './socket';

export { toPhoneMessage, streamingToPhoneMessage, reactionsToEmojiList } from './adapter';
export { api, apiFetch, checkAuth, login, logout } from './api';
export {
  listEmojis,
  uploadEmoji,
  renameEmoji,
  deleteEmojiApi,
  syncEmojis,
  toCustomEmoji,
  listEmojiPacks,
} from './emojis';
export type { BackendEmoji } from './emojis';
export { loadStickers, getStickerPacks, resolveStickerRef, useStickerVersion } from './stickers';
export type { BackendSticker, BackendStickerPack } from './stickers';
export { AerieProvider } from './AerieProvider';
export { AerieLoginGate } from './AerieLoginGate';
export { fetchServerSettings, pushServerSettings, houseKeepsLinkedFiles, storeInlinePicture } from './settings-sync';
export type { ServerSettingsBlob } from './settings-sync';
export {
  startVoiceRecording,
  stopVoiceRecording,
  cancelVoiceRecording,
  clearTranscription,
  connectionLostWhileRecording,
  processingLost,
  isRecordingSupported,
  isVoiceRecording,
  discardOnServer,
} from './voice-recorder';
export type { VoiceRecordingMode, VoiceRecordingOptions } from './voice-recorder';
