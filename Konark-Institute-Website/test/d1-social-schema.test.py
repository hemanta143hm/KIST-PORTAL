#!/usr/bin/env python3
"""Regression tests for the student social graph and activity-feed D1 migrations.

Runs only against an in-memory SQLite database. It never connects to Cloudflare D1.
"""
from pathlib import Path
import sqlite3
import unittest

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"


class StudentSocialSchemaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = sqlite3.connect(":memory:")
        cls.db.execute("PRAGMA foreign_keys = ON")
        migration_files = sorted(MIGRATIONS.glob("[0-9][0-9][0-9][0-9]_*.sql"))
        expected = [f"{i:04d}_" for i in range(1, 26)]
        actual_prefixes = [p.name[:5] for p in migration_files]
        if actual_prefixes != expected:
            raise AssertionError(
                "Expected exactly numbered migrations 0001 through 0025; "
                f"found {actual_prefixes}"
            )
        for migration in migration_files:
            cls.db.executescript(migration.read_text(encoding="utf-8"))

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def setUp(self):
        self.db = self.db = self.__class__.db
        self.db.execute("DELETE FROM d1_student_post_comments")
        self.db.execute("DELETE FROM d1_student_post_likes")
        self.db.execute("DELETE FROM d1_student_posts")
        self.db.execute("DELETE FROM d1_student_follow")
        self.db.execute("DELETE FROM d1_student_social_settings")
        self.db.execute("DELETE FROM d1_student")

    def add_student(self, sid):
        self.db.execute(
            """INSERT INTO d1_student
               (id, user_id, student_id, name, email, phone, branch,
                admission_year, batch, address, documents)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)""",
            (sid, "user-" + sid, "roll-" + sid, sid, sid + "@example.test",
             "9000000000", "CSE", 2026, "2026-30"),
        )

    def test_social_and_feed_tables_and_indexes_exist(self):
        expected_tables = {
            "d1_student_social_settings", "d1_student_follow",
            "d1_student_posts", "d1_student_post_likes",
            "d1_student_post_comments",
        }
        tables = {
            row[0] for row in self.db.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
        self.assertTrue(expected_tables.issubset(tables))
        expected_indexes = {
            "ix_d1_student_follow_followers",
            "ix_d1_student_follow_following",
            "ix_d1_student_social_visibility",
            "ix_d1_student_posts_feed",
            "ix_d1_student_posts_student",
            "ix_d1_student_post_likes_post",
            "ix_d1_student_post_comments_post",
        }
        indexes = {
            row[0] for row in self.db.execute(
                "SELECT name FROM sqlite_master WHERE type='index'"
            )
        }
        self.assertTrue(expected_indexes.issubset(indexes))

    def test_private_default_and_visibility_constraint(self):
        self.add_student("s1")
        self.db.execute(
            "INSERT INTO d1_student_social_settings "
            "(student_id, created_at, updated_at) VALUES ('s1', 'now', 'now')"
        )
        visibility = self.db.execute(
            "SELECT visibility FROM d1_student_social_settings WHERE student_id='s1'"
        ).fetchone()[0]
        self.assertEqual(visibility, "PRIVATE")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "UPDATE d1_student_social_settings SET visibility='FRIENDS' "
                "WHERE student_id='s1'"
            )

    def test_follow_rejects_self_follow_duplicate_and_invalid_status(self):
        self.add_student("s1")
        self.add_student("s2")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO d1_student_follow VALUES "
                "('f-self','s1','s1','REQUESTED','now','now')"
            )
        self.db.execute(
            "INSERT INTO d1_student_follow VALUES "
            "('f1','s1','s2','REQUESTED','now','now')"
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO d1_student_follow VALUES "
                "('f2','s1','s2','REQUESTED','now','now')"
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO d1_student_follow VALUES "
                "('f3','s2','s1','PENDING','now','now')"
            )

    def test_posts_comments_length_and_unique_likes(self):
        self.add_student("s1")
        self.db.execute(
            "INSERT INTO d1_student_posts VALUES "
            "('p1','s1','hello','now','now')"
        )
        self.db.execute(
            "INSERT INTO d1_student_post_likes VALUES ('l1','p1','s1','now')"
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO d1_student_post_likes VALUES ('l2','p1','s1','now')"
            )
        self.db.execute(
            "INSERT INTO d1_student_post_comments VALUES "
            "('c1','p1','s1','nice','now','now')"
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO d1_student_posts VALUES "
                "('p2','s1','   ','now','now')"
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO d1_student_post_comments VALUES "
                "('c2','p1','s1','   ','now','now')"
            )

    def test_foreign_keys_and_cascade_delete(self):
        self.add_student("s1")
        self.add_student("s2")
        self.db.execute(
            "INSERT INTO d1_student_posts VALUES "
            "('p1','s1','hello','now','now')"
        )
        self.db.execute(
            "INSERT INTO d1_student_post_likes VALUES ('l1','p1','s2','now')"
        )
        self.db.execute(
            "INSERT INTO d1_student_post_comments VALUES "
            "('c1','p1','s2','nice','now','now')"
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO d1_student_posts VALUES "
                "('orphan','missing','hello','now','now')"
            )
        self.db.execute("DELETE FROM d1_student WHERE id='s1'")
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM d1_student_posts").fetchone()[0], 0
        )
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM d1_student_post_likes").fetchone()[0], 0
        )
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM d1_student_post_comments").fetchone()[0], 0
        )

    def test_all_migrations_leave_no_foreign_key_violations(self):
        violations = self.db.execute("PRAGMA foreign_key_check").fetchall()
        self.assertEqual(violations, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
