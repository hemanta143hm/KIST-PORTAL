import sqlite3, pathlib
root=pathlib.Path(__file__).resolve().parents[1]
db=sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
for p in sorted((root/'migrations').glob('*.sql')):
    try: db.executescript(p.read_text())
    except Exception as e: raise RuntimeError(f'{p.name}: {e}') from e
cols={r[1] for r in db.execute('PRAGMA table_info(d1_notice)')}
assert 'storage_backend' in cols
for table in ['d1_notice','d1_notice_read','d1_notification','d1_device_token','d1_discussion','d1_discussion_message','d1_conversation','d1_message','d1_chat_message','d1_chat_presence']:
    assert db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(table,)).fetchone(), table
indexes={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='index'")}
for name in ['ix_d1_notice_audience_status_publish','ix_d1_notification_user_read_created','ix_d1_discussion_student_status_recent','ix_d1_conversation_faculty_status_recent','ix_d1_chat_room_status_created','ix_d1_chat_presence_last_seen','ix_d1_chat_presence_role']:
    assert name in indexes, name
assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
print('Step 12 D1 migration/schema checks passed (migrations 0001–0020).')
