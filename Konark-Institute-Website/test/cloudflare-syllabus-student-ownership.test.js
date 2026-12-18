import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

test('student syllabus is resolved only through the authenticated user account', () => {
  const lookup = "SELECT program_id,branch_id,academic_year_id,semester_id,status,student_status FROM d1_student WHERE user_id=? LIMIT 1";
  assert.equal(source.split(lookup).length - 1, 1, 'student syllabus must use one canonical user_id lookup');
  assert.ok(source.includes(".bind(authUser.userId).first()"), 'lookup must bind only the authenticated user ID');
  assert.ok(!source.includes("FROM d1_student WHERE user_id=? OR id=? LIMIT 1').bind(authUser.userId,authUser.userId)"), 'record ID must not be accepted as a user identity fallback');
  assert.ok(source.includes("if(String(st.student_status||st.status||'').toUpperCase()!=='ACTIVE')"), 'inactive student accounts must remain blocked');
});
