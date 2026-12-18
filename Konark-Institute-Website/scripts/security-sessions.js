/* KIST Patch 09 — Session Center. All session data is rendered with textContent. */
(function () {
  'use strict';
  const byId = (id) => document.getElementById(id);
  const state = { sessions: [], busy: false };

  function notice(message, type) {
    const box = byId('session-notice');
    if (!box) return;
    box.textContent = String(message || '');
    box.className = 'kist-session-notice ' + (type || 'info');
    box.hidden = !message;
  }

  function safeDate(value) {
    if (!value) return 'Not available';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Not available' : date.toLocaleString();
  }

  function firstValue(object, keys) {
    for (const key of keys) {
      const value = object && object[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return '';
  }

  function addMeta(parent, label, value) {
    const line = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = label + ': ';
    const span = document.createElement('span');
    span.textContent = String(value || 'Not available');
    line.append(strong, span);
    parent.appendChild(line);
  }

  function render() {
    const list = byId('session-list');
    const count = byId('session-count');
    const revokeOthers = byId('revoke-other-sessions');
    if (!list) return;
    list.replaceChildren();
    if (count) count.textContent = String(state.sessions.length);
    if (revokeOthers) revokeOthers.disabled = state.busy || state.sessions.filter((item) => !item.current).length === 0;
    if (!state.sessions.length) {
      const empty = document.createElement('div');
      empty.className = 'kist-session-empty';
      empty.textContent = 'No active sessions were returned for this account.';
      list.appendChild(empty);
      return;
    }

    state.sessions.forEach((session) => {
      const id = String(firstValue(session, ['id', 'session_id', 'sessionId']));
      const card = document.createElement('article');
      card.className = 'kist-session-card' + (session.current === true ? ' is-current' : '');
      const head = document.createElement('div');
      head.className = 'kist-session-card-head';
      const device = document.createElement('div');
      device.className = 'kist-session-device';
      device.textContent = String(firstValue(session, ['device_name', 'deviceName', 'user_agent', 'userAgent']) || 'Signed-in device');
      head.appendChild(device);
      if (session.current === true) {
        const badge = document.createElement('span');
        badge.className = 'kist-session-current';
        badge.textContent = 'CURRENT SESSION';
        head.appendChild(badge);
      }
      const meta = document.createElement('div');
      meta.className = 'kist-session-meta';
      addMeta(meta, 'Signed in', safeDate(firstValue(session, ['created_at', 'createdAt', 'issued_at', 'issuedAt'])));
      addMeta(meta, 'Last activity', safeDate(firstValue(session, ['last_seen_at', 'lastSeenAt', 'last_used_at', 'lastUsedAt'])));
      addMeta(meta, 'Expires', safeDate(firstValue(session, ['expires_at', 'expiresAt'])));
      card.append(head, meta);
      if (session.current !== true && id) {
        const actions = document.createElement('div');
        actions.className = 'kist-session-actions';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm btn-danger';
        button.textContent = 'Sign out this device';
        button.disabled = state.busy;
        button.addEventListener('click', () => revokeOne(id));
        actions.appendChild(button);
        card.appendChild(actions);
      }
      list.appendChild(card);
    });
  }

  async function loadSessions() {
    if (state.busy) return;
    state.busy = true;
    const list = byId('session-list');
    if (list) {
      list.replaceChildren();
      const loading = document.createElement('div');
      loading.className = 'kist-session-loading';
      loading.textContent = 'Loading active sessions…';
      list.appendChild(loading);
    }
    renderToolbar();
    try {
      const result = await window.api.get('/api/auth/sessions');
      const payload = result && result.data && !Array.isArray(result.data) ? result.data : result;
      const rows = payload && (payload.sessions || payload.items || payload.results);
      if (!Array.isArray(rows)) throw new Error('The session service returned an unexpected response. Please refresh or contact the portal administrator.');
      state.sessions = rows.filter((row) => row && typeof row === 'object' && !Array.isArray(row));
      notice('', 'info');
    } catch (error) {
      state.sessions = [];
      notice(error && error.message ? error.message : 'Unable to load sessions. Please try again.', 'error');
    } finally {
      state.busy = false;
      render();
      renderToolbar();
    }
  }

  function renderToolbar() {
    const refresh = byId('refresh-sessions');
    const revoke = byId('revoke-other-sessions');
    if (refresh) refresh.disabled = state.busy;
    if (revoke) revoke.disabled = state.busy || state.sessions.filter((item) => !item.current).length === 0;
    const list = byId('session-list');
    if (list) list.setAttribute('aria-busy', state.busy ? 'true' : 'false');
  }

  async function revokeOne(sessionId) {
    if (state.busy || !sessionId) return;
    if (!window.confirm('Sign out this device? It will need to sign in again.')) return;
    state.busy = true;
    renderToolbar();
    try {
      await window.api.post('/api/auth/sessions/' + encodeURIComponent(sessionId) + '/revoke', {});
      notice('The selected session has been revoked.', 'success');
      await loadAfterAction();
    } catch (error) {
      notice(error && error.message ? error.message : 'Could not revoke this session.', 'error');
    } finally {
      state.busy = false;
      render();
      renderToolbar();
    }
  }

  async function revokeOthers() {
    if (state.busy) return;
    const otherCount = state.sessions.filter((item) => !item.current).length;
    if (!otherCount) return;
    if (!window.confirm('Sign out all other devices? Your current session will remain active.')) return;
    state.busy = true;
    renderToolbar();
    try {
      await window.api.post('/api/auth/sessions/revoke-others', {});
      notice('All other active sessions have been revoked. This device remains signed in.', 'success');
      await loadAfterAction();
    } catch (error) {
      notice(error && error.message ? error.message : 'Could not revoke other sessions.', 'error');
    } finally {
      state.busy = false;
      render();
      renderToolbar();
    }
  }

  async function loadAfterAction() {
    // Refresh without allowing duplicate clicks during the action.
    const result = await window.api.get('/api/auth/sessions');
    const payload = result && result.data && !Array.isArray(result.data) ? result.data : result;
    const rows = payload && (payload.sessions || payload.items || payload.results);
    if (!Array.isArray(rows)) throw new Error('Session action completed, but the refreshed session list was invalid.');
    state.sessions = rows.filter((row) => row && typeof row === 'object' && !Array.isArray(row));
  }

  document.addEventListener('DOMContentLoaded', function () {
    const role = document.body.getAttribute('data-kist-role');
    if (!role || !window.auth || !window.auth.protectPage(role)) return;
    const refresh = byId('refresh-sessions');
    const revoke = byId('revoke-other-sessions');
    if (refresh) refresh.addEventListener('click', loadSessions);
    if (revoke) revoke.addEventListener('click', revokeOthers);
    loadSessions();
  });
})();
