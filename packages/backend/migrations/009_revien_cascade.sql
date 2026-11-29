-- What an archive reached beyond the turn's own node: every node Revien learned ONLY from that turn is soft-invalidated with it.
-- One row per node looked at, so the work is resumable and a later restore can reverse it exactly:
--   action 'invalidated' = this archive invalidated the node (the record a restore reads);
--   action 'kept'        = looked at and left alone (another live turn holds it, or it is pinned, curated, not from conversation).
-- revien_cascade_state marks a turn's cascade finished. Nothing here deletes anything in Revien. Runs every boot: IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS revien_cascade (
  turn_node_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (turn_node_id, node_id)
);
CREATE INDEX IF NOT EXISTS idx_revien_cascade_node ON revien_cascade(node_id);
CREATE TABLE IF NOT EXISTS revien_cascade_state (
  turn_node_id TEXT PRIMARY KEY,
  done_at TEXT NOT NULL
);
