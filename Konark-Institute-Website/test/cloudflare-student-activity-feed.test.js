const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const worker = fs.readFileSync(path.join(root, 'src/step15.js'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'migrations/0025_student_activity_feed.sql'), 'utf8');
const page = fs.readFileSync(path.join(root, 'student/social.html'), 'utf8');

test('activity feed routes require authenticated student social handler', () => {
  assert.match(worker, /verifyAuthToken/);
  assert.match(worker, /user\.role !== 'STUDENT'/);
  assert.match(worker, /s\.user_id = \?/);
  for (const route of ['/api/social/feed', '/api/social/posts']) {
    assert.ok(worker.includes(route), `missing route ${route}`);
  }
});

test('posts are limited to own and accepted-following feed with profile visibility checks', () => {
  assert.match(worker, /f\.follower_student_id = \? AND f\.followed_student_id = p\.student_id AND f\.status = 'ACCEPTED'/);
  assert.match(worker, /await canView\(author\)/);
  assert.match(worker, /post\.student_id !== me\.id/);
});

test('likes are unique and comments enforce ownership on deletion', () => {
  assert.match(migration, /UNIQUE \(post_id, student_id\)/);
  assert.match(worker, /INSERT OR IGNORE INTO d1_student_post_likes/);
  assert.match(worker, /comment\.student_id !== me\.id && comment\.post_owner_id !== me\.id/);
});

test('activity feed validates content and renders escaped post/comment text', () => {
  assert.match(migration, /length\(trim\(content\)\) BETWEEN 1 AND 2000/);
  assert.match(migration, /length\(trim\(content\)\) BETWEEN 1 AND 1000/);
  assert.match(page, /Student Activity Feed/);
  assert.match(page, /esc\(p\.content\)/);
  assert.match(page, /esc\(c\.content\)/);
  assert.match(page, /data-comment-form/);
});
