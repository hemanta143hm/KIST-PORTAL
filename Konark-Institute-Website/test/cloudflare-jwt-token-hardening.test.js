const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const source = fs.readFileSync('src/index.js', 'utf8');
const start = source.indexOf('async function verifyAuthToken(authHeader, env) {');
const end = source.indexOf('\nasync function getGoogleDriveAccessToken(env) {', start);
assert.ok(start >= 0 && end > start, 'verifyAuthToken function must exist');
const verifier = source.slice(start, end);

test('JWT verifier rejects oversized and malformed compact tokens', () => {
  assert.match(verifier, /token\.length > 8192/);
  assert.match(verifier, /A-Za-z0-9_-.*\\\./);
});

test('JWT verifier requires HS256 and JWT type', () => {
  assert.match(verifier, /header\.alg !== 'HS256' \|\| header\.typ !== 'JWT'/);
});

test('JWT verifier validates required claims and bounded timestamps', () => {
  assert.match(verifier, /typeof payload\.userId !== 'string'/);
  assert.match(verifier, /typeof payload\.sessionId !== 'string'/);
  assert.match(verifier, /typeof payload\.jti !== 'string'/);
  assert.match(verifier, /Number\.isInteger\(payload\.iat\)/);
  assert.match(verifier, /payload\.exp - payload\.iat > 86400/);
});

test('JWT verifier retains signature, active-user and persistent-session checks', () => {
  assert.match(verifier, /crypto\.subtle\.verify/);
  assert.match(verifier, /d1_user WHERE id = \?/);
  assert.match(verifier, /auth_sessions WHERE id = \? AND user_id = \? AND token_id = \? AND revoked_at IS NULL AND expires_at > \?/);
});
