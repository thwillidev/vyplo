-- Vyplo Static HTML Pages Visual & Block Overrides
ALTER TABLE content ADD COLUMN static_overrides_json TEXT NOT NULL DEFAULT '{}';
