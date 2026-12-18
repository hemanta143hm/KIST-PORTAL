-- Patch 13: private-by-default student social graph.
-- Only active student accounts may create or participate in follow relationships.
CREATE TABLE IF NOT EXISTS d1_student_social_settings (
  student_id TEXT PRIMARY KEY NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'PRIVATE' CHECK (visibility IN ('PUBLIC','PRIVATE')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (student_id) REFERENCES d1_student(id) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS d1_student_follow (
  id TEXT PRIMARY KEY NOT NULL,
  follower_student_id TEXT NOT NULL,
  followed_student_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('REQUESTED','ACCEPTED','REJECTED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (follower_student_id <> followed_student_id),
  UNIQUE (follower_student_id, followed_student_id),
  FOREIGN KEY (follower_student_id) REFERENCES d1_student(id) ON UPDATE CASCADE ON DELETE CASCADE,
  FOREIGN KEY (followed_student_id) REFERENCES d1_student(id) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_d1_student_follow_followers
  ON d1_student_follow(followed_student_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_d1_student_follow_following
  ON d1_student_follow(follower_student_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_d1_student_social_visibility
  ON d1_student_social_settings(visibility, updated_at);
