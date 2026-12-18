const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const sourceScript = path.resolve(__dirname, '../scripts/build-pages.js');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kist-build-safety-'));

function setup() {
  const root = path.join(tempRoot, `case-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(root, 'config'), { recursive: true });
  fs.copyFileSync(sourceScript, path.join(root, 'scripts/build-pages.js'));
  fs.writeFileSync(path.join(root, 'index.html'), '<h1>Fresh site</h1>');
  fs.writeFileSync(path.join(root, 'config/api-config.js'), 'window.example = true;\n/* KIST_GLOBAL_WORKER_FETCH_ROUTER */\nwindow.routerReady = true;\n');
  fs.mkdirSync(path.join(root, 'pages-dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'pages-dist/keep-me.txt'), 'existing output');
  return root;
}

function run(root, apiUrl) {
  const env = { ...process.env };
  if (apiUrl === undefined) delete env.KIST_API_BASE_URL;
  else env.KIST_API_BASE_URL = apiUrl;
  return spawnSync(process.execPath, [path.join(root, 'scripts/build-pages.js')], {
    cwd: root,
    env,
    encoding: 'utf8',
  });
}

try {
  // Invalid configuration must fail before the existing output is moved or altered.
  const missingUrlRoot = setup();
  const missingUrl = run(missingUrlRoot);
  assert.notEqual(missingUrl.status, 0, 'build without API URL should fail');
  assert.equal(fs.readFileSync(path.join(missingUrlRoot, 'pages-dist/keep-me.txt'), 'utf8'), 'existing output');
  assert.deepEqual(fs.readdirSync(missingUrlRoot).filter(name => name.startsWith('.pages-dist-staging-')), []);

  // Missing router marker must also leave the existing output untouched.
  const missingRouterRoot = setup();
  fs.writeFileSync(path.join(missingRouterRoot, 'config/api-config.js'), 'window.example = true;');
  const missingRouter = run(missingRouterRoot, 'https://worker.example.workers.dev');
  assert.notEqual(missingRouter.status, 0, 'build without router marker should fail');
  assert.equal(fs.readFileSync(path.join(missingRouterRoot, 'pages-dist/keep-me.txt'), 'utf8'), 'existing output');

  // Successful build installs the new output and retains the previous output as a backup.
  const successRoot = setup();
  const success = run(successRoot, 'https://worker.example.workers.dev/');
  assert.equal(success.status, 0, success.stderr || success.stdout);
  const output = path.join(successRoot, 'pages-dist');
  assert.equal(fs.readFileSync(path.join(output, 'index.html'), 'utf8'), '<h1>Fresh site</h1>');
  const generatedConfig = fs.readFileSync(path.join(output, 'config/api-config.js'), 'utf8');
  assert.match(generatedConfig, /window\.KIST_API_BASE_URL = "https:\/\/worker\.example\.workers\.dev"/);
  assert.match(generatedConfig, /KIST_GLOBAL_WORKER_FETCH_ROUTER/);
  const backups = fs.readdirSync(successRoot).filter(name => name.startsWith('.pages-dist-backup-'));
  assert.equal(backups.length, 1, 'previous output should be retained as a rollback backup');
  assert.equal(fs.readFileSync(path.join(successRoot, backups[0], 'keep-me.txt'), 'utf8'), 'existing output');

  console.log('PASS: build-pages safety checks preserve existing output on validation failures and retain a rollback backup.');
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
