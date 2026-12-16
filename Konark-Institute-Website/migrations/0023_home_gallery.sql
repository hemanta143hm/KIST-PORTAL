-- KIST Home Page Gallery
CREATE TABLE IF NOT EXISTS kist_home_gallery (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (
    category IN (
      'CAMPUS',
      'ACHIEVEMENTS',
      'WINNERS',
      'EVENTS',
      'STUDENT_ACTIVITIES'
    )
  ),
  drive_file_id TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  file_name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0,1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_kist_home_gallery_public
ON kist_home_gallery(is_published, sort_order, created_at);

CREATE INDEX IF NOT EXISTS ix_kist_home_gallery_category
ON kist_home_gallery(category, is_published);
