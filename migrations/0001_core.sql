-- 0001_core.sql: Portable Core CMS Schema (Cloudflare D1 & SQLite compatible)
PRAGMA foreign_keys = ON;

-- 1. Users & Sessions
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'editor', 'author', 'contributor', 'subscriber')),
  display_name TEXT NOT NULL,
  color_scheme TEXT NOT NULL DEFAULT 'emerald',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_login TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- 2. Categories & Tags (Hierarchical Terms)
CREATE TABLE IF NOT EXISTS terms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  taxonomy TEXT NOT NULL CHECK (taxonomy IN ('category', 'tag')),
  parent_id INTEGER REFERENCES terms(id) ON DELETE SET NULL,
  post_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_terms_taxonomy ON terms(taxonomy, parent_id);

CREATE TABLE IF NOT EXISTS term_translations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  lang TEXT NOT NULL CHECK (length(lang) BETWEEN 2 AND 10),
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  UNIQUE (term_id, lang),
  UNIQUE (lang, slug)
);
CREATE INDEX IF NOT EXISTS idx_term_trans_lookup ON term_translations(lang, slug);

-- 3. Media Library (R2 / Local Disk / S3)
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  storage_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  media_category TEXT NOT NULL DEFAULT 'other' CHECK (media_category IN ('image', 'audio', 'video', 'document', 'spreadsheet', 'archive', 'other')),
  file_size INTEGER NOT NULL DEFAULT 0,
  dimensions TEXT NOT NULL DEFAULT '',
  original_url TEXT NOT NULL DEFAULT '',
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uploaded_to_id INTEGER,
  alt_text TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  robots_noimageindex INTEGER NOT NULL DEFAULT 0 CHECK (robots_noimageindex IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_media_category_date ON media(media_category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_uploaded_to ON media(uploaded_to_id);

-- 4. Content (Posts & Pages)
CREATE TABLE IF NOT EXISTS content (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_type TEXT NOT NULL DEFAULT 'post' CHECK (post_type IN ('post', 'page')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('published', 'draft', 'trash', 'scheduled')),
  is_pillar INTEGER NOT NULL DEFAULT 0 CHECK (is_pillar IN (0, 1)),
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  featured_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
  parent_id INTEGER REFERENCES content(id) ON DELETE SET NULL,
  menu_order INTEGER NOT NULL DEFAULT 0,
  template TEXT NOT NULL DEFAULT 'default',
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_content_type_status ON content(post_type, status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_content_parent ON content(post_type, parent_id, menu_order);

CREATE TABLE IF NOT EXISTS content_translations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  lang TEXT NOT NULL CHECK (length(lang) BETWEEN 2 AND 10),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  focus_keyword TEXT NOT NULL DEFAULT '',
  robots_index INTEGER NOT NULL DEFAULT 1 CHECK (robots_index IN (0, 1)),
  robots_follow INTEGER NOT NULL DEFAULT 1 CHECK (robots_follow IN (0, 1)),
  robots_noimageindex INTEGER NOT NULL DEFAULT 0 CHECK (robots_noimageindex IN (0, 1)),
  canonical_url TEXT NOT NULL DEFAULT '',
  is_auto_translated INTEGER NOT NULL DEFAULT 0 CHECK (is_auto_translated IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (content_id, lang),
  UNIQUE (lang, slug)
);
CREATE INDEX IF NOT EXISTS idx_content_trans_lookup ON content_translations(lang, slug);

-- 5. Full-Text Search (SQLite FTS5) synced via triggers
CREATE VIRTUAL TABLE IF NOT EXISTS content_fts USING fts5(
  title,
  subtitle,
  summary,
  body_text,
  content='content_translations',
  content_rowid='id',
  tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS trg_content_fts_insert AFTER INSERT ON content_translations BEGIN
  INSERT INTO content_fts(rowid, title, subtitle, summary, body_text)
  VALUES (new.id, new.title, new.subtitle, new.summary, new.body_text);
END;

CREATE TRIGGER IF NOT EXISTS trg_content_fts_delete AFTER DELETE ON content_translations BEGIN
  INSERT INTO content_fts(content_fts, rowid, title, subtitle, summary, body_text)
  VALUES ('delete', old.id, old.title, old.subtitle, old.summary, old.body_text);
END;

CREATE TRIGGER IF NOT EXISTS trg_content_fts_update AFTER UPDATE ON content_translations BEGIN
  INSERT INTO content_fts(content_fts, rowid, title, subtitle, summary, body_text)
  VALUES ('delete', old.id, old.title, old.subtitle, old.summary, old.body_text);
  INSERT INTO content_fts(rowid, title, subtitle, summary, body_text)
  VALUES (new.id, new.title, new.subtitle, new.summary, new.body_text);
END;

-- 6. Content <-> Terms Junction
CREATE TABLE IF NOT EXISTS content_terms (
  content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  PRIMARY KEY (content_id, term_id)
);
CREATE INDEX IF NOT EXISTS idx_content_terms_term ON content_terms(term_id);

-- 7. Revisions (1-click rollback)
CREATE TABLE IF NOT EXISTS revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  lang TEXT NOT NULL,
  title TEXT NOT NULL,
  body_html TEXT NOT NULL,
  editor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_revisions_lookup ON revisions(content_id, lang, created_at DESC);

-- 8. Menus, Redirects & Settings
CREATE TABLE IF NOT EXISTS menus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location TEXT NOT NULL,
  lang TEXT NOT NULL CHECK (length(lang) BETWEEN 2 AND 10),
  items_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (location, lang)
);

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

CREATE TABLE IF NOT EXISTS content_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  singular_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  fields_json TEXT NOT NULL DEFAULT '[]',
  public_archive INTEGER NOT NULL DEFAULT 1 CHECK (public_archive IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_content_types_slug ON content_types(slug);

CREATE TABLE IF NOT EXISTS collection_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id INTEGER NOT NULL REFERENCES content_types(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('published', 'draft', 'trash')),
  data_json TEXT NOT NULL DEFAULT '{}',
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (type_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_collection_items_lookup ON collection_items(type_id, status, id DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Default Settings Seed
INSERT OR IGNORE INTO settings (key, value_json) VALUES
  ('site_config', '{"site_name":"Vyplo","tagline":"The Zero-Dependency Edge & AI-Native CMS","default_lang":"en","admin_lang":"en","primary_author_lang":"en","languages":["en","fr","ar","es","pt","zh","ja","de"],"active_theme":"default","translation_provider":"workers-ai","admin_login_path":"/admin/login","posts_per_page":12,"timezone":"UTC+0"}'),
  ('seo_global', '{"allow_indexing":false,"default_og_image":"","robots_txt":"User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml"}'),
  ('homepage_config', '{"sections":[{"id":"hero","type":"hero","enabled":true},{"id":"featured","type":"featured_entries","enabled":true}]}'),
  ('customizer_published', '{"colors":{"bg":"#f8fafc","surface":"#ffffff","text":"#09090b","accent":"#10b981","gold":"#059669"},"texts":{},"icons":{}}');
