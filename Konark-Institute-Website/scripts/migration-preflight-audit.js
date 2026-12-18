#!/usr/bin/env node
'use strict';

// Patch 20: read-only MongoDB -> D1 / Google Drive migration preflight.
// Reads project files only. It does not connect to MongoDB, D1, Google Drive,
// Cloudflare, or the network; it does not read secret values or modify source files.

const fs = require('node:fs');
const path = require('node:path');

const root = process.cwd();
const exists = (p) => fs.existsSync(path.join(root, p));
const read = (p) => {
  try { return fs.readFileSync(path.join(root, p), 'utf8'); }
  catch { return ''; }
};
const walk = (dir, accept = () => true) => {
  const base = path.join(root, dir);
  if (!fs.existsSync(base)) return [];
  const out = [];
  const visit = (current) => {
    for (const ent of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) visit(full);
      else {
        const rel = path.relative(root, full).split(path.sep).join('/');
        if (accept(rel)) out.push(rel);
      }
    }
  };
  visit(base);
  return out.sort();
};
const countMatches = (text, regex) => [...text.matchAll(regex)].length;
const migrations = walk('migrations', (p) => /^migrations\/\d+.*\.sql$/i.test(p));
const modelFiles = walk('server/models', (p) => p.endsWith('.js'));
const routeFiles = walk('server/routes', (p) => p.endsWith('.js'));
const appSource = read('server/app.js');
const worker = read('src/index.js');
const stagingSql = read('migrations/0004_legacy_import_staging.sql');
const modelCoverageSql = read('migrations/0005_legacy_model_coverage.sql');
const storageMigration = read('server/services/storageMigration.js');
const packageJson = read('package.json');
const wrangler = read('wrangler.jsonc');

const routeImports = [...appSource.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*require\s*\(['"]\.\/routes\/([^'"]+)['"]\)/g)];
const mountedRouteNames = routeImports.filter(m => new RegExp(`\\bapp\\.use\\s*\\([^\\n]*\\b${m[1]}\\b`).test(appSource)).map(m => m[2]);
const rawArchiveEndpoint = /\/api\/admin\/migration\/import/.test(worker)
  && /legacy_import_records/.test(worker)
  && /payload_json/.test(worker);
const archiveOnlyWarning = /does not make an unported module production-ready|Feature normalization and route cutover remain separate/i.test(worker);
const hasDriveUpload = /\/api\/drive\/upload/.test(worker);
const hasDriveDownload = /driveDownloadMatch|drive\/files\//i.test(worker) && /alt=media|download/i.test(worker);
const firebaseLegacy = /firebase|FIREBASE_STORAGE_BUCKET|uploadBufferToFirebase/i.test(storageMigration + read('server/services/storageService.js'));
const mongooseDependency = /"mongoose"\s*:/.test(packageJson);
const localFsStorage = /fs\.readFileSync|fs\.readdirSync|STORAGE_DIR|uploads\//i.test(storageMigration + read('server/services/storageService.js'));
const d1Placeholder = /database_id\s*[:=]\s*["'](?:YOUR_|REPLACE|PLACEHOLDER|<)/i.test(wrangler);
const roleMappingPresent = /TEACHER.{0,80}FACULTY|FACULTY.{0,80}TEACHER/is.test(read('CLOUDFLARE_MIGRATION_STATUS.md') + read('DATA_MIGRATION_GUIDE.md'));
const migrationNums = migrations.map(p => Number((p.match(/\/(\d+)/) || [])[1])).filter(Number.isFinite);
const latestMigration = migrationNums.length ? Math.max(...migrationNums) : null;
const report = [];
report.push('# Patch 20 — MongoDB to D1 / Google Drive migration preflight');
report.push('');
report.push(`- Generated: ${new Date().toISOString()}`);
report.push('- Mode: READ-ONLY source audit');
report.push('- External connections: none (MongoDB, D1, Google Drive, Cloudflare and network were not contacted)');
report.push('- Secrets: secret values were not read or printed');
report.push('');
report.push('## Inventory');
report.push(`- Mongoose model files: **${modelFiles.length}**`);
report.push(`- Express route modules in server/routes: **${routeFiles.length}**`);
report.push(`- Express route mounts detected in server/app.js: **${mountedRouteNames.length}**`);
report.push(`- Numbered SQL migrations found: **${migrations.length}** (highest number: ${latestMigration ?? 'not found'})`);
report.push(`- Worker source present: **${exists('src/index.js') ? 'yes' : 'no'}**`);
report.push(`- Migration staging SQL present: **${exists('migrations/0004_legacy_import_staging.sql') ? 'yes' : 'no'}**`);
report.push(`- Model coverage SQL present: **${exists('migrations/0005_legacy_model_coverage.sql') ? 'yes' : 'no'}**`);
report.push('');
report.push('## Findings');
report.push(`- Raw legacy archive import endpoint detected: **${rawArchiveEndpoint ? 'yes' : 'no'}**`);
report.push(`- Worker explicitly warns that archive import is not feature normalization: **${archiveOnlyWarning ? 'yes' : 'no'}**`);
report.push(`- Generic JSON-preservation staging schema detected: **${/legacy_data_json/.test(modelCoverageSql) ? 'yes' : 'no'}**`);
report.push(`- Google Drive upload endpoint marker detected: **${hasDriveUpload ? 'yes' : 'no'}**`);
report.push(`- Google Drive authenticated download endpoint marker detected: **${hasDriveDownload ? 'yes' : 'no'}**`);
report.push(`- Legacy Firebase storage migration code detected: **${firebaseLegacy ? 'yes' : 'no'}**`);
report.push(`- Mongoose dependency remains in package.json: **${mongooseDependency ? 'yes' : 'no'}**`);
report.push(`- Legacy local-filesystem storage code detected: **${localFsStorage ? 'yes' : 'no'}**`);
report.push(`- D1 database ID placeholder detected in wrangler.jsonc: **${d1Placeholder ? 'yes' : 'no'}**`);
report.push(`- TEACHER → FACULTY mapping is documented: **${roleMappingPresent ? 'yes' : 'no'}**`);
report.push('');
report.push('## Migration safety conclusion');
report.push('**LIVE DATA MIGRATION IS NOT AUTHORIZED BY THIS AUDIT.** This report cannot establish MongoDB record counts, D1 live counts, missing/duplicate IDs, foreign-key integrity of live data, Drive object existence, file checksums, or per-role access. Those require separately authorized read-only source exports and live verification.');
report.push('');
report.push('### Required before any import');
report.push('1. Produce a read-only MongoDB export and per-collection counts; preserve source IDs and timestamps.');
report.push('2. Confirm a verified backup and restore procedure for MongoDB and every legacy file store.');
report.push('3. Build an explicit field-level map for all models, including embedded fields, arrays, enums, references and unique indexes.');
report.push('4. Decide and test stable ID and role mappings (including TEACHER/FACULTY) before writing rows.');
report.push('5. Confirm normalized D1 destination tables and constraints; raw JSON archive rows are not a normalized migration.');
report.push('6. Inventory every file, compute SHA-256 and byte size, upload bytes to private Google Drive, then verify Drive IDs and metadata in D1.');
report.push('7. Run a dry-run reconciliation and obtain explicit approval before any write/import or production cutover.');
report.push('');
report.push('## Detected model files');
report.push(...(modelFiles.length ? modelFiles.map(p => `- ${p}`) : ['- none']));
report.push('');
report.push('## Detected migration files');
report.push(...(migrations.length ? migrations.map(p => `- ${p}`) : ['- none']));
report.push('');
report.push('## Detected route mounts');
report.push(...(mountedRouteNames.length ? [...new Set(mountedRouteNames)].sort().map(n => `- ${n}`) : ['- none detected by static pattern']));
report.push('');
report.push('> This is a static source audit only. A detected endpoint or migration file does not prove live configuration, successful data transfer, or production parity.');

const outDir = path.join(root, 'migration-audit');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outPath = path.join(outDir, `patch-20-preflight-${stamp}.md`);
fs.writeFileSync(outPath, report.join('\n') + '\n', { flag: 'wx' });
console.log(report.slice(0, 30).join('\n'));
console.log(`\nFull report: ${path.relative(root, outPath)}`);
console.log('\nREAD-ONLY AUDIT COMPLETE. No database, cloud storage, source data, or production configuration was changed.');
