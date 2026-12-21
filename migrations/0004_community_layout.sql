-- 0004_community_layout.sql: Drag & Drop Widget Areas, Editorial Bylines, and Moderated Comments.
-- (users.is_active is included in 0001_core.sql and auto-migrated in Node.js via migrateNodeDatabase().)

CREATE TABLE IF NOT EXISTS widget_areas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  widgets_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO widget_areas (slug, name, description, widgets_json) VALUES
  ('footer', 'Footer', 'Widget area displayed in the site footer', '[{"id":"w_about","type":"content","title":"About","content":"<p>Powered by Vyplo Edge CMS.</p>"}]'),
  ('sidebar', 'Sidebar', 'Widget area displayed on single post pages', '[{"id":"w_search","type":"search","title":"Search"},{"id":"w_cats","type":"categories","title":"Categories"},{"id":"w_tags","type":"tags","title":"Tags"},{"id":"w_recent","type":"recent_posts","title":"Recent Posts","limit":5}]');

CREATE TABLE IF NOT EXISTS bylines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  byline_type TEXT NOT NULL DEFAULT 'guest' CHECK (byline_type IN ('linked', 'guest', 'unlinked')),
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  bio TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bylines_slug ON bylines(slug);

INSERT OR IGNORE INTO bylines (slug, name, byline_type, bio) VALUES
  ('guest-contributor', 'Guest Contributor', 'guest', 'External guest writer contributing specialized articles.'),
  ('vyplo-editorial', 'Vyplo Editorial', 'unlinked', 'Official editorial team credit.');

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  author_email TEXT NOT NULL DEFAULT '',
  author_url TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'spam', 'trash')),
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comments_lookup ON comments(status, content_id, created_at DESC);
