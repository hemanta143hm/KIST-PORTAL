/**
 * Konark Institute of Science and Technology (KIST)
 * Security Hardening Middleware - Phase 17
 * Implements HTTP security headers, CORS controls, and NoSQL query sanitization
 */

/**
 * Security Headers Middleware
 * Protects against MIME-sniffing, clickjacking, XSS, and unwanted browser capabilities
 */
function securityHeaders(req, res, next) {
  // Prevent MIME type sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Prevent clickjacking via iframes on foreign origins
  // (SAMEORIGIN allows local views and emulator while protecting against external framing)
  if (!res.getHeader('X-Frame-Options')) {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  }

  // Cross-Site Scripting protection filter
  res.setHeader('X-XSS-Protection', '1; mode=block');

  // Referrer Policy: Send full URL on same-origin, only origin on cross-origin HTTPS
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Permissions Policy: Disable unused device APIs
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');

  // Hide server fingerprint
  res.removeHeader('X-Powered-By');

  // Strict Transport Security (HSTS) for secure production environments
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }

  next();
}

/**
 * Allowed origin checker for CORS
 * Supports configured CORS_ORIGIN, local development, Android WebView, emulator, Render, and cloud endpoints
 */
function isAllowedOrigin(origin) {
  if (!origin) return true; // Mobile apps, curl, native WebView, same-origin

  // Check custom configured CORS_ORIGIN from environment variables (comma-separated or single)
  if (process.env.CORS_ORIGIN) {
    const configuredOrigins = process.env.CORS_ORIGIN.split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    if (configuredOrigins.includes(origin)) {
      return true;
    }
  }

  const allowedPatterns = [
    /^http:\/\/localhost(:\d+)?$/,
    /^http:\/\/127\.0\.0\.1(:\d+)?$/,
    /^http:\/\/10\.0\.2\.2(:\d+)?$/, // Android Emulator loopback
    /^https:\/\/.*\.onrender\.com$/, // Render cloud hosting
    /^https:\/\/.*\.run\.app$/, // Cloud Run preview & production
    /^https:\/\/.*\.google\.com$/, // Google AI Studio embedding
  ];

  return allowedPatterns.some((pattern) => pattern.test(origin));
}

/**
 * Safe CORS Configuration Middleware
 */
function secureCors(req, res, next) {
  const origin = req.headers.origin;

  if (isAllowedOrigin(origin)) {
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
  }

  res.setHeader(
    'Access-Control-Allow-Methods',
    'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD'
  );
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, Accept, Origin'
  );

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  next();
}

/**
 * Recursively sanitizes input objects to prevent MongoDB Operator Injection
 * Strips any property starting with '$' or containing '.'
 */
function sanitizeObject(target) {
  if (!target || typeof target !== 'object') return target;

  if (Array.isArray(target)) {
    for (let i = 0; i < target.length; i++) {
      target[i] = sanitizeObject(target[i]);
    }
    return target;
  }

  const keys = Object.keys(target);
  for (const key of keys) {
    if (key.startsWith('$') || key.includes('.')) {
      delete target[key];
    } else if (typeof target[key] === 'object' && target[key] !== null) {
      target[key] = sanitizeObject(target[key]);
    }
  }

  return target;
}

/**
 * NoSQL Injection Sanitization Middleware
 */
function mongoSanitize(req, res, next) {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeObject(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeObject(req.query);
  }
  if (req.params && typeof req.params === 'object') {
    req.params = sanitizeObject(req.params);
  }
  next();
}

module.exports = {
  securityHeaders,
  secureCors,
  mongoSanitize,
  isAllowedOrigin,
  sanitizeObject,
};
