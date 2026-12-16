const fs = require('fs');
const assert = require('assert');

const source = fs.readFileSync('src/step14.js', 'utf8');
const index = fs.readFileSync('src/index.js', 'utf8');
const migration = fs.readFileSync('migrations/0022_study_zone_leaderboard.sql', 'utf8');

for (const route of [
  '/api/study/leaderboard',
  '/api/study/questions',
  '/api/study/my-score'
]) assert(source.includes(route), `Missing Study Zone route: ${route}`);

assert(
  source.includes("path.match(/^\\/api\\/study\\/attempts\\/"),
  'Missing Study Zone attempt submit route'
);

assert(index.includes('import { handleStep14 } from "./step14.js";'));
assert(index.includes('await handleStep14('));

assert(source.includes("const staff = u => ['OWNER','TEACHER'].includes(u?.role);"));
assert(source.includes("const owner = u => u?.role === 'OWNER';"));
assert(source.includes("d1_faculty WHERE user_id=? AND status='ACTIVE'"));
assert(source.includes("student.student_status||student.status"));
assert(source.includes("q.status='PUBLISHED'"));
assert(source.includes("UNIQUE") === false || migration.includes('UNIQUE(question_id,user_id)'));

assert(!source.includes('studentCode:r.studentCode'));
assert(!source.includes('studentId:r.studentId'));

assert(source.includes('b.selectedOption>=answerOptions.length'));
assert(source.includes('Time expired. This attempt has been closed with zero points.'));
assert(source.includes('WHERE id=? AND submitted_at IS NULL'));
assert(source.includes('pointsAwarded:awarded'));

for (const table of ['d1_study_question', 'd1_study_attempt'])
  assert(migration.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `Missing table ${table}`);

assert(migration.includes('UNIQUE(question_id,user_id)'));
assert(migration.includes("CHECK(status IN ('DRAFT','PUBLISHED','ARCHIVED'))"));
assert(migration.includes('json_valid(options_json)'));

console.log('Step 14 Study Zone contract checks passed.');
