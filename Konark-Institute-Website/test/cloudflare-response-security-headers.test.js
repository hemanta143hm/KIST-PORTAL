const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');

for (const fragment of [
  'function applySecurityHeaders(headers = {})',
  "responseHeaders.set('X-Content-Type-Options', 'nosniff')",
  "responseHeaders.set('X-Frame-Options', 'DENY')",
  "responseHeaders.set('Referrer-Policy', 'strict-origin-when-cross-origin')",
  "responseHeaders.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')",
  'headers: applySecurityHeaders(corsHeaders)',
  "const headers=applySecurityHeaders(corsHeaders);headers.set('Content-Type','text/csv; charset=utf-8')",
  'const headers = applySecurityHeaders(corsHeaders);',
  "applySecurityHeaders({ 'Content-Type': 'application/json', ...headers })",
  'return new Response(fileResponse.body, { status: 200, headers });',
]) {
  assert.ok(source.includes(fragment), `Missing expected response security contract: ${fragment}`);
}

console.log('Cloudflare response security header contract checks passed.');
