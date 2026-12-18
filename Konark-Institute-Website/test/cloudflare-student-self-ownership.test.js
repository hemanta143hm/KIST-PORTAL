import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const worker = fs.readFileSync('src/index.js', 'utf8');

test('student self-profile resolves only by authenticated user_id', () => {
  const start = worker.indexOf("if(path==='/api/students/me' || path==='/api/students/me/profile'");
  assert.notEqual(start, -1, 'Student self-profile route exists');
  const end = worker.indexOf('const brandResponse', start);
  assert.ok(end > start, 'Student self-profile route block is present');
  const route = worker.slice(start, end);
  assert.match(
    route,
    /SELECT \* FROM d1_student WHERE user_id=\? AND upper\(COALESCE\(status,''\)\)='ACTIVE' AND upper\(COALESCE\(student_status,''\)\)='ACTIVE' LIMIT 1\"\)\.bind\(u\.userId\)\.first\(\)/,
    'Profile lookup is scoped to authenticated user_id'
  );
  assert.doesNotMatch(
    route,
    /d1_student WHERE user_id=\?\s+OR\s+id=\?/,
    'Profile lookup must not fall back to a student row ID'
  );
});

test('student subjects resolves only by authenticated user_id', () => {
  const start = worker.indexOf("if (path === '/api/students/me/subjects')");
  const end = worker.indexOf("if(path==='/api/students/me/backlogs'", start);
  assert.ok(start >= 0 && end > start, 'Student subjects route block exists');
  const route = worker.slice(start, end);
  assert.match(route, /WHERE st\.user_id = \?/);
  assert.doesNotMatch(route, /WHERE st\.user_id = \? OR st\.id = \?/);
  assert.match(route, /\.bind\(u\.userId\)\.first\(\)/);
  assert.doesNotMatch(route, /\.bind\(u\.userId,\s*u\.userId\)\.first\(\)/);
});
