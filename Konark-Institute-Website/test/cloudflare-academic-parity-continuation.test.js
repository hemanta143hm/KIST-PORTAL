import fs from 'node:fs';
import assert from 'node:assert/strict';
const worker=fs.readFileSync('src/index.js','utf8');
const migration=fs.readFileSync('migrations/0010_academic_relationships.sql','utf8');
for(const text of ['d1_department_programs','d1_curriculum_subjects','syncRelations','Teaching Assignment API','/student/me','/faculty/me','KIST-TA-'])assert(worker.includes(text),`Missing academic continuation feature: ${text}`);
for(const table of ['d1_department_programs','d1_curriculum_subjects'])assert(migration.includes(`CREATE TABLE IF NOT EXISTS ${table}`),`Missing join table ${table}`);
assert(worker.includes("action==='duplicate'"),'Curriculum duplication route missing');
assert(worker.includes("!['TEACHER','FACULTY'].includes(authUser.role)"),'Teacher/Faculty self-service authorization missing');
console.log('Academic parity continuation contract checks passed.');
