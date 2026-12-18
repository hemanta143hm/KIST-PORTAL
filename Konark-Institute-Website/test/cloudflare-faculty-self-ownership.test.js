import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const worker = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

test('faculty self-service resolves profiles only by authenticated user_id', () => {
  const unsafeLookups = worker.match(/SELECT id FROM d1_faculty WHERE user_id=\? OR id=\? LIMIT 1/g) || [];
  const safeLookups = worker.match(/SELECT id FROM d1_faculty WHERE user_id=\? LIMIT 1/g) || [];
  assert.equal(unsafeLookups.length, 0, 'Faculty self-service must not treat a user-supplied ID as ownership proof.');
  assert.equal(safeLookups.length, 2, 'Teaching-assignment and syllabus self-service must both use the authenticated user_id.');
});

test('faculty self-service keeps explicit teacher/faculty role authorization', () => {
  assert.ok(worker.includes("!['TEACHER','FACULTY'].includes(authUser.role)"));
  assert.ok(worker.includes("authUser.role!=='STUDENT'"));
});
