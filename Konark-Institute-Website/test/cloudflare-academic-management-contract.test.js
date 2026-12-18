import fs from 'node:fs';
import assert from 'node:assert/strict';
const worker=fs.readFileSync('src/index.js','utf8');
const migration=fs.readFileSync('migrations/0007_normalized_model_schema.sql','utf8');
for (const route of ['programs','departments','branches','semesters','subjects','curriculums','syllabus']) assert(worker.includes(`${route}: {table:`),`Missing Worker resource: ${route}`);
for (const table of ['d1_program','d1_department','d1_branch','d1_semester','d1_subject','d1_curriculum','d1_syllabus']) assert(migration.includes(`CREATE TABLE IF NOT EXISTS ${table} (`),`Missing D1 table: ${table}`);
assert(worker.includes("authUser.role !== 'OWNER'"),'Owner-only mutation guard missing');
assert(worker.includes("request.method==='PATCH' && action==='status'"),'Status transition handler missing');
assert(worker.includes("request.method==='GET' && key==='stats'"),'Stats handler missing');
assert(worker.includes("request.method==='DELETE'"),'Delete handler missing');
console.log('Academic management contract checks passed.');
assert(worker.includes("request.method==='PUT'&&!action"),'Teaching assignment full update route missing');
assert(worker.includes('syncFacultyAssignments'),'Faculty assignment denormalization sync missing');
assert(worker.includes('serializeSyllabus'),'Syllabus populated response serializer missing');
assert(worker.includes('Syllabus version must be a positive integer.'),'Syllabus version validation missing');
assert(worker.includes('A syllabus already exists for this academic structure at Version'),'Syllabus duplicate version guard missing');
assert(worker.includes('versions:versions.map'),'Syllabus version history response missing');
assert(worker.includes('referenceBooks'),'Syllabus reference book handling missing');
console.log('Academic management parity checks passed.');

// Patch 17: preserve legacy OWNER-only statistics and semester generation contract.
assert(worker.includes("if (authUser.role !== 'OWNER') return jsonResponse({success:false,message:'Owner authorization required.'},403,corsHeaders);\n          const stats="),'Academic statistics must remain OWNER-only.');
assert(worker.includes("academicMatch[1]==='semesters' && request.method==='POST' && key==='generate'"),'POST /api/semesters/generate route missing.');
assert(worker.includes('createdCount:created.length,skippedCount:skipped.length,totalSemesters'),'Semester generation response contract missing.');
assert(worker.includes("if(authUser.role!=='TEACHER')return jsonResponse({success:false,message:'Teacher authorization required.'},403,corsHeaders);"),'Teaching assignment /me must be TEACHER-only, matching Express.');
console.log('Patch 17 academic route parity checks passed.');
