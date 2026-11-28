-- 90 Day Challenge subscriber store (PostgreSQL)
CREATE TABLE IF NOT EXISTS subscribers (
  chat_id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL DEFAULT '',
  joined_at TIMESTAMPTZ NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_sent_day INTEGER DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscribers_active_last_sent
  ON subscribers (active, last_sent_day);
