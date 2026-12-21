-- 0002_editorial_upgrade.sql: Page Hierarchy Attributes index
-- Columns parent_id, menu_order, and template are included in 0001_core.sql on fresh installs
-- and auto-migrated safely in Node.js via migrateNodeDatabase().
CREATE INDEX IF NOT EXISTS idx_content_parent ON content(post_type, parent_id, menu_order);
