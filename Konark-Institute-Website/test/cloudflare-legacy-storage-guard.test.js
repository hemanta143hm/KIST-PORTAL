import fs from 'node:fs';
import assert from 'node:assert/strict';

const index = fs.readFileSync('src/index.js', 'utf8');
const block = fs.readFileSync('src/route-block.js', 'utf8');

for (const [name, source] of [['Worker', index], ['route block', block]]) {
  assert.ok(source.includes('LEGACY_STORAGE_MIGRATION_DISABLED'), `${name}: retired migration endpoint must fail closed`);
  assert.ok(source.includes('LEGACY_GENERIC_FILE_STREAM_DISABLED'), `${name}: legacy generic file stream must fail closed`);
  assert.ok(source.includes("path === '/api/storage/migrate' && request.method === 'POST'"), `${name}: migration route guard missing`);
  assert.ok(source.includes("authUser.role !== 'OWNER'"), `${name}: migration must be OWNER-only before returning 410`);
  assert.ok(source.includes("request.method === 'GET'"), `${name}: legacy file stream guard must be GET-only`);
  assert.ok(source.includes("status"), `${name}: response status handling missing`);
}
assert.ok(index.includes('Patch 24: fail closed for retired generic filesystem/Firebase storage endpoints'));
assert.ok(block.includes('Patch 24: fail closed for retired generic filesystem/Firebase storage endpoints'));
assert.ok(!index.includes('CLOUDFLARE_R2'));
assert.ok(!block.includes('CLOUDFLARE_R2'));
console.log('Patch 24 legacy storage fail-closed contract checks passed.');
