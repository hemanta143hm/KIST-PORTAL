-- KIST: free in-app notification preferences.
-- Defaults keep both notification categories enabled.
CREATE TABLE IF NOT EXISTS d1_notification_preferences (
  user_id TEXT PRIMARY KEY,
  notice_enabled INTEGER NOT NULL DEFAULT 1 CHECK (notice_enabled IN (0,1)),
  system_enabled INTEGER NOT NULL DEFAULT 1 CHECK (system_enabled IN (0,1)),
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_d1_notification_preferences_updated
ON d1_notification_preferences(updated_at);
