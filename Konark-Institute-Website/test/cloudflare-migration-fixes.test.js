const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(path.join(root, 'migrations/0005_legacy_model_coverage.sql'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');
const webApi = fs.readFileSync(path.join(root, 'scripts/api.js'), 'utf8');
const androidRoot = path.resolve(root, '../app');
const androidFiles = {
  api: path.join(androidRoot, 'src/main/assets/scripts/api.js'),
  gradle: path.join(androidRoot, 'build.gradle.kts'),
  activity: path.join(androidRoot, 'src/main/java/com/example/MainActivity.kt'),
};
const hasAndroidProject = Object.values(androidFiles).every(file => fs.existsSync(file));
const androidApi = hasAndroidProject ? fs.readFileSync(androidFiles.api, 'utf8') : null;
const gradle = hasAndroidProject ? fs.readFileSync(androidFiles.gradle, 'utf8') : null;
const activity = hasAndroidProject ? fs.readFileSync(androidFiles.activity, 'utf8') : null;
for (const table of ['academic_years','backlogs','branches','brand_settings','events','conversations','cumulative_results','curriculums','device_tokens','discussions','discussion_messages','event_registrations','exam_rooms','exam_schedules','examinations','internships','library_books','library_transactions','marks','messages','notice_reads','notifications','password_reset_tokens','placement_drives','programs','projects','scholarships','scholarship_applications','semesters','semester_results','syllabi','teaching_assignments']) assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
assert.match(migration, /legacy_data_json/);
assert.match(worker, /\/api\/admin\/migration\/import/);
assert.match(worker, /authUser\.role !== 'OWNER'/);
assert.doesNotMatch(webApi, /kist-digital-college-portal-pro\.onrender\.com/);
if (hasAndroidProject) {
  assert.doesNotMatch(androidApi, /kist-digital-college-portal-pro\.onrender\.com/);
  assert.match(gradle, /KIST_WORKER_API_URL/);
  assert.match(activity, /KistNativeConfig/);
} else {
  console.log('SKIP: Android integration assertions; this source package does not include the sibling Android app project.');
}
assert.match(webApi, /allowOfflineDemo &&/);
assert.match(webApi, /KIST_ALLOW_OFFLINE_DEMO === true/);
assert.doesNotMatch(webApi, /Render cold start/);
console.log('Cloudflare migration fix checks passed.');
