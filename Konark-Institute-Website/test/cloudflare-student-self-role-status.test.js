import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const worker = fs.readFileSync('src/index.js', 'utf8');

test('student /me endpoints reject non-student roles before profile lookup', () => {
  const start = worker.indexOf("if(path==='/api/students/me' || path==='/api/students/me/profile'");
  const end = worker.indexOf('const brandResponse', start);
  assert.ok(start >= 0 && end > start, 'Student self-profile route exists');
  const route = worker.slice(start, end);
  const roleGuard = route.indexOf("if (u.role !== 'STUDENT')");
  const profileLookup = route.indexOf('SELECT * FROM d1_student');
  assert.ok(roleGuard >= 0, 'Only STUDENT role may use /me endpoints');
  assert.ok(profileLookup > roleGuard, 'Role guard runs before database profile lookup');
});

test('student /me endpoints require both profile status fields to be ACTIVE', () => {
  const start = worker.indexOf("if(path==='/api/students/me' || path==='/api/students/me/profile'");
  const end = worker.indexOf('const brandResponse', start);
  const route = worker.slice(start, end);
  assert.match(route, /WHERE user_id=\? AND upper\(COALESCE\(status,''\)\)='ACTIVE' AND upper\(COALESCE\(student_status,''\)\)='ACTIVE'/);
  assert.doesNotMatch(route, /WHERE user_id=\?\s+OR\s+id=\?/);
});
