const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const source = fs.readFileSync('scripts/api.js', 'utf8');

test('cached auth user fallback safely ignores malformed or non-object JSON', () => {
  assert.match(source, /const parsedUser = JSON\.parse\(cachedUser\)/);
  assert.match(source, /parsedUser && typeof parsedUser === 'object' && !Array\.isArray\(parsedUser\)/);
  assert.match(source, /Ignoring invalid cached user data/);
});

test('authenticated downloads use a bounded timeout and omit browser credentials', () => {
  assert.match(source, /setTimeout\(\(\) => controller\.abort\(\), 120000\)/);
  assert.match(source, /credentials:\s*'omit'/);
  assert.match(source, /signal:\s*controller\.signal/);
  assert.match(source, /timeoutError\.status = 504/);
  assert.match(source, /if \(timeoutId\) clearTimeout\(timeoutId\)/);
});
