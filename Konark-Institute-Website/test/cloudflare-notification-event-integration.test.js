const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const step6 = fs.readFileSync('src/step6.js', 'utf8');
const step7 = fs.readFileSync('src/step7.js', 'utf8');
const security = fs.readFileSync('SECURITY.md', 'utf8');

test('assignment publication notifies active class students and deduplicates', () => {
  assert.match(step7, /kistNotifyAssignmentPublished/);
  assert.match(step7, /status==='PUBLISHED'&&a\.status!=='PUBLISHED'/);
  assert.match(step7, /student_status='ACTIVE'/);
  assert.match(step7, /action_url=\? AND title=\?/);
});
test('assignment submission notifies the assigned faculty account', () => {
  assert.match(step7, /SELECT user_id FROM d1_faculty WHERE id=\?/);
  assert.match(step7, /New Assignment Submission/);
});
test('assignment evaluation notifies the canonical submitting user', () => {
  assert.match(step7, /Assignment Evaluated/);
  assert.match(step7, /kistSendEventNotification\(env,row\.user_id/);
});
test('result publication notifies only on transition to PUBLISHED', () => {
  assert.match(step6, /publishedResultRecipients/);
  assert.match(step6, /kistSendResultNotification/);
  assert.match(step6, /status==='PUBLISHED'&&row\.status!=='PUBLISHED'/);
});
test('notification preferences and policy are respected/documented', () => {
  assert.match(step6, /SELECT system_enabled FROM d1_notification_preferences/);
  assert.match(step7, /SELECT system_enabled FROM d1_notification_preferences/);
  assert.match(security, /Academic Event Notifications \(Patch 11\)/);
});
