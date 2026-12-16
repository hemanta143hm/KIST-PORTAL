/**
 * KIST Digital College Portal - Authentication Helper
 * Manages client-side authentication state, session storage,
 * role protection, and page redirection.
 */

const auth = {
  USER_KEY: 'kist_portal_user',
  TOKEN_KEY: 'kist_portal_token',

  /**
   * Determine relative path prefix to the project root based on current URL
   */
  getRootPrefix() {
    const path = window.location.pathname;
    if (path.includes('/owner/') || path.includes('/teacher/') || path.includes('/student/')) {
      return '../';
    }
    return './';
  },

  /**
   * Check whether a user is currently authenticated
   * @returns {boolean}
   */
  isAuthenticated() {
    const token =
      localStorage.getItem(this.TOKEN_KEY) ||
      localStorage.getItem('token') ||
      localStorage.getItem('kist_token') ||
      localStorage.getItem('jwt');
    const user = this.getCurrentUser();
    return !!(token && user);
  },

  /**
   * Retrieve current user profile object
   * @returns {object|null}
   */
  getCurrentUser() {
    const raw = localStorage.getItem(this.USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      this.logout();
      return null;
    }
  },

  /**
   * Retrieve current user profile object (alias for getCurrentUser)
   * @returns {object|null}
   */
  getUser() {
    return this.getCurrentUser();
  },

  /**
   * Retrieve stored auth token with fallback to all known storage keys
   * @returns {string|null}
   */
  getToken() {
    return (
      localStorage.getItem(this.TOKEN_KEY) ||
      localStorage.getItem('token') ||
      localStorage.getItem('kist_token') ||
      localStorage.getItem('jwt') ||
      (window.api && typeof window.api.getToken === 'function' ? window.api.getToken() : null)
    );
  },

  /**
   * Retrieve the current user's role
   * @returns {string|null} ('OWNER', 'TEACHER', 'STUDENT')
   */
  getUserRole() {
    const user = this.getCurrentUser();
    return user ? (user.role || '').toUpperCase() : null;
  },

  /**
   * Perform login through API and store credentials
   * @param {string} identifier - Email or User ID
   * @param {string} password - User password
   * @param {string} role - Selected role
   */
  async login(identifier, password, role) {
    if (!window.api) {
      throw new Error('API helper is not loaded');
    }

    const response = await window.api.post('/api/auth/login', {
      identifier,
      password,
      role,
    });

    if (response && response.success && response.token && response.user) {
      localStorage.setItem(this.TOKEN_KEY, response.token);
      localStorage.setItem('token', response.token);
      localStorage.setItem('kist_token', response.token);
      localStorage.setItem('jwt', response.token);
      localStorage.setItem(this.USER_KEY, JSON.stringify(response.user));
      return response.user;
    } else {
      throw new Error(response.message || 'Login failed. Invalid response from server.');
    }
  },

  /**
   * Perform logout: Clears all authentication state and redirects to login page
   */
  async logout() {
    // Revoke the server-side D1 session before clearing the bearer token.
    // The local logout still completes if the network is unavailable.
    try {
      if (window.api && typeof window.api.post === 'function' && this.getToken()) {
        await window.api.post('/api/auth/logout', {});
      }
    } catch (error) {
      console.warn('Server logout could not be confirmed; clearing local credentials.', error);
    }
    localStorage.removeItem(this.TOKEN_KEY);
    localStorage.removeItem('token');
    localStorage.removeItem('kist_token');
    localStorage.removeItem('jwt');
    localStorage.removeItem(this.USER_KEY);
    sessionStorage.clear();

    const root = this.getRootPrefix();
    window.location.href = `${root}login.html`;
  },

  /**
   * Redirect user to their designated dashboard based on role
   * @param {string} role
   */
  redirectByRole(role) {
    const targetRole = (role || this.getUserRole() || '').toUpperCase();
    const root = this.getRootPrefix();

    switch (targetRole) {
      case 'OWNER':
        window.location.href = `${root}owner/dashboard.html`;
        break;
      case 'TEACHER':
        window.location.href = `${root}teacher/dashboard.html`;
        break;
      case 'STUDENT':
        window.location.href = `${root}student/dashboard.html`;
        break;
      default:
        console.warn(`Unknown role '${targetRole}', redirecting to login.`);
        window.location.href = `${root}login.html`;
        break;
    }
  },


  // Compatibility methods used by older Owner Portal pages.
  guard(requiredRole = 'OWNER') {
    const roles = Array.isArray(requiredRole) ? requiredRole : [requiredRole];
    const currentRole = this.getUserRole();

    if (!this.isAuthenticated()) {
      window.location.replace(`${this.getRootPrefix()}login.html`);
      return null;
    }

    if (!roles.map(r => String(r).toUpperCase()).includes(currentRole)) {
      alert('Access Restricted: You do not have permission to view this page.');
      this.redirectByRole(currentRole);
      return null;
    }

    return this.getCurrentUser();
  },

  requireRole(requiredRoles, loginPath) {
    const roles = Array.isArray(requiredRoles) ? requiredRoles : [requiredRoles];
    const currentRole = this.getUserRole();

    if (!this.isAuthenticated()) {
      const target = loginPath || `${this.getRootPrefix()}login.html`;
      window.location.replace(target);
      return null;
    }

    if (!roles.map(r => String(r).toUpperCase()).includes(currentRole)) {
      alert('Access Restricted: You do not have permission to view this page.');
      this.redirectByRole(currentRole);
      return null;
    }

    return this.getCurrentUser();
  },

  /**
   * Protect a dashboard page: verifies login status and enforces strict role boundary
   * @param {string} requiredRole - Expected role for this page ('OWNER', 'TEACHER', or 'STUDENT')
   */
  protectPage(requiredRole) {
    const root = this.getRootPrefix();

    // 1. Check if user is logged in
    if (!this.isAuthenticated()) {
      console.warn('Unauthenticated access attempt. Redirecting to login.');
      window.location.replace(`${root}login.html`);
      return false;
    }

    const currentRole = this.getUserRole();
    const normalizedRequired = (Array.isArray(requiredRole) ? requiredRole : [requiredRole])
      .filter(Boolean)
      .map(role => String(role).toUpperCase());

    // 2. Enforce the required role or roles.
    if (!normalizedRequired.includes(currentRole)) {
      console.warn(`Role mismatch! Current: ${currentRole}, Required: ${normalizedRequired.join(' / ')}. Redirecting to authorized dashboard.`);
      alert(`Access Restricted: Your role (${currentRole}) does not have permission to view this portal.`);
      this.redirectByRole(currentRole);
      return false;
    }

    // 3. Verify with server in background if online
    if (window.api && window.api.getToken()) {
      window.api.get('/api/auth/me').then((res) => {
        if (res && res.success === false) {
          console.warn('Server session check was unsuccessful; keeping local session unless server returns 401.');
        }
      }).catch((err) => {
        // Logout only when the server explicitly rejects the token.
        if (err && err.status === 401) {
          console.warn('Token rejected by server. Logging out.');
          this.logout();
        } else {
          console.warn('Session check failed without a 401 response. Keeping local session.', err);
        }
      });
    }

    return true;
  },

  /**
   * Populate user greeting and info on dashboards
   */
  populateDashboardUI() {
    const user = this.getCurrentUser();
    if (!user) return;

    const nameElements = document.querySelectorAll('[data-user-name]');
    nameElements.forEach((el) => {
      el.textContent = user.name || 'User';
    });

    const emailElements = document.querySelectorAll('[data-user-email]');
    emailElements.forEach((el) => {
      el.textContent = user.email || '';
    });

    const idElements = document.querySelectorAll('[data-user-id]');
    idElements.forEach((el) => {
      el.textContent = user.userId || '';
    });

    const roleElements = document.querySelectorAll('[data-user-role]');
    roleElements.forEach((el) => {
      el.textContent = user.role || '';
    });

    // Setup logout buttons
    const logoutButtons = document.querySelectorAll('[data-action="logout"]');
    logoutButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (confirm('Are you sure you want to log out from KIST Portal?')) {
          this.logout();
        }
      });
    });
  },
};

window.auth = auth;
window.AuthService = auth;
