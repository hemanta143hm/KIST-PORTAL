import assert from 'node:assert/strict';
import fs from 'node:fs';

const worker = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const canonicalStudentLookup = /SELECT program AS course, branch, current_semester AS semester\s+FROM d1_student\s+WHERE user_id = \? AND status = 'ACTIVE' AND student_status = 'ACTIVE'\s+LIMIT 1/g;
const matches = worker.match(canonicalStudentLookup) || [];

assert.equal(
  matches.length,
  2,
  'Google Drive listing and download must both resolve the signed-in student through an active canonical d1_student profile.'
);
assert.doesNotMatch(
  worker,
  /SELECT course, branch, semester FROM students WHERE user_id = \? LIMIT 1/,
  'Google Drive student authorization must not depend on the legacy students table.'
);

console.log('KIST Google Drive student-access contract checks passed.');
