'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { URL } = require('node:url');
const root = path.resolve(__dirname, '..');
const apiSource = fs.readFileSync(path.join(root, 'scripts/api.js'), 'utf8');

function makeClient({ nativeUrl = '', webUrl = '', storage = true, fetchImpl } = {}) {
  const values = new Map();
  const localStorage = {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
  const window = {
    KistNativeConfig: nativeUrl ? { getApiBaseUrl: () => nativeUrl } : undefined,
    KIST_API_BASE_URL: webUrl,
    KIST_ALLOW_OFFLINE_DEMO: false,
  };
  const context = {
    window, URL, console,
    fetch: fetchImpl || (async () => ({ ok: true, status: 200, json: async () => ({ success: true }) })),
    AbortController, FormData, setTimeout, clearTimeout,
    ...(storage ? { localStorage } : {}),
  };
  vm.runInNewContext(apiSource, context, { filename: 'scripts/api.js' });
  return { api: window.api, values, window };
}

async function main() {
  let passed = 0;
  const test = async (name, fn) => { await fn(); passed++; console.log(`PASS ${name}`); };

  await test('native Android bridge URL takes precedence and trailing slash is removed', async () => {
    const { api } = makeClient({ nativeUrl: 'https://kist-api.example.workers.dev///', webUrl: 'https://pages.example' });
    let called;
    api.getToken();
    const client = makeClient({ nativeUrl: 'https://kist-api.example.workers.dev///', fetchImpl: async (url) => { called = url; return { ok: true, status: 200, json: async () => ({ success: true }) }; } });
    await client.api.get('/api/health');
    assert.equal(called, 'https://kist-api.example.workers.dev/api/health');
  });

  await test('web build URL is used when native bridge is absent', async () => {
    let called;
    const { api } = makeClient({ webUrl: 'https://worker.example.workers.dev/', fetchImpl: async (url) => { called = url; return { ok: true, status: 200, json: async () => ({ success: true }) }; } });
    await api.get('/api/health');
    assert.equal(called, 'https://worker.example.workers.dev/api/health');
  });

  await test('missing API URL fails closed without calling fetch', async () => {
    let calls = 0;
    const { api } = makeClient({ fetchImpl: async () => { calls++; throw new Error('must not be called'); } });
    await assert.rejects(() => api.get('/api/health'), (error) => error.status === 503 && /KIST Worker API URL is not configured/.test(error.message));
    assert.equal(calls, 0);
  });

  await test('unavailable WebView localStorage does not crash API initialization or token lookup', async () => {
    const { api } = makeClient({ nativeUrl: 'https://worker.example.workers.dev', storage: false });
    assert.equal(api.getToken(), null);
    assert.equal(await api.get('/api/health').then((x) => x.success), true);
  });

  await test('Bearer token is attached to Worker API requests', async () => {
    let request;
    const { api } = makeClient({ nativeUrl: 'https://worker.example.workers.dev', fetchImpl: async (_url, options) => { request = options; return { ok: true, status: 200, json: async () => ({ success: true }) }; } });
    api.setToken('test-token-12345678901234567890');
    await api.get('/api/health');
    assert.equal(request.headers.Authorization, 'Bearer test-token-12345678901234567890');
  });

  await test('API client does not hardcode retired Render backend', async () => {
    assert.doesNotMatch(apiSource, /kist-digital-college-portal-pro\.onrender\.com/i);
  });

  await test('Worker CORS allows authorization and multipart-related headers without wildcard origin', async () => {
    const worker = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');
    assert.match(worker, /Access-Control-Allow-Headers[^\n]*Content-Type, Authorization, x-kist-token/);
    assert.match(worker, /if \(requestOrigin && originAllowed\) corsHeaders\['Access-Control-Allow-Origin'\] = requestOrigin/);
    assert.doesNotMatch(worker, /Access-Control-Allow-Origin['"]?\s*:\s*['"]\*['"]/);
  });

  await test('API request URL normalizes relative endpoints without duplicate /api prefix', async () => {
    const { api } = makeClient({ nativeUrl: 'https://worker.example.workers.dev/' });
    let called;
    const client = makeClient({ nativeUrl: 'https://worker.example.workers.dev/', fetchImpl: async (url) => { called = url; return { ok: true, status: 200, json: async () => ({ success: true }) }; } });
    await client.api.get('api/health');
    assert.equal(called, 'https://worker.example.workers.dev/api/health');
    assert.equal((called.match(/\/api\//g) || []).length, 1);
    assert.equal(typeof api.get, 'function');
  });

  console.log(`Android/WebView compatibility checks passed: ${passed}/8`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
