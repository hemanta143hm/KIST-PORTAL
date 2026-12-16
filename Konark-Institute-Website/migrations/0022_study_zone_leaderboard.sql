-- KIST Study Zone and speed-based leaderboard.
CREATE TABLE IF NOT EXISTS d1_study_question (
 id TEXT PRIMARY KEY NOT NULL,
 question_id TEXT NOT NULL UNIQUE,
 category TEXT NOT NULL DEFAULT 'GENERAL',
 prompt TEXT NOT NULL,
 options_json TEXT NOT NULL CHECK(json_valid(options_json)),
 correct_option INTEGER NOT NULL,
 explanation TEXT NOT NULL DEFAULT '',
 points INTEGER NOT NULL DEFAULT 10 CHECK(points BETWEEN 1 AND 1000),
 time_limit_seconds INTEGER NOT NULL DEFAULT 60 CHECK(time_limit_seconds BETWEEN 10 AND 600),
 status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','PUBLISHED','ARCHIVED')),
 created_by TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 FOREIGN KEY(created_by) REFERENCES d1_user(id) ON UPDATE CASCADE ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS ix_d1_study_question_status_category
 ON d1_study_question(status,category,created_at);

CREATE TABLE IF NOT EXISTS d1_study_attempt (
 id TEXT PRIMARY KEY NOT NULL,
 attempt_id TEXT NOT NULL UNIQUE,
 question_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 student_id TEXT NOT NULL,
 started_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 submitted_at TEXT,
 selected_option INTEGER,
 is_correct INTEGER NOT NULL DEFAULT 0 CHECK(is_correct IN (0,1)),
 elapsed_seconds INTEGER NOT NULL DEFAULT 0,
 points_awarded INTEGER NOT NULL DEFAULT 0,
 UNIQUE(question_id,user_id),
 FOREIGN KEY(question_id) REFERENCES d1_study_question(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 FOREIGN KEY(user_id) REFERENCES d1_user(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 FOREIGN KEY(student_id) REFERENCES d1_student(id) ON UPDATE CASCADE ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS ix_d1_study_attempt_student
 ON d1_study_attempt(student_id,submitted_at);
CREATE INDEX IF NOT EXISTS ix_d1_study_attempt_user
 ON d1_study_attempt(user_id,submitted_at);
