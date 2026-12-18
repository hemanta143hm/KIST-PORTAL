#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(process.argv[2] || process.cwd());
const modelsDir = path.join(root, 'server', 'models');
const migrationsDir = path.join(root, 'migrations');
const outDir = path.join(root, 'migration-audit');

function fail(message) {
  console.error(`Patch 22 audit stopped: ${message}`);
  process.exit(1);
}
if (!fs.existsSync(modelsDir) || !fs.existsSync(migrationsDir)) {
  fail('Expected server/models and migrations directories. Run this from the Konark-Institute-Website project.');
}

function snake(value) {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[-\s]+/g, '_').toLowerCase();
}
function readFiles(dir, ext) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return readFiles(full, ext);
    return entry.isFile() && entry.name.toLowerCase().endsWith(ext) ? [full] : [];
  });
}
function findMatchingBrace(source, openIndex) {
  let depth = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  for (let i = openIndex; i < source.length; i++) {
    const c = source[i], n = source[i + 1];
    if (lineComment) { if (c === '\n') lineComment = false; continue; }
    if (blockComment) { if (c === '*' && n === '/') { blockComment = false; i++; } continue; }
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '/' && n === '/') { lineComment = true; i++; continue; }
    if (c === '/' && n === '*') { blockComment = true; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) return i;
  }
  return -1;
}
function extractSchema(source, modelName) {
  const modelCall = new RegExp("mongoose\\.model\\(\\s*['\\\"]" + modelName + "['\\\"]\\s*,\\s*([A-Za-z_$][\\w$]*)").exec(source);
  let match = null;
  if (modelCall) {
    const schemaVar = modelCall[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    match = new RegExp('(?:const|let|var)\\s+' + schemaVar + '\\s*=\\s*new\\s+mongoose\\.Schema\\s*\\(').exec(source);
  }
  if (!match) {
    const marker = /new\s+mongoose\.Schema\s*\(/g;
    const matches = [...source.matchAll(marker)];
    if (matches.length !== 1) return null;
    match = matches[0];
  }
  const open = source.indexOf('{', match.index + match[0].length);
  if (open < 0) return null;
  const close = findMatchingBrace(source, open);
  if (close < 0) return null;
  const body = source.slice(open + 1, close);
  const starts = [];
  const re = /^ {2,8}([A-Za-z_$][\w$]*)\s*:\s*/gm;
  let m;
  while ((m = re.exec(body))) {
    const indent = m[0].match(/^ */)[0].length;
    if (indent !== 4) continue;
    starts.push({ name: m[1], start: m.index, valueStart: re.lastIndex });
  }
  const fields = starts.map((item, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].start : body.length;
    const snippet = body.slice(item.valueStart, end);
    const type = inferType(snippet);
    const refs = [...snippet.matchAll(/\bref\s*:\s*['"]([^'"]+)['"]/g)].map(x => x[1]);
    const required = /\brequired\s*:\s*\[?\s*true\b/.test(snippet);
    const hasDefault = /\bdefault\s*:/.test(snippet);
    const enums = /\benum\s*:/.test(snippet);
    return { name: item.name, column: snake(item.name), type, required, hasDefault, enum: enums, refs };
  });
  const timestamps = /timestamps\s*:\s*true/.test(source.slice(close, Math.min(source.length, close + 1200)));
  if (timestamps) {
    fields.push({ name: 'createdAt (automatic)', column: 'created_at', type: 'TEXT', required: false, hasDefault: true, enum: false, refs: [] });
    fields.push({ name: 'updatedAt (automatic)', column: 'updated_at', type: 'TEXT', required: false, hasDefault: true, enum: false, refs: [] });
  }
  return fields;
}
function inferType(snippet) {
  const head = snippet.slice(0, 700);
  if (/type\s*:\s*\[/.test(head) || /mongoose\.Schema\.Types\.Mixed|type\s*:\s*\{/.test(head)) return 'JSON/TEXT review';
  if (/Schema\.Types\.ObjectId|Types\.ObjectId/.test(head)) return 'TEXT (reference)';
  if (/type\s*:\s*Date\b/.test(head)) return 'TEXT (date/time)';
  if (/type\s*:\s*Boolean\b/.test(head)) return 'INTEGER (boolean)';
  if (/type\s*:\s*Number\b/.test(head)) return 'REAL/INTEGER review';
  if (/type\s*:\s*String\b/.test(head)) return 'TEXT';
  return 'COMPLEX/REVIEW';
}
function parseSqlSchema(sqlFiles) {
  const tables = new Map();
  const foreignKeys = new Map();
  const indexes = [];
  const createRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([\w]+)[`"']?\s*\(([\s\S]*?)\)\s*;/gi;
  for (const file of sqlFiles) {
    const sql = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = createRe.exec(sql))) {
      const table = m[1];
      const cols = tables.get(table) || new Set();
      const fks = foreignKeys.get(table) || [];
      for (const raw of m[2].split(/\r?\n/)) {
        const line = raw.trim().replace(/,$/, '');
        if (!line) continue;
        const fk = line.match(/^FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+([\w]+)\s*\(([^)]+)\)/i);
        if (fk) { fks.push({ column: fk[1].trim(), target: fk[2], targetColumn: fk[3].trim(), file: path.basename(file) }); continue; }
        if (/^(CONSTRAINT|PRIMARY\s+KEY|UNIQUE\s*\(|CHECK\s*\()/i.test(line)) continue;
        const cm = line.match(/^[`"']?([A-Za-z_][\w]*)[`"']?\s+(TEXT|INTEGER|REAL|BLOB|NUMERIC)\b/i);
        if (cm) cols.add(cm[1]);
      }
      tables.set(table, cols); foreignKeys.set(table, fks);
    }
    const alterRe = /ALTER\s+TABLE\s+[`"']?([\w]+)[`"']?\s+ADD\s+COLUMN\s+[`"']?([\w]+)[`"']?/gi;
    while ((m = alterRe.exec(sql))) {
      const cols = tables.get(m[1]) || new Set(); cols.add(m[2]); tables.set(m[1], cols);
    }
    for (const ix of sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w]+)/gi)) indexes.push(ix[1]);
  }
  return { tables, foreignKeys, indexes };
}
function aliasTarget(source) {
  const direct = source.match(/module\.exports\s*=\s*require\s*\(\s*['"]\.\/([A-Za-z0-9_]+)['"]\s*\)/);
  if (direct) return direct[1];
  const assigned = source.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\s*\(\s*['"]\.\/([A-Za-z0-9_]+)['"]\s*\)/);
  if (assigned && new RegExp('module\\.exports\\s*=\\s*' + assigned[1] + '\\s*;?').test(source)) return assigned[2];
  return null;
}

const modelFiles = readFiles(modelsDir, '.js');
const sqlFiles = readFiles(migrationsDir, '.sql');
const sql = parseSqlSchema(sqlFiles);
const models = [];
for (const file of modelFiles) {
  const source = fs.readFileSync(file, 'utf8');
  const name = path.basename(file, '.js');
  const alias = aliasTarget(source);
  if (alias) {
    models.push({ name, file: path.relative(root, file), alias, table: `d1_${snake(alias)}`, fields: [], status: 'MODEL_ALIAS', missing: [], refs: [] });
    continue;
  }
  const fields = extractSchema(source, name);
  if (!fields) {
    models.push({ name, file: path.relative(root, file), table: `d1_${snake(name)}`, fields: [], status: 'SCHEMA_NOT_PARSED', missing: [], refs: [] });
    continue;
  }
  const table = `d1_${snake(name)}`;
  const columns = sql.tables.get(table) || new Set();
  const missing = fields.filter(f => !columns.has(f.column));
  const refs = fields.flatMap(f => f.refs.map(ref => ({ field: f.name, ref })));
  models.push({ name, file: path.relative(root, file), table, fields, status: sql.tables.has(table) ? 'TABLE_DECLARED_STATIC_ONLY' : 'TARGET_TABLE_NOT_FOUND', missing, refs });
}
models.sort((a,b) => a.name.localeCompare(b.name));
const now = new Date().toISOString();
const stamp = now.replace(/[:.]/g, '-');
const aliasModels = models.filter(m => m.status === 'MODEL_ALIAS');
const unmapped = models.filter(m => m.status === 'TARGET_TABLE_NOT_FOUND' || m.status === 'SCHEMA_NOT_PARSED');
const missingTotal = models.reduce((n,m) => n + m.missing.length, 0);
const modelTargets = [...new Set(models.filter(m => m.status !== 'MODEL_ALIAS').map(m => m.table))];
const declaredModelTargets = modelTargets.filter(table => sql.tables.has(table));
const sensitivePattern = /(password|hash|token|secret|otp|reset)/i;
const filePattern = /(file|document|photo|image|avatar|attachment|storage|url|path|logo)/i;
const sensitive = models.flatMap(m => m.fields.filter(f => sensitivePattern.test(f.name)).map(f => `${m.name}.${f.name}`));
const fileFields = models.flatMap(m => m.fields.filter(f => filePattern.test(f.name)).map(f => `${m.name}.${f.name}`));
const lines = [];
lines.push('# Patch 22 — Field-level mapping & migration readiness audit', '', `- Generated: ${now}`, '- Mode: READ-ONLY static source inspection', '- External connections: none', '- Database records, secrets and file bytes: not accessed', '', '## Summary', `- Mongoose model files inspected: **${models.length}**`, `- Parsed schema definitions: **${models.filter(m => m.fields.length).length}**`, `- Alias model files (no separate collection inferred): **${aliasModels.length}**`, `- Unique D1 targets proposed by parsed model files: **${modelTargets.length}**`, `- Model target tables found somewhere in migration history: **${declaredModelTargets.length}/${modelTargets.length}**`, `- Distinct table names across all migration DDL (historical included): **${sql.tables.size}**`, `- Models with missing target tables or unparsed schemas: **${unmapped.length}**`, `- Source fields with no same-name snake_case D1 column: **${missingTotal}**`, `- Static foreign-key declarations across historical CREATE TABLE statements: **${[...sql.foreignKeys.values()].reduce((n,a)=>n+a.length,0)}**`, '', '## Model-by-model field comparison', 'The field comparison uses a conservative same-name camelCase-to-snake_case heuristic. SQL columns are collected across all migration files, including historical/replaced table definitions; this is not a replayed final-schema calculation. Missing-column flags require manual review and are not proof that a mapping is absent because intentional aliases, JSON packing, legacy compatibility fields, or application-level transformations may exist.', '');
for (const m of models) {
  lines.push(`### ${m.name}`, `- Source: \`${m.file}\``);
  if (m.alias) {
    lines.push(`- Status: MODEL_ALIAS → \`${m.alias}\``, `- Resolved D1 target: \`${m.table}\``, '- Interpretation: this file re-exports another Mongoose model and does not declare an independent schema/collection. Do not create a duplicate D1 table solely for this alias.');
    continue;
  }
  lines.push(`- Target: \`${m.table}\``, `- Status: **${m.status}**`, `- Mongoose fields parsed: ${m.fields.length}`, `- Fields without same-name D1 column: ${m.missing.length}`);
  if (m.fields.length) {
    lines.push('', '| Mongoose field | Proposed D1 column | In D1 table | Static type hint | Required | Default | Enum | References |', '|---|---|---|---|---|---|---|---|');
    for (const f of m.fields) lines.push(`| ${f.name} | ${f.column} | ${(sql.tables.get(m.table)||new Set()).has(f.column) ? 'YES' : 'REVIEW'} | ${f.type} | ${f.required ? 'yes' : 'no/not detected'} | ${f.hasDefault ? 'yes' : 'no'} | ${f.enum ? 'yes' : 'no'} | ${f.refs.join(', ') || '—'} |`);
  }
  if (m.missing.length) lines.push('', '**Review fields:** ' + m.missing.map(f => `\`${f.name}\`→\`${f.column}\``).join(', '));
  if (m.refs.length) lines.push('', '**Mongoose refs:** ' + m.refs.map(r => `${r.field} → ${r.ref}`).join('; '));
  lines.push('');
}
lines.push('## Cross-cutting review queues', '', '### Sensitive fields', sensitive.length ? sensitive.map(x => `- ${x}`).join('\n') : '- No matching field names detected.');
lines.push('', '### File-like fields', fileFields.length ? fileFields.map(x => `- ${x}`).join('\n') : '- No matching field names detected.');
lines.push('', '### Foreign-key declarations found in SQL migrations');
for (const [table, fks] of sql.foreignKeys) for (const fk of fks) lines.push(`- ${table}.${fk.column} → ${fk.target}.${fk.targetColumn} (${fk.file})`);
lines.push('', '## Migration readiness blockers / required manual checks', '- This is a static source comparison, not a live migration dry run. No MongoDB, D1, Cloudflare API, Google Drive or secret store was contacted.', '- Review every field flagged REVIEW. Same-name comparison does not understand all aliases, nested objects, arrays, virtuals, middleware transformations, or business-level serialization.', '- Verify required/default/enum/unique/index semantics against the actual D1 constraints and Worker validation.', '- Verify every Mongoose ref target and confirm D1 foreign keys match the intended relationship and delete/update behavior.', '- Review ObjectId-to-TEXT ID translation and preserve each MongoDB `_id` in a dedicated stable source-ID mapping. Do not assume Mongo IDs equal D1 primary keys.', '- Review password hashes, reset tokens, device tokens, audit data and role/status mappings separately. Never export plaintext credentials or print hashes.', '- For file-like fields, actual bytes must reside in private Google Drive only; D1 should hold Drive file ID, MIME type, byte size, SHA-256 and access metadata. Do not use R2, Firebase Storage or Termux/local filesystem as production storage.', '- Before any import: require source counts, backup/restore proof, field-level transformation decisions, duplicate/orphan checks, file checksum reconciliation, a dry-run report and explicit user approval.', '', '## Safety', '**No data import, D1 write, Google Drive operation, deployment, package.json change or Git operation was performed by this audit.**', '');
fs.mkdirSync(outDir, { recursive: true });
const reportPath = path.join(outDir, `patch-22-field-mapping-${stamp}.md`);
const jsonPath = path.join(outDir, `patch-22-field-mapping-${stamp}.json`);
fs.writeFileSync(reportPath, lines.join('\n'), { flag: 'wx' });
const json = { generatedAt: now, mode: 'READ_ONLY_STATIC_SOURCE_INSPECTION', summary: { modelFiles: models.length, parsedSchemas: models.filter(m=>m.fields.length).length, aliasModels: aliasModels.length, uniqueModelTargets: modelTargets.length, modelTargetsFoundInMigrationHistory: declaredModelTargets.length, historicalDistinctSqlTables: sql.tables.size, unmappedOrUnparsed: unmapped.length, sameNameMissingColumns: missingTotal }, models, tables: [...sql.tables.entries()].map(([name,cols])=>({name,columns:[...cols].sort()})), foreignKeys: [...sql.foreignKeys.entries()].flatMap(([table,fks])=>fks.map(fk=>({table,...fk}))), sensitiveFields: sensitive, fileLikeFields: fileFields };
fs.writeFileSync(jsonPath, JSON.stringify(json, null, 2), { flag: 'wx' });
console.log('Patch 22 field-level mapping audit completed (READ-ONLY).');
console.log(`Models inspected: ${models.length}; parsed schemas: ${json.summary.parsedSchemas}; aliases: ${aliasModels.length}`);
console.log(`Model targets found in migration history: ${declaredModelTargets.length}/${modelTargets.length}; historical SQL table names: ${sql.tables.size}; same-name review flags: ${missingTotal}; unmapped/unparsed: ${unmapped.length}`);
console.log(`Markdown report: ${path.relative(root, reportPath)}`);
console.log(`JSON report: ${path.relative(root, jsonPath)}`);
console.log('No database, Google Drive, package.json, deployment, or Git changes were performed.');
