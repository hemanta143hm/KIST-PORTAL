/**
 * KIST Central Brand Asset Configuration
 * Single source of truth for all logos, campus photographs, hero banners, and favicons.
 * Supported by Node.js server and client-side browser scripts.
 */

const KIST_BRAND = {
  institution: {
    fullName: 'Konark Institute of Science and Technology',
    shortName: 'KIST',
    tagline: 'Learn • Innovate • Grow',
    portalName: 'KIST Digital College Portal',
    affiliation: 'Affiliated to BPUT, Approved by AICTE, Accredited by NAAC',
    established: '2001',
    campusCity: 'Bhubaneswar, Odisha',
  },

  // Central configurable asset paths (Safe legitimate defaults)
  paths: {
    KIST_LOGO: 'assets/images/kist_logo.svg',
    KIST_LOGO_SVG: 'assets/images/kist_logo.svg',
    KIST_CAMPUS_BACKGROUND: 'assets/images/kist_campus.svg',
    KIST_CAMPUS_HERO: 'assets/images/kist_campus.svg',
    KIST_CAMPUS_SVG: 'assets/images/kist_campus.svg',
    KIST_FAVICON: 'assets/images/branding/kist-favicon.png',
  },

  // Legitimate default fallback assets
  fallbacks: {
    logo: 'assets/images/kist_logo.svg',
    logoSvg: 'assets/images/kist_logo.svg',
    campus: 'assets/images/kist_campus.svg',
    campusSvg: 'assets/images/kist_campus.svg',
    favicon: 'assets/images/branding/kist-favicon.png',
  },

  // Supported formats per Part 20 specifications
  supportedFormats: {
    logo: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'],
    campus: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'],
  },

  maxUploadSizeBytes: {
    logo: 5 * 1024 * 1024, // 5MB limit
    campus: 10 * 1024 * 1024, // 10MB limit
  },
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = KIST_BRAND;
}
if (typeof window !== 'undefined') {
  window.KIST_BRAND = KIST_BRAND;
}
