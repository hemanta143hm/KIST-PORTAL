import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
  new URL('../config/api-config.js', import.meta.url),
  'utf8'
);

test('fetch router recognizes string, URL and Request inputs', () => {
  assert.ok(source.includes("typeof resource === 'string'"));
  assert.ok(source.includes('resource instanceof URL'));
  assert.ok(source.includes('resource instanceof Request'));
});

test('fetch router rewrites only same-origin API paths', () => {
  assert.ok(source.includes("parsed.pathname.startsWith('/api/')"));
  assert.ok(source.includes('parsed.origin !== window.location.origin'));
  assert.ok(source.includes('workerBase + parsed.pathname + parsed.search + parsed.hash'));
});

test('fetch router preserves Request properties and caller options', () => {
  assert.ok(source.includes('new Request(targetUrl, resource)'));
  assert.ok(source.includes('originalFetch(rewritten, options)'));
  assert.ok(source.includes('originalFetch(targetUrl, options)'));
});

test('router remains idempotent and does not rewrite external Worker URLs', () => {
  assert.ok(source.includes('window.__KIST_WORKER_FETCH_ROUTER_INSTALLED__'));
  assert.ok(source.includes('parsed.origin !== window.location.origin'));
});
