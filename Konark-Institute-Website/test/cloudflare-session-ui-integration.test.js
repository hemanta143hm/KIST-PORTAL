import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const ui = readFileSync(resolve(root, 'scripts/security-sessions.js'), 'utf8');
const css = readFileSync(resolve(root, 'styles/security-sessions.css'), 'utf8');
const roles = ['student', 'teacher', 'owner'];

test('session center pages exist for all three portal roles and enforce role access', () => {
  for (const role of roles) {
    const page = readFileSync(resolve(root, role, 'security-sessions.html'), 'utf8');
    assert.match(page, new RegExp(`data-kist-role="${role.toUpperCase()}"`));
    assert.match(page, /security-sessions\.js/);
    assert.match(page, /api\.js/);
    assert.match(page, /settings\.html/);
  }
  assert.match(ui, /protectPage\(role\)/);
});

test('session UI uses the Patch 08 endpoints and protects current session controls', () => {
  assert.match(ui, /\/api\/auth\/sessions/);
  assert.match(ui, /\/revoke-others/);
  assert.match(ui, /encodeURIComponent\(sessionId\)/);
  assert.match(ui, /session\.current !== true/);
  assert.match(ui, /current session will remain active/i);
});

test('untrusted session fields are rendered with textContent, not HTML injection', () => {
  assert.match(ui, /\.textContent\s*=/);
  assert.doesNotMatch(ui, /\.innerHTML\s*=/);
  assert.match(ui, /window\.confirm\(/);
});

test('session UI includes responsive styles and accessible status announcements', () => {
  assert.match(css, /@media\s*\(max-width:\s*600px\)/);
  for (const role of roles) {
    const page = readFileSync(resolve(root, role, 'security-sessions.html'), 'utf8');
    assert.match(page, /aria-live="polite"/);
    assert.match(page, /aria-busy="true"/);
  }
});
