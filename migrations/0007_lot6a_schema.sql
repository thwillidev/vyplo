-- Lot 6A: Rich JSON-LD Schema support per translation
ALTER TABLE content_translations ADD COLUMN schema_type TEXT NOT NULL DEFAULT 'Article';
ALTER TABLE content_translations ADD COLUMN schema_data_json TEXT NOT NULL DEFAULT '{}';
