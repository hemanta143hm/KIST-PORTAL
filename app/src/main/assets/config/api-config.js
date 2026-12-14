(function () {
  'use strict';
  let workerBase = '';
  try {
    workerBase = window.KistNativeConfig &&
      window.KistNativeConfig.getApiBaseUrl
      ? window.KistNativeConfig.getApiBaseUrl()
      : '';
  } catch (e) {}
  workerBase = (workerBase || window.KIST_API_BASE_URL ||
    'https://kist-college-portal.malikhemanta297.workers.dev')
    .replace(/\/+$/, '');
  window.KIST_ALLOW_OFFLINE_DEMO = false;
  window.KIST_API_BASE_URL = workerBase;
  if (window.__KIST_WORKER_FETCH_ROUTER_INSTALLED__) return;
  const originalFetch = window.fetch.bind(window);
  window.fetch = function (resource, options) {
    if (typeof resource === 'string' && resource.startsWith('/api/')) {
      resource = workerBase + resource;
    }
    return originalFetch(resource, options);
  };
  window.__KIST_WORKER_FETCH_ROUTER_INSTALLED__ = true;
})();
