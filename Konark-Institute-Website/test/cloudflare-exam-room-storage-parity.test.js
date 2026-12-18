import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
const root = process.cwd();
const blockPath = path.join(root, 'src', 'route-block.js');
const indexPath = path.join(root, 'src', 'index.js');
const block = fs.readFileSync(blockPath, 'utf8');
const index = fs.readFileSync(indexPath, 'utf8');
for (const marker of [
  'Patch 18: legacy-compatible Exam Room APIs',
  "'/api/storage/status'", "'/api/storage/node-health'", 'examRoomMatch',
  "Owner authorization required.", "Owner/Teacher authorization required.",
  'd1_exam_room', 'd1_exam_schedule', 'activeOnly', 'roomType',
  'Cannot delete room', 'GOOGLE_DRIVE_CLIENT_ID', 'GOOGLE_DRIVE_CLIENT_SECRET',
  'GOOGLE_DRIVE_REFRESH_TOKEN', "metadataProvider: 'CLOUDFLARE_D1'",
  'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)',
  "provider: 'GOOGLE_DRIVE'"
]) assert.ok(block.includes(marker), `Missing parity/security marker: ${marker}`);
assert.ok(block.includes("request.method === 'PATCH'"));
assert.ok(block.includes("request.method === 'DELETE'"));
assert.ok(block.includes('lower(room_name)=lower(?)'));
for (const forbidden of ['CLOUDFLARE_R2','REMOTE_TERMUX_STORAGE','TERMUX_STORAGE_BASE_URL','env.STORAGE']) {
  assert.ok(!block.includes(forbidden), `Forbidden storage provider found in Patch 18 block: ${forbidden}`);
  assert.ok(!index.includes(forbidden), `Forbidden storage provider remains in Worker source: ${forbidden}`);
}
assert.ok(index.includes('Patch 18: legacy-compatible Exam Room APIs'), 'Patch 18 block is not installed in src/index.js');
console.log('Patch 18 Exam Room + Google Drive/D1 storage contract checks passed.');
