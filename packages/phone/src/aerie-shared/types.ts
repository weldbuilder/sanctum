// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: unused types removed.
// Database types — mirror the SQLite schema

export interface Thread {
  id: string;
  name: string;
  type: 'daily' | 'named' | 'treehouse';
  created_at: string;
  archived_at: string | null;
  current_session_id: string | null;
  session_type: 'v1' | 'v2';
  needs_reground: boolean;
  last_activity_at: string | null;
  unread_count: number;
  pinned_at: string | null;
  /** This thread's own model; null rides the house model. */
  model?: string | null;
}

export type Platform = 'web' | 'discord' | 'telegram' | 'api';

export interface Message {
  id: string;
  thread_id: string;
  sequence: number;
  role: 'companion' | 'user' | 'system';
  content: string;
  content_type: 'text' | 'image' | 'audio' | 'file' | 'sticker';
  platform: Platform;
  metadata: Record<string, unknown> | null;
  companion_id: string | null;
  reply_to_id: string | null;
  reply_to_preview: string | null;
  edited_at: string | null;
  deleted_at: string | null;
  original_content: string | null;
  created_at: string;
  delivered_at: string | null;
  read_at: string | null;
}

export type PresenceStatus = 'active' | 'dormant' | 'waking' | 'offline';

export interface McpServerInfo {
  name: string;
  status: 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled';
  error?: string;
  toolCount: number;
  tools?: { name: string; description?: string }[];
  scope?: string;
}

export interface OrchestratorTaskStatus {
  wakeType: string;
  label: string;
  cronExpr: string;
  enabled: boolean;
  status: 'scheduled' | 'stopped' | 'running';
  nextRun: string | null;
  category: 'wake' | 'checkin' | 'handoff' | 'failsafe' | 'treehouse';
  /** Companion slug this bell belongs to, or null for a shared bell. */
  companion?: string | null;
  /** True for a bell their person made themselves — those are the ones they can delete. */
  custom?: boolean;
}

export interface SystemStatus {
  uptime: number;
  memoryUsage: { rss: number; heapUsed: number; heapTotal: number };
  connections: number;
  userConnected: boolean;
  minutesSinceActivity: number;
  presence: PresenceStatus;
  agentProcessing: boolean;
  orchestratorTasks: OrchestratorTaskStatus[];
  mcpServers: McpServerInfo[];
  discord?: { connected: boolean; guilds: number; messagesProcessed: number; errors: number; deferredPending: number; username: string | null };
  telegram?: { connected: boolean; messagesProcessed: number; errors: number; restarts: number };
  queryQueue?: { processing: boolean; depth: number };
}

export interface Canvas {
  id: string;
  thread_id: string | null;
  title: string;
  content: string;
  content_type: 'markdown' | 'code' | 'text' | 'html';
  language: string | null;
  created_by: 'companion' | 'user';
  created_at: string;
  updated_at: string;
}

export type MessageSegment =
  | { type: 'text'; content: string }
  | { type: 'tool'; toolId: string; toolName: string; input?: string; output?: string; isError?: boolean }
  | { type: 'thinking'; content: string; summary: string }
  | { type: 'sticker'; url: string; name: string }
  | { type: 'emoji'; url: string; name: string };

export interface ThreadSummary {
  id: string;
  name: string;
  type: 'daily' | 'named' | 'treehouse';
  unread_count: number;
  last_activity_at: string | null;
  last_message_preview: string | null;
  pinned_at: string | null;
  /** This thread's own model; null rides the house model. */
  model?: string | null;
}

export interface SearchResult {
  message: Message;
  threadId: string;
  threadName: string;
  highlight: string;
}

export interface Sticker {
  id: string;
  pack_id: string;
  name: string;
  filename: string;
  aliases: string[];
  sort_order: number;
  url: string;
  created_at: string;
  /** What the sticker looks like, in a few words, so a companion can pick one
   *  without seeing it. Null until somebody writes one. */
  description?: string | null;
}

export interface EmojiPack {
  id: string;
  name: string;
  description?: string;
  user_only: boolean;
  created_at: string;
}

export interface Emoji {
  id: string;
  name: string;
  filename: string;
  aliases: string[];
  url: string;
  pack_id: string | null;
  created_at: string;
}
