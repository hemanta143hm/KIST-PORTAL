/**
 * KIST Brand Asset Client Controller (Phase 20.6)
 * Single centralized runtime engine for college logo & campus background.
 * Automatically synchronizes across Home, Login, Student, Faculty, and Owner dashboards.
 * Includes instant warm cache, server sync, cache-busting, and strict separation from animation layers.
 */

(function () {
  'use strict';

  function getBasePrefix() {
    const p = window.location.pathname || '';
    if (p.includes('/student/') || p.includes('/teacher/') || p.includes('/owner/')) {
      return '../';
    }
    return '';
  }

  function resolvePath(relativePath) {
    if (!relativePath) return '';
    if (relativePath.startsWith('http://') || relativePath.startsWith('https://') || relativePath.startsWith('data:')) {
      return relativePath;
    }
    if (relativePath.startsWith('/')) {
      return relativePath;
    }
    return getBasePrefix() + relativePath;
  }

  function getBrandConfig() {
    return window.KIST_BRAND || {
      institution: {
        fullName: 'Konark Institute of Science and Technology',
        shortName: 'KIST',
        tagline: 'Learn • Innovate • Grow',
      },
      paths: {
        KIST_LOGO: 'assets/images/kist_logo.svg',
        KIST_LOGO_SVG: 'assets/images/kist_logo.svg',
        KIST_CAMPUS_BACKGROUND: 'assets/images/kist_campus.svg',
        KIST_CAMPUS_HERO: 'assets/images/kist_campus.svg',
        KIST_FAVICON: 'assets/images/branding/kist-favicon.png',
      },
      fallbacks: {
        logo: 'assets/images/kist_logo.svg',
        campus: 'assets/images/kist_campus.svg',
        favicon: 'assets/images/branding/kist-favicon.png',
      },
    };
  }

  function getCustomBranding() {
    try {
      const stored = localStorage.getItem('kist_custom_branding');
      return stored ? JSON.parse(stored) : null;
    } catch (e) {
      return null;
    }
  }

  function applyFavicon(cfg) {
    const custom = getCustomBranding();
    const version = custom && custom.version ? `?v=${custom.version}` : '';
    const faviconHref = resolvePath(cfg.paths.KIST_FAVICON) + version;

    let link = document.querySelector('link[rel~="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = faviconHref;
    link.onerror = function () {
      link.href = resolvePath(cfg.fallbacks.favicon);
    };
  }

  function applyLogos(cfg) {
    const custom = getCustomBranding();
    const version = custom && custom.version ? `?v=${custom.version}` : '';
    let logoSrc;

    if (custom && custom.logo) {
      logoSrc = custom.logo.startsWith('data:') ? custom.logo : resolvePath(custom.logo);
    } else {
      logoSrc = resolvePath(cfg.paths.KIST_LOGO) + version;
    }

    const fallbackSrc = resolvePath(cfg.fallbacks.logo);

    const logoElements = document.querySelectorAll(
      'img[data-kist-brand="logo"], img.kist-brand-logo, .brand-logo img, #kist-main-logo, #login-logo'
    );

    logoElements.forEach((img) => {
      img.alt = `${cfg.institution.shortName} - ${cfg.institution.fullName}`;
      img.style.objectFit = 'contain';
      img.src = logoSrc;

      img.onerror = function () {
        if (img.src !== fallbackSrc && !img.dataset.fallbackTried) {
          img.dataset.fallbackTried = 'true';
          img.src = fallbackSrc;
        }
      };
    });
  }

  function applyCampusBackgrounds(cfg) {
    const custom = getCustomBranding();
    const version = custom && custom.version ? `?v=${custom.version}` : '';
    let campusBgSrc;

    if (custom && custom.campus) {
      campusBgSrc = custom.campus.startsWith('data:') ? custom.campus : resolvePath(custom.campus);
    } else {
      campusBgSrc = resolvePath(cfg.paths.KIST_CAMPUS_BACKGROUND) + version;
    }

    const fallbackBgSrc = resolvePath(cfg.fallbacks.campus);

    const bgElements = document.querySelectorAll(
      '[data-kist-brand="campus-bg"], .kist-brand-campus-bg, .login-portal-bg'
    );

    bgElements.forEach((el) => {
      const overlay = el.dataset.brandOverlay || 'linear-gradient(rgba(11, 37, 69, 0.78), rgba(15, 23, 42, 0.88))';
      el.style.backgroundImage = `${overlay}, url('${campusBgSrc}')`;
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      el.style.backgroundRepeat = 'no-repeat';

      const testImg = new Image();
      testImg.src = campusBgSrc;
      testImg.onerror = function () {
        el.style.backgroundImage = `${overlay}, url('${fallbackBgSrc}')`;
      };
    });
  }

  function applyCampusHeroes(cfg) {
    const custom = getCustomBranding();
    const version = custom && custom.version ? `?v=${custom.version}` : '';
    let heroSrc;

    if (custom && custom.campus) {
      heroSrc = custom.campus.startsWith('data:') ? custom.campus : resolvePath(custom.campus);
    } else {
      heroSrc = resolvePath(cfg.paths.KIST_CAMPUS_HERO || cfg.paths.KIST_CAMPUS_BACKGROUND) + version;
    }

    const fallbackHero = resolvePath(cfg.fallbacks.campus);

    const heroImages = document.querySelectorAll(
      'img[data-kist-brand="campus-hero"], img.kist-brand-campus-hero, #kist-campus-hero-img'
    );

    heroImages.forEach((img) => {
      img.src = heroSrc;
      img.alt = `${cfg.institution.shortName} Campus - Bhubaneswar`;
      img.style.objectFit = 'cover';

      img.onerror = function () {
        img.src = fallbackHero;
      };
    });
  }

  function applyBrand() {
    const cfg = getBrandConfig();
    applyFavicon(cfg);
    applyLogos(cfg);
    applyCampusBackgrounds(cfg);
    applyCampusHeroes(cfg);
  }

  function setCustomBranding(brandingData) {
    if (!brandingData) return;
    try {
      const current = getCustomBranding() || {};
      const updated = { ...current, ...brandingData, updatedAt: Date.now() };
      localStorage.setItem('kist_custom_branding', JSON.stringify(updated));
      applyBrand();
    } catch (e) {
      console.warn('[BrandHelper] Failed to store custom branding:', e);
    }
  }

  /**
   * Fetch active server branding configuration and sync
   */
  async function syncWithServer() {
    try {
      const apiUrl = resolvePath('api/brand');
      const response = await fetch(apiUrl, { cache: 'no-cache' });
      if (!response.ok) return;

      const data = await response.json();
      if (!data || !data.success) return;

      const custom = getCustomBranding() || {};
      let changed = false;

      if (data.version && data.version !== custom.version) {
        custom.version = data.version;
        changed = true;
      }

      if (data.paths) {
        if (data.isCustom && data.isCustom.logo) {
          custom.logo = data.paths.KIST_LOGO;
        } else if (!custom.logo) {
          custom.logo = data.paths.KIST_LOGO;
        }
        if (data.isCustom && data.isCustom.campus) {
          custom.campus = data.paths.KIST_CAMPUS_BACKGROUND;
        } else if (!custom.campus) {
          custom.campus = data.paths.KIST_CAMPUS_BACKGROUND;
        }
        changed = true;
      }

      if (changed) {
        localStorage.setItem('kist_custom_branding', JSON.stringify(custom));
        applyBrand();
      }
    } catch (e) {
      // Offline / standalone mode; fallback to warm cache
    }
  }

  // Initialize immediately
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      applyBrand();
      syncWithServer();
    });
  } else {
    applyBrand();
    syncWithServer();
  }

  // Export globally
  window.KIST_BRAND_HELPER = {
    applyBrand,
    getBrandConfig,
    resolvePath,
    getBasePrefix,
    setCustomBranding,
    getCustomBranding,
    syncWithServer,
  };
})();
