/* KIST Patch 10: lightweight, authenticated notification live refresh. */
(() => {
  'use strict';
  const token = localStorage.getItem('token') || localStorage.getItem('jwt');
  if (!token) return;

  const isOwnerMonitor = /\/owner\/notifications\.html(?:$|[?#])/.test(window.location.href);
  let lastSnapshot = null;
  let inFlight = false;
  let stopped = false;

  const emit = (snapshot) => {
    document.dispatchEvent(new CustomEvent('kist:notifications-updated', {
      detail: snapshot,
    }));
  };

  async function refresh() {
    if (stopped || inFlight || document.visibilityState === 'hidden' || !navigator.onLine) return;
    inFlight = true;
    try {
      const endpoint = isOwnerMonitor
        ? '/api/notifications/owner/stats'
        : '/api/notifications/unread-count';
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        cache: 'no-store',
      });
      if (response.status === 401 || response.status === 403) {
        stopped = true;
        return;
      }
      if (!response.ok) return;
      const payload = await response.json();
      if (!payload || payload.success !== true) return;

      const snapshot = isOwnerMonitor
        ? {
            total: Number(payload.stats?.totalNotifications || 0),
            unread: Number(payload.stats?.totalUnread || 0),
          }
        : { unread: Number(payload.unreadCount ?? payload.count ?? 0) };

      if (lastSnapshot === null) {
        lastSnapshot = snapshot;
        emit({ ...snapshot, initial: true });
        return;
      }
      if (snapshot.total !== lastSnapshot.total || snapshot.unread !== lastSnapshot.unread) {
        lastSnapshot = snapshot;
        emit({ ...snapshot, initial: false });
      }
    } catch (_) {
      // Live refresh is best-effort; the normal page workflow remains available.
    } finally {
      inFlight = false;
    }
  }

  refresh();
  const timer = window.setInterval(refresh, 30000);
  window.addEventListener('focus', refresh);
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pagehide', () => {
    stopped = true;
    window.clearInterval(timer);
  }, { once: true });
})();
