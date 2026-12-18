import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const security = readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8');
test('Worker applies limits to write methods before route parsing', () => {
  assert.match(source, /KIST_REQUEST_BODY_LIMIT_V1/);
  assert.match(source, /\['POST', 'PUT', 'PATCH'\]\.includes\(request\.method\)/);
  assert.match(source, /1 \* 1024 \* 1024/);
  assert.match(source, /26 \* 1024 \* 1024/);
});
test('Worker rejects declared and streamed oversized bodies with 413', () => {
  assert.match(source, /Number\(declaredLength\) > maxBodyBytes/);
  assert.match(source, /request\.body\.getReader\(\)/);
  assert.match(source, /received > maxBodyBytes/);
  assert.match(source, /\}, 413, corsHeaders\)/);
});
test('Security documentation describes JSON and multipart limits', () => {
  assert.match(security, /Request Body Limits/);
  assert.match(security, /1 MiB/);
  assert.match(security, /26 MiB/);
});
