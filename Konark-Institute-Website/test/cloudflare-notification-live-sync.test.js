const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const live = fs.readFileSync(path.join(root, 'scripts/notification-live-sync.js'), 'utf8');

test('live sync polls only authenticated notification endpoints at a bounded interval', () => {
  assert.match(live, /localStorage\.getItem\('token'\)/);
  assert.match(live, /\/api\/notifications\/unread-count/);
  assert.match(live, /\/api\/notifications\/owner\/stats/);
  assert.match(live, /setInterval\(refresh, 30000\)/);
  assert.match(live, /Authorization: `Bearer \$\{token\}`/);
});

test('live sync pauses while hidden or offline and prevents overlapping requests', () => {
  assert.match(live, /document\.visibilityState === 'hidden'/);
  assert.match(live, /!navigator\.onLine/);
  assert.match(live, /if \(stopped \|\| inFlight/);
  assert.match(live, /pagehide/);
});

for (const role of ['student', 'teacher', 'owner']) {
  test(`${role} notification page is wired to live updates`, () => {
    const html = fs.readFileSync(path.join(root, role, 'notifications.html'), 'utf8');
    assert.match(html, /notification-live-sync\.js/);
    assert.match(html, /kist:notifications-updated/);
  });
}

test('patch does not add migrations or modify database schema', () => {
  assert.equal(fs.existsSync(path.join(root, 'migrations/0024_notification_live_sync.sql')), false);
});
