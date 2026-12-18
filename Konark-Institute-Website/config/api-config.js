// Generated/overridden by scripts/build-pages.js when KIST_API_BASE_URL is set.
// Leave blank to use same-origin Worker routing on the Pages domain.
window.KIST_API_BASE_URL =
  window.KIST_API_BASE_URL ||
  'https://kist-college-portal.malikhemanta297.workers.dev';
window.KIST_ALLOW_OFFLINE_DEMO = false; // Enable only in an isolated demo build.


/* KIST_GLOBAL_WORKER_FETCH_ROUTER */
(() => {
  if (window.__KIST_WORKER_FETCH_ROUTER_INSTALLED__) return;

  const workerBase = String(window.KIST_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const originalFetch = window.fetch.bind(window);

  function getRequestUrl(resource) {
    if (typeof resource === 'string') return resource;
    if (typeof URL !== 'undefined' && resource instanceof URL) return resource.href;
    if (typeof Request !== 'undefined' && resource instanceof Request) return resource.url;
    return null;
  }

  function shouldRouteToWorker(rawUrl) {
    if (!rawUrl || !workerBase) return false;
    let parsed;
    try {
      parsed = new URL(rawUrl, window.location.href);
    } catch (_) {
      return false;
    }

    if (!parsed.pathname.startsWith('/api/')) return false;
    if (parsed.origin !== window.location.origin) return false;
    return true;
  }

  window.fetch = function(resource, options) {
    const rawUrl = getRequestUrl(resource);
    if (!rawUrl || !shouldRouteToWorker(rawUrl)) {
      return originalFetch(resource, options);
    }

    const parsed = new URL(rawUrl, window.location.href);
    const targetUrl = workerBase + parsed.pathname + parsed.search + parsed.hash;

    if (typeof Request !== 'undefined' && resource instanceof Request) {
      try {
        const rewritten = new Request(targetUrl, resource);
        return originalFetch(rewritten, options);
      } catch (error) {
        return Promise.reject(error);
      }
    }

    return originalFetch(targetUrl, options);
  };

  window.__KIST_WORKER_FETCH_ROUTER_INSTALLED__ = true;
})();
