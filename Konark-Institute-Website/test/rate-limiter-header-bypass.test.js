const test = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter } = require('../server/middleware/rateLimiter');

test('client x-test-suite header cannot bypass rate limiting outside test environment', () => {
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1, keyGenerator: () => 'header-bypass-regression' });
    const request = { headers: { 'x-test-suite': 'attacker-controlled' } };
    const makeResponse = () => ({
      headers: {}, statusCode: 200, body: null,
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    });

    const first = makeResponse();
    let firstNext = false;
    limiter(request, first, () => { firstNext = true; });
    assert.equal(firstNext, true, 'first request should be allowed');

    const second = makeResponse();
    let secondNext = false;
    limiter(request, second, () => { secondNext = true; });
    assert.equal(secondNext, false, 'second request must not bypass the limiter');
    assert.equal(second.statusCode, 429);
    assert.equal(second.body.success, false);
  } finally {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
});

test('test-environment bypass remains available without client headers', () => {
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1, keyGenerator: () => 'trusted-test-bypass' });
    const req = { headers: {} };
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
    let nextCalled = false;
    limiter(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, undefined);
  } finally {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
});

test('CORS no longer advertises x-test-suite as an allowed request header', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync(require.resolve('../server/middleware/security'), 'utf8');
  assert.doesNotMatch(source, /Access-Control-Allow-Headers[\s\S]{0,250}x-test-suite/i);
});
