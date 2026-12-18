#!/usr/bin/env node
'use strict';
// Patch 21: read-only, static Mongo/Mongoose -> D1 mapping inventory.
// No database, network, secrets, file bytes, or production data are accessed.
const fs = require('node:fs');
const path = require('node:path');
const root = process.cwd();
const modelsDir = path.join(root, 'server', 'models');
const migrationsDir = path.join(root, 'migrations');
const outDir = path.join(root, 'migration-audit');
if (!fs.existsSync(modelsDir) || !fs.existsSync(migrationsDir)) {
  console.error('Run this audit from the Konark-Institute-Website project root.');
  process.exit(2);
}
const map = {
  AcademicYear:'d1_academic_year', AdmissionApplication:'d1_admission_application', Assignment:'d1_assignment',
  AssignmentSubmission:'d1_assignment_submission', Attendance:'d1_attendance', AuditLog:'d1_audit_log',
  Backlog:'d1_backlog', Branch:'d1_branch', BrandSetting:'d1_brand_setting', CampusEvent:'d1_campus_event',
  ChatMessage:'d1_chat_message', Conversation:'d1_conversation', CumulativeResult:'d1_cumulative_result',
  Curriculum:'d1_curriculum', Department:'d1_department', DeviceToken:'d1_device_token', Discussion:'d1_discussion',
  DiscussionMessage:'d1_discussion_message', Event:null, EventRegistration:'d1_event_registration',
  ExamRoom:'d1_exam_room', ExamSchedule:'d1_exam_schedule', Examination:'d1_examination', Faculty:'d1_faculty',
  Internship:'d1_internship', LibraryBook:'d1_library_book', LibraryTransaction:'d1_library_transaction',
  Marks:'d1_marks', Message:'d1_message', Notice:'d1_notice', NoticeRead:'d1_notice_read', Notification:'d1_notification',
  PasswordResetToken:'d1_password_reset_token', PlacementApplication:'d1_placement_application',
  PlacementDrive:'d1_placement_drive', Program:'d1_program', Project:'d1_project', Scholarship:'d1_scholarship',
  ScholarshipApplication:'d1_scholarship_application', Semester:'d1_semester', SemesterResult:'d1_semester_result',
  Student:'d1_student', StudyMaterial:'d1_study_material', Subject:'d1_subject', Syllabus:'d1_syllabus',
  TeachingAssignment:'d1_teaching_assignment', User:'d1_user'
};
const sqlFiles = fs.readdirSync(migrationsDir).filter(x => /^\d+.*\.sql$/i.test(x)).sort();
const sql = sqlFiles.map(f => fs.readFileSync(path.join(migrationsDir, f), 'utf8')).join('\n');
const d1Tables = new Set([...sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"\[]?(d1_[a-z0-9_]+)/gi)].map(m => m[1]));
const modelFiles = fs.readdirSync(modelsDir).filter(x => x.endsWith('.js')).sort();
const rows = modelFiles.map(file => {
  const model = path.basename(file, '.js');
  const target = Object.prototype.hasOwnProperty.call(map, model) ? map[model] : undefined;
  const exists = !!target && d1Tables.has(target);
  const source = fs.readFileSync(path.join(modelsDir, file), 'utf8');
  const fieldNames = [...source.matchAll(/^\s{2,6}([A-Za-z_$][\w$]*)\s*:\s*\{/gm)].map(m => m[1]);
  const refs = [...source.matchAll(/ref\s*:\s*['"]([^'"]+)['"]/g)].map(m => m[1]);
  const fileLike = /photo|document|file|attachment|image|url|storage|drive/i.test(source);
  const sensitive = /password|token|secret|credential/i.test(source);
  return {model, sourceFile:`server/models/${file}`, targetTable:target || null,
    targetDeclared:exists, mappingStatus:!target?'NO_EXPLICIT_NORMALIZED_TARGET':exists?'TABLE_DECLARED_STATIC_ONLY':'TARGET_TABLE_NOT_FOUND',
    approxTopLevelObjectFields:fieldNames.length, mongooseRefs:[...new Set(refs)],
    reviewFlags:[...(fileLike?['REVIEW_GOOGLE_DRIVE_FILE_REFERENCE']:[]),...(sensitive?['REVIEW_SENSITIVE_FIELDS_AND_HASH_POLICY']:[])]};
});
const missingFiles = Object.keys(map).filter(x => !modelFiles.includes(`${x}.js`));
const unknownFiles = modelFiles.map(x=>path.basename(x,'.js')).filter(x=>!(x in map));
const timestamp = new Date().toISOString().replace(/[:.]/g,'-');
fs.mkdirSync(outDir,{recursive:true});
const jsonPath=path.join(outDir,`patch-21-model-mapping-${timestamp}.json`);
const mdPath=path.join(outDir,`patch-21-model-mapping-${timestamp}.md`);
const lines = [
'# Patch 21 — Static model-to-D1 mapping audit','',`- Generated: ${new Date().toISOString()}`,
'- Mode: READ-ONLY static source inspection','- External connections: none','- Secrets or record values: not accessed','',
'## Summary',`- Mongoose model files found: **${modelFiles.length}**`,
`- Explicit mapping entries: **${rows.filter(r=>r.targetTable).length}**`,
`- Target D1 tables declared in numbered migrations: **${rows.filter(r=>r.targetDeclared).length}**`,
`- Models without an explicit normalized target: **${rows.filter(r=>!r.targetTable).length}**`,
`- Mapped target tables not found in migrations: **${rows.filter(r=>r.targetTable&&!r.targetDeclared).length}**`,
`- Model files not in mapping manifest: **${unknownFiles.length}**`,`- Manifest entries without model files: **${missingFiles.length}**`,'',
'## Model mapping', '| Mongoose model | Proposed D1 table | Static status | Approx. fields | References | Review flags |',
'|---|---|---|---:|---|---|',
...rows.map(r=>`| ${r.model} | ${r.targetTable||'**UNMAPPED**'} | ${r.mappingStatus} | ${r.approxTopLevelObjectFields} | ${r.mongooseRefs.join(', ')||'—'} | ${r.reviewFlags.join(', ')||'—'} |`),
'', '## Mandatory manual review','- A declared table is not proof of field-level parity or successful migration.',
'- Approximate field counts are static regex indicators, not a complete Mongoose schema parser.',
'- Verify every field type, defaults, enums, required constraints, indexes, timestamps, embedded arrays/objects and reference semantics before import.',
'- Preserve source MongoDB `_id` in a dedicated stable source-ID column; do not assume Mongo IDs equal D1 primary keys.',
'- Review `User` password hashes and role/status mapping separately. Never export plaintext credentials or log hashes.',
'- Review all file-like fields: move actual bytes only to private Google Drive; store Drive file ID, MIME type, byte size, SHA-256 and access metadata in D1.',
'- The `Event` model has no explicit `d1_*` target in this static manifest and requires a deliberate decision; do not silently merge it into `d1_campus_event`.',
'- Resolve all `mongooseRefs` against target foreign keys, including orphan and duplicate checks.',
'', '## Safety','**No data import is authorized by this report.** No MongoDB, D1, Google Drive, Cloudflare, network or secret store was contacted.',
''];
fs.writeFileSync(mdPath,lines.join('\n'));
fs.writeFileSync(jsonPath,JSON.stringify({generatedAt:new Date().toISOString(),mode:'READ_ONLY_STATIC',rows,missingFiles,unknownFiles,d1Tables:[...d1Tables].sort()},null,2)+'\n');
console.log(lines.slice(0,18).join('\n'));
console.log(`\nFull report: ${path.relative(root,mdPath)}`);
console.log(`JSON mapping: ${path.relative(root,jsonPath)}`);
console.log('READ-ONLY MODEL MAPPING AUDIT COMPLETE.');
