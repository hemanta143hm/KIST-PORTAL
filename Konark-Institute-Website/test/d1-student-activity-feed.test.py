import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parents[1]
db = sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys = ON')
try:
    for migration in sorted((root / 'migrations').glob('*.sql')):
        db.executescript(migration.read_text())
    expected = {
        'd1_student_posts': {'id', 'student_id', 'content', 'created_at', 'updated_at'},
        'd1_student_post_likes': {'id', 'post_id', 'student_id', 'created_at'},
        'd1_student_post_comments': {'id', 'post_id', 'student_id', 'content', 'created_at', 'updated_at'},
    }
    for table, columns in expected.items():
        actual = {row[1] for row in db.execute(f'PRAGMA table_info({table})')}
        assert columns <= actual, f'{table}: missing {columns - actual}'
        print(f'PASS: {table} schema')
    indexes = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='index'")}
    for name in ('ix_d1_student_posts_feed', 'ix_d1_student_posts_student', 'ix_d1_student_post_likes_post', 'ix_d1_student_post_comments_post'):
        assert name in indexes, f'missing index {name}'
    print('PASS: activity feed indexes')
    errors = db.execute('PRAGMA foreign_key_check').fetchall()
    assert not errors, errors
    print('PASS: full migration sequence and foreign key integrity')
finally:
    db.close()
