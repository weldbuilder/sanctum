-- Revien turns: the memory node each finished turn became, so a removal in the app can ask Revien to archive it.
-- Runs every boot like 001-006, so every statement is IF NOT EXISTS. One node holds BOTH the user line and the reply
-- (Revien's ingest is one "USER: ... ASSISTANT: ..." document per turn), so a node is found by either message id.
-- archive_requested_at: the app asked for the archive (the delete never waits on Revien); archived_at: Revien confirmed it
-- (soft-invalidate: the node leaves recall but stays in the graph). Requested and not confirmed = still to send.
CREATE TABLE IF NOT EXISTS revien_turns (
  node_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  user_message_id TEXT,
  companion_message_id TEXT,
  created_at TEXT NOT NULL,
  archived_at TEXT,
  archive_requested_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_revien_turns_thread ON revien_turns(thread_id);
CREATE INDEX IF NOT EXISTS idx_revien_turns_user ON revien_turns(user_message_id);
CREATE INDEX IF NOT EXISTS idx_revien_turns_companion ON revien_turns(companion_message_id);
