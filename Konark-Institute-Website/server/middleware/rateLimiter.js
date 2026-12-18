/**
 * Konark Institute of Science and Technology (KIST)
 * In-Memory Sliding Window Rate Limiter - Phase 17
 * Protects sensitive endpoints against brute-force attacks and abuse
 */

function createRateLimiter(options = {}) {
  const windowMs = options.windowMs || 60 * 1000; // default 1 minute
  const max = options.max || 100;
  const message = options.message || 'Too many requests. Please try again later.';
  const statusCode = options.statusCode || 429;
  const keyGenerator = options.keyGenerator || ((req) => {
    return req.ip || req.connection?.remoteAddress || req.headers['x-forwarded-for'] || '127.0.0.1';
  });

  // In-memory hit storage: Map of IP -> array of timestamps
  const hits = new Map();

  // Periodic cleanup every 2 minutes
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of hits.entries()) {
      const active = timestamps.filter((t) => now - t < windowMs);
      if (active.length === 0) {
        hits.delete(key);
      } else {
        hits.set(key, active);
      }
    }
  }, Math.max(windowMs, 60000));

  // Ensure cleanup interval does not block process exit
  if (cleanupInterval.unref) {
    cleanupInterval.unref();
  }

  return function rateLimiter(req, res, next) {
    // Only the trusted test process environment may bypass rate limiting.
    // Never trust client-controlled request headers for security decisions.
    if (process.env.NODE_ENV === 'test' && !req.headers['x-test-rate-limit']) {
      return next();
    }

    const key = keyGenerator(req);
    const now = Date.now();
    const timestamps = (hits.get(key) || []).filter((t) => now - t < windowMs);

    const remaining = Math.max(0, max - timestamps.length - 1);
    const resetTime = Math.ceil((now + windowMs) / 1000);

    res.setHeader('RateLimit-Limit', max);
    res.setHeader('RateLimit-Remaining', remaining);
    res.setHeader('RateLimit-Reset', resetTime);

    if (timestamps.length >= max) {
      return res.status(statusCode).json({
        success: false,
        message,
        retryAfterSeconds: Math.ceil(windowMs / 1000),
      });
    }

    timestamps.push(now);
    hits.set(key, timestamps);
    next();
  };
}

// Specialized limiters
const authRateLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 30, // 30 attempts per 5 minutes
  message: 'Too many authentication attempts. Please try again after a few minutes.',
});

const exportRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: 20, // 20 export requests per minute
  message: 'Data export rate limit exceeded. Please wait before initiating another export.',
});

const generalRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: 600, // 600 general requests per minute
  message: 'Too many requests from this client. Please slow down.',
});

const chatRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: 60, // 60 messages per minute (anti-spam, 1 per second average)
  message: 'Chat rate limit exceeded. Please wait a moment before sending another message.',
});

const admissionRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 20, // 20 admission submissions per 10 minutes
  message: 'Too many admission submissions from this IP address. Please wait a few minutes.',
});

module.exports = {
  createRateLimiter,
  authRateLimiter,
  exportRateLimiter,
  generalRateLimiter,
  chatRateLimiter,
  admissionRateLimiter,
};
