const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'pages-dist');
const allowedDirectories = ['assets', 'styles', 'scripts', 'js', 'owner', 'student', 'teacher', 'config'];

function copyDirectory(source, destination) {
  if (!fs.existsSync(source)) return;
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'pages-dist' || entry.name.startsWith('.')) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) copyDirectory(from, to);
    else if (
      entry.name !== 'build-pages.js' &&
      !(path.basename(source) === 'scripts' && [
        'migration-preflight-audit.js',
        'model-mapping-audit.js',
        'patch-22-field-mapping-audit.js'
      ].includes(entry.name)) &&
      /\.(html|css|js|mjs|json|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|otf|pdf)$/i.test(entry.name)
    ) {
      fs.copyFileSync(from, to);
    }
  }
}

// Validate every required build input before creating or replacing any output.
const apiBaseUrl = String(process.env.KIST_API_BASE_URL || '').trim().replace(/\/+$/, '');
let parsedApiUrl;
try {
  parsedApiUrl = new URL(apiBaseUrl);
} catch {
  throw new Error('KIST_API_BASE_URL must be set to a valid deployed HTTPS Cloudflare Worker URL before building Pages.');
}
if (parsedApiUrl.protocol !== 'https:' || !parsedApiUrl.hostname || parsedApiUrl.username || parsedApiUrl.password || parsedApiUrl.search || parsedApiUrl.hash) {
  throw new Error('KIST_API_BASE_URL must be a valid HTTPS Cloudflare Worker base URL without credentials, query parameters, or a fragment.');
}

const apiConfigSource = path.join(root, 'config', 'api-config.js');
if (!fs.existsSync(apiConfigSource)) {
  throw new Error('config/api-config.js is missing; existing Pages output was left untouched.');
}
const apiConfigTemplate = fs.readFileSync(apiConfigSource, 'utf8');
const routerMarker = '/* KIST_GLOBAL_WORKER_FETCH_ROUTER */';
const routerIndex = apiConfigTemplate.indexOf(routerMarker);
if (routerIndex === -1) {
  throw new Error('config/api-config.js is missing the global Worker fetch router; existing Pages output was left untouched.');
}
const apiRouter = apiConfigTemplate.slice(routerIndex);
const generatedApiConfig =
  `window.KIST_API_BASE_URL = ${JSON.stringify(apiBaseUrl)};\n` +
  `window.KIST_ALLOW_OFFLINE_DEMO = false;\n\n` +
  apiRouter;

// Build in a unique staging directory. A failed copy or config write cannot damage
// the current pages-dist directory.
const staging = fs.mkdtempSync(path.join(root, '.pages-dist-staging-'));
let previousOutputBackup = null;
try {
  fs.mkdirSync(staging, { recursive: true });

  // Copy only top-level HTML pages; never publish server code, backups, environment files, or documentation.
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.html')) {
      fs.copyFileSync(path.join(root, entry.name), path.join(staging, entry.name));
    }
  }
  for (const directory of allowedDirectories) {
    copyDirectory(path.join(root, directory), path.join(staging, directory));
  }

  // Inject the lightweight butterfly effect into every published HTML page.
  function injectButterflyAssets(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        injectButterflyAssets(target);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        let html = fs.readFileSync(target, 'utf8');
        if (!html.includes('butterfly-click.css')) {
          html = html.replace('</head>', '  <link rel="stylesheet" href="/styles/butterfly-click.css">\n</head>');
        }
        if (!html.includes('butterfly-click.js')) {
          html = html.replace('</body>', '  <script src="/scripts/butterfly-click.js" defer></script>\n</body>');
        }
        fs.writeFileSync(target, html, 'utf8');
      }
    }
  }
  injectButterflyAssets(staging);

  const stagedApiConfigPath = path.join(staging, 'config', 'api-config.js');
  fs.mkdirSync(path.dirname(stagedApiConfigPath), { recursive: true });
  fs.writeFileSync(stagedApiConfigPath, generatedApiConfig, 'utf8');

  // Preserve the previous generated site as a rollback copy instead of deleting it.
  if (fs.existsSync(output)) {
    previousOutputBackup = path.join(root, `.pages-dist-backup-${Date.now()}-${process.pid}`);
    fs.renameSync(output, previousOutputBackup);
  }

  try {
    fs.renameSync(staging, output);
  } catch (error) {
    if (previousOutputBackup && fs.existsSync(previousOutputBackup) && !fs.existsSync(output)) {
      fs.renameSync(previousOutputBackup, output);
      previousOutputBackup = null;
    }
    throw error;
  }
} catch (error) {
  // Only remove this invocation's private staging directory; never touch existing backups.
  if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
  throw error;
}

console.log(`Cloudflare Pages static output prepared at ${path.relative(root, output)}.`);
console.log(`Worker API configured: ${apiBaseUrl}`);
if (previousOutputBackup) {
  console.log(`Previous Pages output preserved at ${path.relative(root, previousOutputBackup)}.`);
}
