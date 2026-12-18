import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const worker = readFileSync(new URL('src/index.js', root), 'utf8');
const security = readFileSync(new URL('SECURITY.md', root), 'utf8');

test('session inventory is authenticated, user-scoped and bounded', () => {
  const start = worker.indexOf('KIST_PATCH_08_SESSION_MANAGEMENT');
  const end = worker.indexOf('// 3. Academic Years', start);
  assert.ok(start >= 0 && end > start, 'session routes must be installed before academic routes');
  const block = worker.slice(start, end);
  assert.match(block, /verifyAuthToken\(request\.headers\.get\('Authorization'\), env\)/);
  assert.match(block, /WHERE user_id=\? AND revoked_at IS NULL AND expires_at>\?/);
  assert.match(block, /LIMIT 25/);
  assert.match(block, /current:row\.id === authUser\.sessionId/);
});

test('revoking other sessions preserves current session and scopes by user', () => {
  assert.match(worker, /WHERE user_id=\? AND id<>\? AND revoked_at IS NULL AND expires_at>\?/);
  assert.match(worker, /OTHER_SESSIONS_REVOKED/);
});

test('individual revocation cannot target another user account', () => {
  assert.match(worker, /SELECT id FROM auth_sessions WHERE id=\? AND user_id=\? AND revoked_at IS NULL/);
  assert.match(worker, /UPDATE auth_sessions SET revoked_at=\? WHERE id=\? AND user_id=\? AND revoked_at IS NULL/);
  assert.match(worker, /SESSION_REVOKED/);
});

test('security policy documents user-scoped session management', () => {
  assert.match(security, /## Session Management/);
  assert.match(security, /verified canonical user ID/);
  assert.match(security, /25 most recent active sessions/);
});
