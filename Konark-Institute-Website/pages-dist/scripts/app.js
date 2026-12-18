/**
 * KIST Digital College Portal - Main Client Application Script
 * General UI interactions, mobile navigation, theme toggle,
 * and next-phase item placeholders.
 */

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initMobileNav();
  initPortalSidebar();
  initNextPhaseAlerts();
  initAuthButtons();
});

/**
 * Initialize Light / Dark Mode theme system
 */
function initTheme() {
  const themeToggleBtn = document.getElementById('theme-toggle');
  const storedTheme = localStorage.getItem('kist_theme') || 'light';

  document.documentElement.setAttribute('data-theme', storedTheme);

  if (themeToggleBtn) {
    updateThemeIcon(themeToggleBtn, storedTheme);

    themeToggleBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      const next = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('kist_theme', next);
      updateThemeIcon(themeToggleBtn, next);
    });
  }
}

function updateThemeIcon(btn, theme) {
  if (theme === 'dark') {
    btn.innerHTML = '☀️ Light Mode';
    btn.setAttribute('title', 'Switch to Light Mode');
  } else {
    btn.innerHTML = '🌙 Dark Mode';
    btn.setAttribute('title', 'Switch to Dark Mode');
  }
}

/**
 * Mobile Navigation Drawer Toggle
 */
function initMobileNav() {
  const toggleBtn = document.querySelector('.mobile-nav-toggle');
  const navMenu = document.querySelector('.nav-menu');

  if (toggleBtn && navMenu) {
    toggleBtn.addEventListener('click', () => {
      const isOpen = navMenu.classList.toggle('active');
      toggleBtn.setAttribute('aria-expanded', isOpen);
      toggleBtn.classList.toggle('open');
    });

    // Close when clicking outside or clicking any nav link
    navMenu.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        navMenu.classList.remove('active');
        toggleBtn.classList.remove('open');
      });
    });
  }
}

/**
 * Universal Mobile Navigation & Portal Sidebar Manager
 */
function initPortalSidebar() {
  if (window.__kist_portal_sidebar_initialized) return;
  window.__kist_portal_sidebar_initialized = true;

  const closeAllDrawers = () => {
    document.querySelectorAll('.portal-sidebar, #portal-sidebar').forEach((sb) => {
      sb.classList.remove('show', 'open', 'active');
    });
    document.querySelectorAll('.sidebar-backdrop, #sidebar-backdrop').forEach((bd) => {
      bd.classList.remove('show', 'open', 'active');
      bd.style.display = '';
      bd.style.pointerEvents = '';
      bd.style.opacity = '';
    });
    document.querySelectorAll('.mobile-sidebar-toggle, #btn-toggle-sidebar, #sidebar-toggle, [data-action="toggle-sidebar"]').forEach((btn) => {
      btn.setAttribute('aria-expanded', 'false');
    });
  };

  const openDrawer = () => {
    document.querySelectorAll('.portal-sidebar, #portal-sidebar').forEach((sb) => {
      sb.classList.add('show', 'open', 'active');
    });
    document.querySelectorAll('.sidebar-backdrop, #sidebar-backdrop').forEach((bd) => {
      bd.classList.add('show', 'open', 'active');
    });
    document.querySelectorAll('.mobile-sidebar-toggle, #btn-toggle-sidebar, #sidebar-toggle, [data-action="toggle-sidebar"]').forEach((btn) => {
      btn.setAttribute('aria-expanded', 'true');
    });
  };

  const toggleDrawer = () => {
    const sb = document.querySelector('.portal-sidebar, #portal-sidebar');
    if (!sb) return;
    const isOpen = sb.classList.contains('show') || sb.classList.contains('open') || sb.classList.contains('active');
    if (isOpen) {
      closeAllDrawers();
    } else {
      openDrawer();
    }
  };

  // Use capture phase so rogue inline listeners don't double-toggle
  document.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('#btn-toggle-sidebar, #sidebar-toggle, .mobile-sidebar-toggle, [data-action="toggle-sidebar"]');
    if (toggleBtn) {
      e.preventDefault();
      e.stopImmediatePropagation();
      toggleDrawer();
      return;
    }

    const backdrop = e.target.closest('#sidebar-backdrop, .sidebar-backdrop');
    if (backdrop) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeAllDrawers();
      return;
    }

    // Close when clicking any link inside sidebar
    const sidebarLink = e.target.closest('.portal-sidebar a, #portal-sidebar a');
    if (sidebarLink && window.innerWidth < 992) {
      closeAllDrawers();
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllDrawers();
    }
  });

  window.addEventListener('pageshow', closeAllDrawers);
  window.addEventListener('popstate', closeAllDrawers);
  window.addEventListener('resize', () => {
    if (window.innerWidth >= 992) {
      closeAllDrawers();
    }
  });

  window.togglePortalSidebar = toggleDrawer;
  window.closePortalSidebar = closeAllDrawers;
  window.openPortalSidebar = openDrawer;
}

window.initPortalSidebar = initPortalSidebar;
if (document.readyState !== 'loading') {
  initPortalSidebar();
}

/**
 * Show "Coming in next phase" notice for Phase 2+ placeholders without pretending to work
 */
function initNextPhaseAlerts() {
  document.querySelectorAll('[data-next-phase]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const featureName = el.getAttribute('data-next-phase') || el.textContent.trim();
      showToast(`Module '${featureName}': Coming in next phase.`);
    });
  });
}

/**
 * Homepage role-specific login button bindings
 */
function initAuthButtons() {
  const studentBtn = document.getElementById('btn-login-student');
  const facultyBtn = document.getElementById('btn-login-faculty');
  const adminBtn = document.getElementById('btn-login-admin');

  if (studentBtn) {
    studentBtn.addEventListener('click', (e) => {
      e.preventDefault();
      window.location.href = 'login.html?role=STUDENT';
    });
  }
  if (facultyBtn) {
    facultyBtn.addEventListener('click', (e) => {
      e.preventDefault();
      window.location.href = 'login.html?role=TEACHER';
    });
  }
  if (adminBtn) {
    adminBtn.addEventListener('click', (e) => {
      e.preventDefault();
      window.location.href = 'login.html?role=OWNER';
    });
  }
}

/**
 * Minimal non-intrusive toast notification
 */
function showToast(message) {
  let toast = document.getElementById('portal-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'portal-toast';
    toast.className = 'kist-toast';
    document.body.appendChild(toast);
  }

  toast.textContent = message;
  toast.classList.add('show');

  clearTimeout(window._toastTimeout);
  window._toastTimeout = setTimeout(() => {
    toast.classList.remove('show');
  }, 2800);
}

window.showToast = showToast;

/* KIST Professional Hero Slider */
(function initKistHeroSlider() {
  function setupSlider() {
    const slider = document.getElementById('kistHeroSlider');
    if (!slider || slider.dataset.initialized === 'true') return;

    const slides = Array.from(slider.querySelectorAll('.kist-slider-slide'));
    const dots = Array.from(slider.querySelectorAll('.kist-slider-dots button'));
    const prev = slider.querySelector('.kist-slider-arrow.prev');
    const next = slider.querySelector('.kist-slider-arrow.next');

    if (slides.length < 2) return;

    slider.dataset.initialized = 'true';

    let current = 0;
    let timer = null;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function showSlide(index) {
      current = (index + slides.length) % slides.length;

      slides.forEach((slide, i) => {
        slide.classList.toggle('active', i === current);
        slide.hidden = i !== current;
        slide.setAttribute('aria-hidden', i === current ? 'false' : 'true');
      });

      dots.forEach((dot, i) => {
        dot.classList.toggle('active', i === current);
        dot.setAttribute('aria-current', i === current ? 'true' : 'false');
      });
    }

    function stopAutoSlide() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    }

    function startAutoSlide() {
      stopAutoSlide();
      if (!reducedMotion && !document.hidden) {
        timer = setInterval(() => showSlide(current + 1), 5000);
      }
    }

    prev?.addEventListener('click', () => {
      showSlide(current - 1);
      startAutoSlide();
    });

    next?.addEventListener('click', () => {
      showSlide(current + 1);
      startAutoSlide();
    });

    dots.forEach((dot, i) => {
      dot.addEventListener('click', () => {
        showSlide(i);
        startAutoSlide();
      });
    });

    slider.addEventListener('mouseenter', stopAutoSlide);
    slider.addEventListener('mouseleave', startAutoSlide);
    slider.addEventListener('focusin', stopAutoSlide);
    slider.addEventListener('focusout', startAutoSlide);

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopAutoSlide();
      else startAutoSlide();
    });

    showSlide(0);
    startAutoSlide();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupSlider);
  } else {
    setupSlider();
  }
})();
