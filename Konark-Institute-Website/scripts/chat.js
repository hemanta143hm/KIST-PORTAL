/**
 * KIST Phase 20 - Campus Live Chat Client Controller
 * Real-Time Socket.IO connection with HTTP fallback, Typing Indicators,
 * Room Switching, and Owner Message Moderation
 */

(function () {
  'use strict';

  let socket = null;
  let currentRoom = 'campus-general';
  let currentUser = null;
  let onlineUsers = [];
  let typingTimeout = null;
  let isTyping = false;
  const unreadCounts = { 'campus-general': 0, 'tech-innovations': 0, 'exam-prep': 0, 'sports-events': 0 };

  const ROOMS = [
    { id: 'campus-general', name: 'Campus General Hub', icon: '🏛️', desc: 'All-campus announcements, general academic questions & community' },
    { id: 'tech-innovations', name: 'Technology & Projects', icon: '💻', desc: 'AI, coding, robotics, hackathons, and hardware innovation projects' },
    { id: 'exam-prep', name: 'Exam & Study Circle', icon: '📚', desc: 'BPUT mid-term, end-term discussion, syllabus tips & notes exchange' },
    { id: 'sports-events', name: 'Campus Life & Sports', icon: '🏆', desc: 'KIST cultural fests, annual athletics, seminars, and club activities' },
  ];

  document.addEventListener('DOMContentLoaded', () => {
    initChatUser();
    renderRoomsList();
    initSocketConnection();
    bindChatEvents();
    loadMessages(currentRoom);
    heartbeatPresence();
    pollOnlineUsers();
    window.setInterval(() => {
      if (!document.hidden) {
        heartbeatPresence();
        pollOnlineUsers();
      }
    }, 15000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        heartbeatPresence();
        pollOnlineUsers();
      }
    });

    // Cloudflare Worker chat uses REST polling.
    window.setInterval(() => {
      if (!document.hidden) loadMessages(currentRoom, { silent: true });
    }, 5000);
  });

  /**
   * Determine logged-in user profile from localStorage
   */
  function initChatUser() {
    try {
      const stored =
        localStorage.getItem('kist_portal_user') ||
        localStorage.getItem('kist_user');
      if (stored) {
        currentUser = JSON.parse(stored);
        currentUser.userId = currentUser.userId || currentUser.userKey || currentUser.id;
        currentUser.role = String(currentUser.role || 'STUDENT').toUpperCase();
      }
    } catch (e) {
      console.warn('Could not parse stored user:', e);
    }

    if (!currentUser) {
      currentUser = {
        userId: 'KIST-GUEST',
        name: 'KIST Scholar',
        role: 'STUDENT',
        department: 'CSE',
      };
    }

    const userNameEl = document.getElementById('chat-current-username');
    const userRoleEl = document.getElementById('chat-current-userrole');
    if (userNameEl) userNameEl.textContent = currentUser.name || currentUser.fullName || currentUser.userId;
    if (userRoleEl) userRoleEl.textContent = currentUser.role || 'STUDENT';
  }

  /**
   * Render available campus channels
   */
  function renderRoomsList() {
    const container = document.getElementById('chat-rooms-list');
    if (!container) return;

    container.innerHTML = ROOMS.map((r) => `
      <div class="chat-room-item ${r.id === currentRoom ? 'active' : ''} kist-btn-interactive" data-room-id="${r.id}">
        <div style="font-size: 1.25rem;">${r.icon}</div>
        <div style="flex: 1; overflow: hidden;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span style="font-weight: 600; font-size: 0.875rem; white-space: nowrap; text-overflow: ellipsis; overflow: hidden;">${r.name}</span>
            ${unreadCounts[r.id] > 0 ? `<span class="badge badge-danger unread-badge kist-badge-pop" style="font-size: 0.65rem; padding: 0.1rem 0.4rem; border-radius: 9999px;">${unreadCounts[r.id]}</span>` : ''}
          </div>
          <div style="font-size: 0.75rem; color: var(--text-muted); white-space: nowrap; text-overflow: ellipsis; overflow: hidden;">${r.desc}</div>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.chat-room-item').forEach((item) => {
      item.addEventListener('click', () => {
        const roomId = item.getAttribute('data-room-id');
        if (roomId && roomId !== currentRoom) {
          switchRoom(roomId);
        }
      });
    });
  }

  /**
   * Switch active chat room
   */
  function switchRoom(newRoomId) {
    if (socket && socket.connected) {
      socket.emit('chat:join', { room: newRoomId });
    }
    currentRoom = newRoomId;
    unreadCounts[newRoomId] = 0;
    renderRoomsList();

    const currentRoomMeta = ROOMS.find((r) => r.id === currentRoom) || ROOMS[0];
    const headerTitleEl = document.getElementById('chat-active-room-title');
    const headerDescEl = document.getElementById('chat-active-room-desc');
    if (headerTitleEl) headerTitleEl.innerHTML = `${currentRoomMeta.icon} ${currentRoomMeta.name}`;
    if (headerDescEl) headerDescEl.textContent = currentRoomMeta.desc;

    loadMessages(currentRoom);
  }

  /**
   * Initialize Socket.IO connection with real-time events
   */
  function initSocketConnection() {
    const token = localStorage.getItem('kist_token') || 'demo_token';

    if (typeof io === 'function') {
      try {
        socket = io({
          auth: { token },
          query: { token },
          transports: ['websocket', 'polling'],
          reconnectionAttempts: 5,
        });

        socket.on('connect', () => {
          updateConnectionStatus(true);
          socket.emit('chat:join', { room: currentRoom });
        });

        socket.on('disconnect', () => {
          updateConnectionStatus(false);
        });

        socket.on('chat:message:new', (msg) => {
          if (msg.roomId === currentRoom) {
            appendMessageToUI(msg, true);
          } else {
            unreadCounts[msg.roomId] = (unreadCounts[msg.roomId] || 0) + 1;
            renderRoomsList();
          }
        });

        socket.on('chat:message:deleted', (data) => {
          markMessageAsDeletedInUI(data.messageId, data.status);
        });

        socket.on('chat:typing:update', (data) => {
          handleTypingIndicator(data);
        });

        socket.on('chat:presence', (data) => {
          if (data && data.users) {
            updatePresenceUI(data.users);
          }
        });
      } catch (err) {
        console.warn('Socket.IO connection failed, falling back to HTTP:', err);
        updateConnectionStatus(false, 'HTTP Fallback Mode');
      }
    } else {
      updateConnectionStatus(false, 'Live HTTP Mode');
    }
  }

  function updateConnectionStatus(isConnected, customLabel) {
    const statusDot = document.getElementById('chat-connection-dot');
    const statusText = document.getElementById('chat-connection-text');
    if (!statusDot || !statusText) return;

    if (isConnected) {
      statusDot.style.backgroundColor = '#10b981';
      statusText.textContent = 'Live Socket Connected';
      statusText.style.color = '#10b981';
    } else {
      statusDot.style.backgroundColor = '#f59e0b';
      statusText.textContent = customLabel || 'Connecting / Polling';
      statusText.style.color = '#f59e0b';
    }
  }

  /**
   * Bind DOM form events
   */
  function bindChatEvents() {
    const form = document.getElementById('chat-form');
    const input = document.getElementById('chat-input');
    const refreshBtn = document.getElementById('btn-refresh-chat');

    if (form && input) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;

        input.value = '';
        stopTyping();
        const sent = await sendMessage(text);
        if (!sent) {
          input.value = text;
          input.focus();
        }
      });

      // Typing debouncing
      input.addEventListener('input', () => {
        if (!isTyping) {
          isTyping = true;
          if (socket && socket.connected) {
            socket.emit('chat:typing:start', { room: currentRoom });
          }
        }
        clearTimeout(typingTimeout);
        typingTimeout = setTimeout(() => {
          stopTyping();
        }, 1500);
      });
    }

    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        loadMessages(currentRoom);
      });
    }
  }

  function stopTyping() {
    if (isTyping) {
      isTyping = false;
      if (socket && socket.connected) {
        socket.emit('chat:typing:stop', { room: currentRoom });
      }
    }
  }

  /**
   * Fetch messages from REST API
   */
  async function loadMessages(roomId, options = {}) {
    const container = document.getElementById('chat-messages-container');
    if (!container) return;

    const silent = options.silent === true;
    if (!silent) {
      container.innerHTML = `
        <div style="text-align:center;padding:2.5rem 1rem;color:var(--text-muted);">
          <div class="kist-skeleton" style="width:160px;height:16px;margin:0 auto 0.75rem;"></div>
          <div style="font-size:0.8125rem;">Loading ${escapeHtml(roomId)} conversation...</div>
        </div>`;
    }

    try {
      const token = localStorage.getItem('kist_portal_token') ||
        localStorage.getItem('kist_token') || '';

      const res = await fetch(
        `/api/chat/messages?roomId=${encodeURIComponent(roomId)}&limit=50`,
        {
          headers: {
            'Authorization': token ? `Bearer ${token}` : '',
            'Content-Type': 'application/json'
          }
        }
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !Array.isArray(data.messages)) {
        throw new Error(data.message || `Unable to load messages (HTTP ${res.status})`);
      }

      if (roomId !== currentRoom) return;
      if (!silent) container.innerHTML = '';

      if (data.messages.length === 0) {
        if (!silent) {
          container.innerHTML = `
            <div class="chat-empty-state kist-fade-in"
                 style="text-align:center;padding:3rem 1.5rem;color:var(--text-muted);">
              <div style="font-size:2.25rem;margin-bottom:0.5rem;">💬</div>
              <div style="font-weight:600;font-size:0.95rem;color:var(--text-main);">
                No messages yet in this channel
              </div>
              <p style="font-size:0.8125rem;margin:0.25rem 0 0;">
                Be the first KISTian to start a discussion!
              </p>
            </div>`;
        }
        return;
      }

      if (silent && container.querySelector('.chat-empty-state')) {
        container.innerHTML = '';
      }

      data.messages.forEach(msg => appendMessageToUI(msg, false));
      if (!silent) scrollToBottom();

    } catch (err) {
      console.warn('Could not load chat messages:', err);
      if (!silent) {
        container.innerHTML = `
          <div class="kist-fade-in"
               style="text-align:center;padding:2.5rem 1rem;color:var(--status-danger);">
            ⚠️ Could not load messages. ${escapeHtml(err.message || 'Check your connection.')}
          </div>`;
      }
    }
  }

  /**
   * Send message via Socket or REST
   */
  // Cloudflare Worker is the active REST chat backend.
  async function sendMessage(text) {
    return sendViaHttpFallback(text);
  }

  async function sendViaHttpFallback(text) {
    try {
      const token = localStorage.getItem('kist_portal_token') ||
        localStorage.getItem('kist_token') || '';

      if (!token) {
        throw new Error('Login session not found. Please sign in again.');
      }

      const res = await fetch('/api/chat/messages', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ message: text, roomId: currentRoom })
      });

      const data = await res.json().catch(() => ({}));
      const savedMessage = data.data ||
        (data.message && typeof data.message === 'object' ? data.message : null);

      if (!res.ok || !data.success || !savedMessage) {
        throw new Error(
          typeof data.message === 'string'
            ? data.message
            : `Message could not be sent (HTTP ${res.status}).`
        );
      }

      appendMessageToUI(savedMessage, true);
      return true;

    } catch (err) {
      console.error('Failed to post message:', err);
      const message = err.message || 'Network error. Please try again.';
      if (window.showToast) window.showToast(message);
      else alert(message);
      return false;
    }
  }

  /**
   * Append individual message to UI bubble
   */
  function appendMessageToUI(rawMsg, isNew) {
    const container = document.getElementById('chat-messages-container');
    if (!container || !rawMsg) return;

    // Normalize both D1 snake_case rows and API camelCase messages.
    const msg = {
      ...rawMsg,
      messageId: rawMsg.messageId || rawMsg.message_id || rawMsg.id,
      senderUserId: rawMsg.senderUserId || rawMsg.sender_user_id,
      senderName: rawMsg.senderName || rawMsg.sender_name,
      senderRole: rawMsg.senderRole || rawMsg.sender_role || 'STUDENT',
      senderDepartment: rawMsg.senderDepartment || rawMsg.sender_department || '',
      senderAvatar: rawMsg.senderAvatar || rawMsg.sender_avatar || '',
      roomId: rawMsg.roomId || rawMsg.room_id,
      createdAt: rawMsg.createdAt || rawMsg.created_at,
      status: rawMsg.status || 'ACTIVE',
    };

    // Update an existing message when another user deletes/moderates it.
    const existingMessage = document.getElementById(`msg-${msg.messageId}`);
    if (existingMessage) {
      if (msg.status !== 'ACTIVE') {
        markMessageAsDeletedInUI(msg.messageId, msg.status);
      }
      return;
    }

    const isMine = currentUser && (msg.senderUserId === currentUser.userId || msg.senderUserId === currentUser.id);
    const isOwner = currentUser && currentUser.role === 'OWNER';

    const roleBadgeColor = msg.senderRole === 'OWNER' ? 'badge-danger' : (msg.senderRole === 'TEACHER' || msg.senderRole === 'FACULTY' ? 'badge-secondary' : 'badge-role');
    const roleIcon = msg.senderRole === 'OWNER' ? '🛡️' : (msg.senderRole === 'TEACHER' || msg.senderRole === 'FACULTY' ? '👨‍🏫' : '🎓');

    const parsedDate = msg.createdAt ? new Date(msg.createdAt) : null;
    const formattedTime = parsedDate && !Number.isNaN(parsedDate.getTime())
      ? parsedDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';

    const msgEl = document.createElement('div');
    msgEl.id = `msg-${msg.messageId}`;
    msgEl.className = `chat-bubble-row ${isMine ? 'mine' : 'theirs'} ${isNew ? (isMine ? 'kist-slide-left' : 'kist-slide-up') : ''}`;

    const isDeleted = msg.status !== 'ACTIVE';
    const contentText = isDeleted
      ? (msg.status === 'MODERATED_BY_OWNER' ? '🚫 <em>[Message removed by Administrator]</em>' : '🗑️ <em>[Message deleted]</em>')
      : escapeHtml(msg.message);

    const deleteBtnHtml = (!isDeleted && (isMine || isOwner))
      ? `<button class="chat-msg-del-btn" data-del-id="${msg.messageId}" title="${isOwner && !isMine ? 'Moderate message (Owner)' : 'Delete message'}">✕</button>`
      : '';

    msgEl.innerHTML = `
      <div class="chat-bubble">
        <div class="chat-bubble-header">
          <span class="chat-bubble-sender">
            ${roleIcon} <strong>${escapeHtml(msg.senderName || msg.senderUserId)}</strong>
          </span>
          <span class="badge ${roleBadgeColor}" style="font-size: 0.65rem; padding: 0.1rem 0.35rem;">${msg.senderRole}</span>
          ${msg.senderDepartment ? `<span style="font-size: 0.7rem; color: var(--text-muted);">(${escapeHtml(msg.senderDepartment)})</span>` : ''}
          <span class="chat-bubble-time">${formattedTime}</span>
          ${deleteBtnHtml}
        </div>
        <div class="chat-bubble-body ${isDeleted ? 'chat-msg-deleted' : ''}">
          ${contentText}
        </div>
      </div>
    `;

    container.appendChild(msgEl);

    // Bind delete button if present
    const delBtn = msgEl.querySelector('.chat-msg-del-btn');
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        deleteMessage(msg.messageId);
      });
    }

    if (isNew) {
      scrollToBottom();
    }
  }

  /**
   * Delete or Moderate message
   */
  async function deleteMessage(messageId) {
    const isOwner = currentUser && currentUser.role === 'OWNER';
    const confirmMsg = isOwner
      ? 'Are you sure you want to remove/moderate this message from the campus live chat?'
      : 'Delete your message?';

    if (!confirm(confirmMsg)) return;

    try {
      const token = localStorage.getItem('kist_portal_token') ||
        localStorage.getItem('kist_token') || '';
      const res = await fetch(`/api/chat/messages/${encodeURIComponent(messageId)}`, {
        method: 'DELETE',
        headers: {
          'Authorization': token ? `Bearer ${token}` : '',
          'Content-Type': 'application/json',
        },
      });

      const data = await res.json();
      if (data.success) {
        markMessageAsDeletedInUI(
          messageId,
          data.status || (isOwner ? 'MODERATED_BY_OWNER' : 'DELETED_BY_USER')
        );
      } else {
        alert(data.message || 'Could not delete message.');
      }
    } catch (err) {
      console.error('Delete message error:', err);
    }
  }

  function markMessageAsDeletedInUI(messageId, status) {
    const msgEl = document.getElementById(`msg-${messageId}`);
    if (!msgEl) return;

    const bodyEl = msgEl.querySelector('.chat-bubble-body');
    if (bodyEl) {
      bodyEl.className = 'chat-bubble-body chat-msg-deleted';
      bodyEl.innerHTML = status === 'MODERATED_BY_OWNER'
        ? '🚫 <em>[Message removed by Administrator]</em>'
        : '🗑️ <em>[Message deleted]</em>';
    }

    const delBtn = msgEl.querySelector('.chat-msg-del-btn');
    if (delBtn) delBtn.remove();
  }

  function handleTypingIndicator(data) {
    const typingIndicatorEl = document.getElementById('chat-typing-indicator');
    if (!typingIndicatorEl) return;

    if (data.isTyping) {
      typingIndicatorEl.innerHTML = `
        <span class="kist-typing-indicator">
          <span>${escapeHtml(data.name)} is typing</span>
          <span class="kist-typing-dot"></span>
          <span class="kist-typing-dot"></span>
          <span class="kist-typing-dot"></span>
        </span>
      `;
      typingIndicatorEl.style.display = 'block';
    } else {
      typingIndicatorEl.style.display = 'none';
      typingIndicatorEl.innerHTML = '';
    }
  }

  function updatePresenceUI(users) {
    const safeUsers = Array.isArray(users) ? users : [];
    const countEl = document.getElementById('chat-online-count');
    const listEl = document.getElementById('chat-online-users-list');

    if (countEl) countEl.textContent = String(safeUsers.length);
    if (!listEl) return;

    if (safeUsers.length === 0) {
      listEl.innerHTML = '<div style="padding:0.6rem;color:var(--text-muted);font-size:0.8rem;">No users online right now.</div>';
      return;
    }

    listEl.innerHTML = safeUsers.map((u) => {
      const role = String(u.role || 'USER').toUpperCase();
      const icon = role === 'OWNER' || role === 'ADMIN'
        ? '🛡️'
        : (role === 'TEACHER' || role === 'FACULTY' ? '👨‍🏫' : '🎓');
      const name = escapeHtml(String(u.name || u.displayName || 'Campus user'));
      return `
        <div class="chat-online-user-item">
          <span>${icon}</span>
          <div style="flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
            <span style="font-weight: 600; font-size: 0.8125rem;">${name}</span>
            <span style="font-size: 0.7rem; color: var(--text-muted); display: block;">${escapeHtml(role)}</span>
          </div>
          <span class="kist-online-beacon"></span>
        </div>
      `;
    }).join('');
  }

  async function heartbeatPresence() {
    try {
      const token = localStorage.getItem('kist_portal_token') ||
        localStorage.getItem('kist_token') || '';
      if (!token) return;
      await fetch('/api/chat/presence', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ roomId: currentRoom }),
      });
    } catch (e) {
      // Presence expires automatically if the connection is unavailable.
    }
  }

  async function pollOnlineUsers() {
    const countEl = document.getElementById('chat-online-count');
    const listEl = document.getElementById('chat-online-users-list');

    try {
      const token = localStorage.getItem('kist_portal_token') ||
        localStorage.getItem('kist_token') || '';

      if (!token) throw new Error('Login session not found.');

      const res = await fetch('/api/chat/online', {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success || data.presenceAvailable === false) {
        throw new Error(data.message || `Online list unavailable (HTTP ${res.status}).`);
      }

      const users = Array.isArray(data.onlineUsers)
        ? data.onlineUsers
        : (Array.isArray(data.users) ? data.users : []);

      updatePresenceUI(users);
    } catch (e) {
      if (countEl) countEl.textContent = '—';
      if (listEl) {
        listEl.innerHTML = '<div style="padding:0.6rem;color:var(--text-muted);font-size:0.8rem;">Online list temporarily unavailable. Please try again.</div>';
      }
      console.warn('Could not load online users:', e.message || e);
    }
  }

  function scrollToBottom() {
    const container = document.getElementById('chat-messages-container');
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  window.KistChat = {
    switchRoom,
    sendMessage,
  };
})();
