const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const worker = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');

const health = worker.match(/if \(path === '\/api\/health' \|\| path === '\/health'\) \{([\s\S]*?)\n      \}/);
assert.ok(health, 'health endpoint must exist');
assert.match(health[1], /httpStatus = 503/);
assert.match(health[1], /dbStatus = 'unavailable'/);
assert.match(health[1], /schemaStatus = 'not_initialized'/);
assert.match(health[1], /success: httpStatus === 200/);
assert.doesNotMatch(health[1], /dbErr\.message/);
assert.match(worker, /responseHeaders\.set\('X-Content-Type-Options', 'nosniff'\)/);
assert.match(worker, /responseHeaders\.set\('X-Frame-Options', 'DENY'\)/);
assert.match(worker, /responseHeaders\.set\('Referrer-Policy', 'strict-origin-when-cross-origin'\)/);
assert.match(worker, /responseHeaders\.set\('Permissions-Policy', 'camera=\(\), microphone=\(\), geolocation=\(\)'\)/);
console.log('KIST Phase 1 security hardening checks passed.');
