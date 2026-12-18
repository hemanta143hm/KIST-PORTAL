-- Patch 15: student activity feed, likes and comments.
-- Content inherits the author's social-profile visibility through API authorization.
CREATE TABLE IF NOT EXISTS d1_student_posts (
  id TEXT PRIMARY KEY NOT NULL,
  student_id TEXT NOT NULL,
  content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 2000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (student_id) REFERENCES d1_student(id) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS d1_student_post_likes (
  id TEXT PRIMARY KEY NOT NULL,
  post_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (post_id, student_id),
  FOREIGN KEY (post_id) REFERENCES d1_student_posts(id) ON UPDATE CASCADE ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES d1_student(id) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS d1_student_post_comments (
  id TEXT PRIMARY KEY NOT NULL,
  post_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 1000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (post_id) REFERENCES d1_student_posts(id) ON UPDATE CASCADE ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES d1_student(id) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_d1_student_posts_feed
  ON d1_student_posts(created_at DESC, id);
CREATE INDEX IF NOT EXISTS ix_d1_student_posts_student
  ON d1_student_posts(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_d1_student_post_likes_post
  ON d1_student_post_likes(post_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_d1_student_post_comments_post
  ON d1_student_post_comments(post_id, created_at ASC);
