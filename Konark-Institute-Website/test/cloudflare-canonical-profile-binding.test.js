import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const read = file => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const studentFiles = ['step8.js','step9.js','step10.js','step11.js','step12.js','step13.js'];
const facultyFiles = ['step8.js','step11.js','step12.js'];

test('all student feature modules resolve only the canonical active student profile', () => {
  for (const file of studentFiles) {
    const source = read(file);
    assert.match(source, /d1_student WHERE user_id=\? AND status='ACTIVE' AND student_status='ACTIVE'/, `${file} must require canonical user_id and active student status`);
    assert.ok(source.includes('.bind(user.userId)') || source.includes(',user.userId):null'), `${file} must bind the authenticated canonical user ID`);
    assert.doesNotMatch(source, /d1_student WHERE user_id IN \(\?,\?\)/, `${file} must not resolve a profile through an alternate public identifier`);
  }
});

test('faculty project, study-library and communication modules resolve only active canonical faculty profiles', () => {
  for (const file of facultyFiles) {
    const source = read(file);
    assert.match(source, /d1_faculty WHERE user_id=\? AND status='ACTIVE'/, `${file} must require canonical user_id and active faculty status`);
    assert.doesNotMatch(source, /d1_faculty WHERE user_id IN \(\?,\?\)/, `${file} must not resolve faculty through an alternate public identifier`);
  }
});

test('new project and internship records store the canonical authenticated user ID', () => {
  const source = read('step8.js');
  assert.match(source, /INSERT INTO d1_project[\s\S]*?\.bind\(id,projectId,student\.id,user\.userId,/);
  assert.match(source, /INSERT INTO d1_internship[\s\S]*?\.bind\(id,internshipId,student\.id,user\.userId,/);
});

test('new scholarship applications store the canonical authenticated user ID', () => {
  const source = read('step10.js');
  assert.match(source, /\.bind\(id,applicationId,scholarshipId,student\.id,user\.userId,JSON\.stringify\(documents\)/);
});
