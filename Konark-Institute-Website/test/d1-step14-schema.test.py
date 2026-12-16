import sqlite3
from pathlib import Path

sql = Path("migrations/0022_study_zone_leaderboard.sql").read_text()
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")

db.executescript("""
CREATE TABLE d1_user (id TEXT PRIMARY KEY);
CREATE TABLE d1_student (id TEXT PRIMARY KEY);
""")
db.executescript(sql)

tables = {
    row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    )
}
assert "d1_study_question" in tables
assert "d1_study_attempt" in tables

db.execute("INSERT INTO d1_user(id) VALUES ('user-1')")
db.execute("INSERT INTO d1_student(id) VALUES ('student-1')")

db.execute("""
INSERT INTO d1_study_question
(id,question_id,category,prompt,options_json,correct_option,explanation,
 points,time_limit_seconds,status,created_by,created_at,updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
""", ('q1','Q1','GENERAL','Question?','["A","B"]',0,'',10,60,
       'PUBLISHED','user-1','2026-01-01','2026-01-01'))

db.execute("""
INSERT INTO d1_study_attempt
(id,attempt_id,question_id,user_id,student_id,started_at,expires_at)
VALUES ('a1','ATT1','q1','user-1','student-1','2026-01-01','2026-01-01')
""")

try:
    db.execute("""
    INSERT INTO d1_study_attempt
    (id,attempt_id,question_id,user_id,student_id,started_at,expires_at)
    VALUES ('a2','ATT2','q1','user-1','student-1','2026-01-01','2026-01-01')
    """)
    raise AssertionError("Duplicate question attempt was accepted")
except sqlite3.IntegrityError:
    pass

print("Step 14 D1 schema checks passed.")
