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

    let slides = Array.from(slider.querySelectorAll('.kist-slider-slide'));
    let dots = Array.from(slider.querySelectorAll('.kist-slider-dots button'));
    const dotsContainer = slider.querySelector('.kist-slider-dots');
    const track = slider.querySelector('.kist-slider-track');
    const prev = slider.querySelector('.kist-slider-arrow.prev');
    const next = slider.querySelector('.kist-slider-arrow.next');

    if (!slides.length || !track || !dotsContainer) return;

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
      if (slides.length > 1 && !reducedMotion && !document.hidden) {
        timer = setInterval(() => showSlide(current + 1), 5000);
      }
    }

    async function loadGallerySlides() {
      try {
        const response = await fetch('/api/gallery', {
          method: 'GET',
          headers: { Accept: 'application/json' },
          credentials: 'omit'
        });
        if (!response.ok) return;

        const result = await response.json();
        const photos = Array.isArray(result.data) ? result.data : [];
        const validPhotos = photos.filter(photo =>
          photo &&
          typeof photo.title === 'string' &&
          typeof photo.imageUrl === 'string' &&
          photo.imageUrl.startsWith('/api/gallery/images/')
        );

        if (!validPhotos.length) return;

        const newSlides = validPhotos.map((photo, index) => {
          const slide = document.createElement('div');
          slide.className = 'kist-slider-slide';
          if (index === 0) slide.classList.add('active');
          slide.hidden = index !== 0;
          slide.setAttribute('aria-hidden', index === 0 ? 'false' : 'true');

          const image = document.createElement('img');
          image.className = 'kist-slider-image';
          const apiBase = (window.KIST_API_BASE_URL || '').replace(/\/+$/, '');
          image.src = apiBase + photo.imageUrl;
          image.alt = photo.title;
          image.loading = index === 0 ? 'eager' : 'lazy';

          const caption = document.createElement('div');
          caption.className = 'kist-slider-caption';

          const category = document.createElement('span');
          category.textContent = String(photo.category || 'KIST GALLERY').replace(/_/g, ' ');

          const title = document.createElement('h3');
          title.textContent = photo.title;

          caption.append(category, title);
          if (photo.description) {
            const description = document.createElement('p');
            description.textContent = photo.description;
            caption.appendChild(description);
          }

          slide.append(image, caption);
          return slide;
        });

        const newDots = validPhotos.map((photo, index) => {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.setAttribute('aria-label', `Slide ${index + 1}: ${photo.title}`);
          if (index === 0) {
            dot.classList.add('active');
            dot.setAttribute('aria-current', 'true');
          }
          return dot;
        });

        track.replaceChildren(...newSlides);
        dotsContainer.replaceChildren(...newDots);
        slides = newSlides;
        dots = newDots;
        showSlide(0);
        startAutoSlide();
      } catch (error) {
        console.warn('Home Gallery could not be loaded; showing default slides.', error);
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

    dotsContainer.addEventListener('click', (event) => {
      const dot = event.target.closest('button');
      if (!dot || !dotsContainer.contains(dot)) return;
      const index = dots.indexOf(dot);
      if (index < 0) return;
      showSlide(index);
      startAutoSlide();
    });

    let touchStartX = 0;
    let touchStartY = 0;

    slider.addEventListener('touchstart', (event) => {
      const touch = event.changedTouches[0];
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
    }, { passive: true });

    slider.addEventListener('touchend', (event) => {
      const touch = event.changedTouches[0];
      const deltaX = touch.clientX - touchStartX;
      const deltaY = touch.clientY - touchStartY;

      if (Math.abs(deltaX) > 45 && Math.abs(deltaX) > Math.abs(deltaY)) {
        showSlide(current + (deltaX < 0 ? 1 : -1));
        startAutoSlide();
      }
    }, { passive: true });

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
    loadGallerySlides();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupSlider);
  } else {
    setupSlider();
  }
})();
