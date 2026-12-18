import fs from 'node:fs';
import assert from 'node:assert/strict';

const index = fs.readFileSync('src/index.js', 'utf8');
const block = fs.readFileSync('src/route-block.js', 'utf8');
const academic = `${index}\n${block}`;

// The seven catalog families must be dispatched to canonical D1 tables.
for (const [family, table] of [
  ['programs', 'd1_program'], ['departments', 'd1_department'],
  ['branches', 'd1_branch'], ['semesters', 'd1_semester'],
  ['subjects', 'd1_subject'], ['curriculums', 'd1_curriculum'],
  ['syllabus', 'd1_syllabus']
]) {
  assert.ok(academic.includes(`${family}: {table:'${table}'`), `Missing ${family} -> ${table} mapping`);
}
assert.ok(academic.includes('/api\\/(programs|departments|branches|semesters|subjects|curriculums|syllabus)'), 'Academic route matcher missing');
assert.ok(academic.includes("authUser.role!=='OWNER'"), 'Academic write OWNER guard missing');
assert.ok(academic.includes("authUser.role !== 'OWNER'"), 'Academic statistics OWNER guard missing');
for (const method of ["request.method==='GET'", "request.method==='POST'", "request.method==='PUT'", "request.method==='PATCH'", "request.method==='DELETE'"]) {
  assert.ok(academic.includes(method), `Academic handler missing ${method}`);
}
assert.ok(academic.includes("key==='generate'"), 'Semester generation endpoint missing');
assert.ok(academic.includes("action==='duplicate'"), 'Curriculum duplicate endpoint missing');

// Teaching assignments: private /me scope and OWNER-only administration.
assert.ok(academic.includes('teaching-assignments'), 'Teaching assignment matcher missing');
assert.ok(academic.includes("authUser.role!=='TEACHER'"), 'Teaching assignment /me must be TEACHER-only');
assert.ok(academic.includes("authUser.role!=='OWNER'"), 'Teaching assignment administration must be OWNER-only');
for (const marker of ['syncFacultyAssignments', 'request.method===\'PUT\'&&!action', "action==='status'", "request.method==='DELETE'"]) {
  assert.ok(academic.includes(marker), `Teaching assignment contract missing ${marker}`);
}

// Exam-room routes are D1-backed; reads allow OWNER/TEACHER and writes are OWNER-only.
for (const marker of [
  'examRoomMatch', 'd1_exam_room', 'd1_exam_schedule',
  "authUser.role !== 'OWNER'", "['OWNER', 'TEACHER'].includes(authUser.role)",
  "request.method === 'POST'", "request.method === 'PUT'",
  "request.method === 'PATCH'", "request.method === 'DELETE'"
]) assert.ok(block.includes(marker), `Exam-room contract missing ${marker}`);

// Patch 24's retired Firebase/filesystem routes must remain fail-closed in both dispatch sources.
for (const [name, source] of [['Worker', index], ['route block', block]]) {
  assert.ok(source.includes('LEGACY_STORAGE_MIGRATION_DISABLED'), `${name}: legacy migration guard missing`);
  assert.ok(source.includes('LEGACY_GENERIC_FILE_STREAM_DISABLED'), `${name}: generic file-stream guard missing`);
  assert.ok(source.includes("path === '/api/storage/migrate' && request.method === 'POST'"), `${name}: migration route guard missing`);
  assert.ok(source.includes("request.method === 'GET'"), `${name}: file-stream GET guard missing`);
  assert.ok(!source.includes('CLOUDFLARE_R2'), `${name}: R2 must not be introduced`);
}

console.log('Patch 25 legacy route parity regression checks passed.');
