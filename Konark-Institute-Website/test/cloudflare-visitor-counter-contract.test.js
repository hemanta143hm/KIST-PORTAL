const fs = require("node:fs");
const assert = require("node:assert/strict");

const worker = fs.readFileSync("src/visitor-counter.js", "utf8");
const router = fs.readFileSync("src/index.js", "utf8");
const frontend = fs.readFileSync("scripts/visitor-counter.js", "utf8");
const home = fs.readFileSync("index.html", "utf8");
const migration = fs.readFileSync("migrations/0026_public_visitor_counter.sql", "utf8");

assert.match(router, /handleVisitorCounter/);
assert.match(worker, /\/api\/public\/visitor-counter/);
assert.match(worker, /crypto\.subtle\.digest\("SHA-256"/);
assert.match(worker, /-24 hours/);
assert.match(worker, /visitor_hash/);
assert.doesNotMatch(worker, /request\.headers\.get\(['"]CF-Connecting-IP['"]\)/);
assert.match(migration, /CREATE TABLE IF NOT EXISTS d1_public_visitors/);
assert.match(migration, /CREATE TRIGGER IF NOT EXISTS trg_d1_public_visitors_insert_count/);
assert.match(frontend, /kist_visitor_id_v1/);
assert.match(frontend, /fetch\(endpoint/);
assert.match(home, /id="visitor-counter"/);
assert.match(home, /scripts\/visitor-counter\.js/);

console.log("Visitor counter contract tests passed.");
