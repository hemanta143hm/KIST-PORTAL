CREATE TABLE IF NOT EXISTS d1_chat_presence (
  user_id TEXT PRIMARY KEY NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('STUDENT', 'TEACHER', 'FACULTY', 'OWNER', 'ADMIN')),
  department TEXT NOT NULL DEFAULT '',
  room_id TEXT NOT NULL DEFAULT 'campus-general',
  last_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_d1_chat_presence_last_seen
  ON d1_chat_presence(last_seen_at);

CREATE INDEX IF NOT EXISTS ix_d1_chat_presence_role
  ON d1_chat_presence(role);
