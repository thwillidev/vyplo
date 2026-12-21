-- 0003_editorial_ops.sql: Redirects Pro (pattern matching, groups, 307/308, hit tracking),
-- 404 Error Tracker, and Reusable Sections.
-- For existing Cloudflare D1 databases upgrading from 0002_editorial_upgrade.sql.

CREATE TABLE IF NOT EXISTS redirects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_path TEXT NOT NULL UNIQUE,
  to_path TEXT NOT NULL,
  status_code INTEGER NOT NULL DEFAULT 301 CHECK (status_code IN (301, 302, 307, 308)),
  group_name TEXT NOT NULL DEFAULT '',
  match_type TEXT NOT NULL DEFAULT 'exact' CHECK (match_type IN ('exact', 'pattern')),
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'auto')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  hit_count INTEGER NOT NULL DEFAULT 0,
  last_hit_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_redirects_lookup ON redirects(enabled, match_type, from_path);

CREATE TABLE IF NOT EXISTS not_found_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  hit_count INTEGER NOT NULL DEFAULT 1,
  last_referrer TEXT NOT NULL DEFAULT '',
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_404_hits ON not_found_logs(hit_count DESC, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'custom' CHECK (source IN ('custom', 'theme')),
  tags_json TEXT NOT NULL DEFAULT '[]',
  body_html TEXT NOT NULL DEFAULT '',
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sections_slug ON sections(slug);

INSERT OR IGNORE INTO sections (slug, name, description, source, tags_json, body_html) VALUES
  ('about-author', 'About the Author', 'Brief author bio block for use at the end of posts or pages', 'theme', '["author","bio","about"]', '<div class="vp-callout"><h3>About the Author</h3><p>Editorial team member sharing engineering insights and practical guides.</p></div>'),
  ('newsletter-signup', 'Newsletter Signup', 'Call-to-action block encouraging readers to subscribe', 'theme', '["newsletter","subscribe","cta"]', '<div class="vp-cover"><h3>Stay in the Loop</h3><p>Get our best guides delivered straight to your inbox — zero spam.</p><p><a class="vp-btn" href="/en/" rel="noopener noreferrer">Explore Articles</a></p></div>');
