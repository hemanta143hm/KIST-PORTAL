-- Owner-managed institution settings used by owner/settings.html.
CREATE TABLE IF NOT EXISTS d1_portal_settings (
  setting_key TEXT PRIMARY KEY NOT NULL,
  setting_value TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
