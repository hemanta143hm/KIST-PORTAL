import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const step6 = readFileSync(new URL('../src/step6.js', import.meta.url), 'utf8');
const step14 = readFileSync(new URL('../src/step14.js', import.meta.url), 'utf8');

test('attendance, examinations, marks and results resolve students only by canonical user_id', () => {
  assert.match(step6, /SELECT \* FROM d1_student WHERE user_id=\? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1/);
  assert.match(step6, /\.bind\(user\.userId\)\.first\(\)/);
  assert.doesNotMatch(step6, /d1_student WHERE user_id=\? OR id=\?/);
});

test('attendance and marks resolve faculty only by canonical user_id and active status', () => {
  assert.match(step6, /SELECT id FROM d1_faculty WHERE user_id=\? AND status='ACTIVE' LIMIT 1/);
  assert.doesNotMatch(step6, /d1_faculty WHERE user_id=\? OR id=\?/);
});

test('Study Zone private student routes require the authenticated active student profile', () => {
  assert.match(step14, /SELECT \* FROM d1_student WHERE user_id=\? AND status='ACTIVE' AND student_status='ACTIVE' LIMIT 1/);
  assert.match(step14, /\.bind\(user\.userId\)\.first\(\)/);
  assert.doesNotMatch(step14, /d1_student WHERE user_id=\? OR id=\?/);
});
