-- Lot 8A-8F Pro Suite: Forms Builder, IndexNow Logs, Focal Point, Media Folders, Author Profiles, Pillar & Advanced SEO/GEO Meta

CREATE TABLE IF NOT EXISTS forms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  fields_json TEXT NOT NULL DEFAULT '[]',
  submit_label TEXT NOT NULL DEFAULT 'Submit',
  confirmation_type TEXT NOT NULL DEFAULT 'message' CHECK (confirmation_type IN ('message', 'redirect')),
  confirmation_message TEXT NOT NULL DEFAULT 'Thank you! Your submission has been received.',
  confirmation_redirect TEXT NOT NULL DEFAULT '',
  email_rules_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_forms_slug ON forms(slug);

CREATE TABLE IF NOT EXISTS indexnow_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  status_code INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'indexnow',
  ok INTEGER NOT NULL DEFAULT 0,
  response_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_indexnow_logs_created ON indexnow_logs(created_at DESC, id DESC);

-- Upgrade redirects CHECK constraint to allow 410 Gone and 451 Unavailable For Legal Reasons
CREATE TABLE IF NOT EXISTS redirects_v4 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_path TEXT NOT NULL UNIQUE,
  to_path TEXT NOT NULL DEFAULT '',
  status_code INTEGER NOT NULL DEFAULT 301 CHECK (status_code IN (301, 302, 307, 308, 410, 451)),
  group_name TEXT NOT NULL DEFAULT '',
  match_type TEXT NOT NULL DEFAULT 'exact' CHECK (match_type IN ('exact', 'pattern')),
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'auto')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  hit_count INTEGER NOT NULL DEFAULT 0,
  last_hit_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO redirects_v4 (id, from_path, to_path, status_code, group_name, match_type, source_type, enabled, hit_count, last_hit_at, created_at)
SELECT id, from_path, to_path, status_code, group_name, match_type, source_type, enabled, hit_count, last_hit_at, created_at FROM redirects;
DROP TABLE redirects;
ALTER TABLE redirects_v4 RENAME TO redirects;
CREATE INDEX IF NOT EXISTS idx_redirects_lookup ON redirects(enabled, match_type, from_path);

ALTER TABLE content ADD COLUMN robots_meta_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE content ADD COLUMN inline_redirect_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE media ADD COLUMN focal_x REAL NOT NULL DEFAULT 50;
ALTER TABLE media ADD COLUMN focal_y REAL NOT NULL DEFAULT 50;
ALTER TABLE media ADD COLUMN folder TEXT NOT NULL DEFAULT '';

ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN website TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN location TEXT NOT NULL DEFAULT '';

ALTER TABLE leads ADD COLUMN payload_json TEXT NOT NULL DEFAULT '{}';
