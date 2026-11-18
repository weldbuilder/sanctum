-- Memory scratch pad: the lines Revien or the Mind recalled and Sanctum put into a prompt, kept briefly. They are served ONLY when the
-- chosen memory service cannot answer, under their own header, as a degraded fallback. Capped (oldest pruned) in memory-scratch.ts.
-- Runs every boot like 001-007, so every statement is IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS memory_scratch (
  id INTEGER PRIMARY KEY,
  thread_id TEXT,
  source TEXT,
  node_id TEXT,
  text TEXT NOT NULL,
  recalled_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_scratch_node ON memory_scratch(node_id);
