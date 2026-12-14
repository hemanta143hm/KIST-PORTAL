const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const worker = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'migrations/0009_password_recovery.sql'), 'utf8');
const checks = [
  ["forgot-password Worker route", "'/api/auth/forgot-password'"],
  ["verify-reset-token Worker route", "'/api/auth/verify-reset-token'"],
  ["reset-password Worker route", "'/api/auth/reset-password'"],
  ["owner recovery Worker route", "'/api/auth/recover-owner-password'"],
  ['Gmail API delivery', 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'],
  ['Gmail OAuth refresh', 'https://oauth2.googleapis.com/token'],
  ['hashed reset token lookup', 'token_hash=?'],
  ['session revocation on reset', 'UPDATE auth_sessions SET revoked_at=? WHERE user_id=?'],
  ['owner recovery one-time use table', 'owner_recovery_uses'],
  ['email enumeration-safe response', 'If an eligible account matches'],
];
for (const [label, token] of checks) {
  if (!worker.includes(token)) throw new Error(`FAIL ${label}`);
  console.log(`PASS ${label}`);
}
for (const token of ['kist_password_reset_tokens','auth_recovery_attempts','owner_recovery_uses','token_hash TEXT NOT NULL UNIQUE']) {
  if (!migration.includes(token)) throw new Error(`FAIL migration ${token}`);
  console.log(`PASS migration ${token}`);
}
