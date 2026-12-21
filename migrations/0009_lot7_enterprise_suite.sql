-- Lot 7A & 7D: Audit Logs, Editorial Lock, Review Workflow & Cookie-Free Analytics

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL DEFAULT '',
  resource_id TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at DESC);

CREATE TABLE IF NOT EXISTS content_locks (
  content_id INTEGER PRIMARY KEY REFERENCES content(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL DEFAULT '',
  locked_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_content_locks_exp ON content_locks(expires_at);

ALTER TABLE content ADD COLUMN review_status TEXT NOT NULL DEFAULT 'none';

CREATE TABLE IF NOT EXISTS page_views_daily (
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'en',
  referrer_host TEXT NOT NULL DEFAULT '',
  views INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (day, path, lang, referrer_host)
);
CREATE INDEX IF NOT EXISTS idx_page_views_day ON page_views_daily(day DESC);
