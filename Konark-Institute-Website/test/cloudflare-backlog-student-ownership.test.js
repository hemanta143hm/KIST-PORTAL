import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const start = source.indexOf("if(path==='/api/students/me/backlogs' || path==='/api/backlogs'");
const end = source.indexOf('const brandResponse', start);
const routes = start >= 0 && end > start ? source.slice(start, end) : '';
const activeLookup = "SELECT id FROM d1_student WHERE user_id=? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1";

test('student backlog routes only resolve the authenticated active student profile', () => {
  assert.ok(routes.length > 0, 'Backlog route block must exist');
  assert.equal(routes.split(activeLookup).length - 1, 2, 'Both student GET routes must use the active user_id lookup');
  assert.doesNotMatch(routes, /SELECT id FROM d1_student WHERE user_id=\? OR id=\? LIMIT 1/, 'Legacy user_id OR id lookup must be removed');
  assert.equal((routes.match(/\.bind\(u\.userId\)/g) || []).length, 2, 'Both lookups must bind only the authenticated user ID');
});
