// The built-in shop catalogue. It used to live only inside shop.js, which meant
// the server had no idea what these items cost and POST /api/shop/purchase
// rejected every one of them with "Invalid item ID". The server is now the only
// place a price comes from; the browser just renders what it is told.
//
// Theme items also carry a full site palette now. When a user equips a theme, the
// root layout sets the palette on <html data-theme="...">, and one shared CSS file
// paints the page background image, buttons, and surfaces with that palette.
const { RANK_PRICES_USD_MINOR } = require('./entitlements');

const BUILTIN_SHOP_ITEMS = [
  {
    id: 'rose-crown',
    name: 'Rose Crown',
    type: 'Avatar cosmetics',
    period: 'daily',
    price: 240,
    icon: '🌹',
    color: '#f7b6ca',
    cosmeticId: 'rose-crown',
  },
  {
    id: 'moon-glasses',
    name: 'Moon Glasses',
    type: 'Avatar cosmetics',
    period: 'daily',
    price: 180,
    icon: '🌙',
    color: '#b7c8ff',
    cosmeticId: 'moon-glasses',
  },
  {
    id: 'cloud-room',
    name: 'Cloud Room',
    type: 'Backgrounds',
    period: 'weekly',
    price: 320,
    icon: '☁️',
    color: '#c7e8f5',
    cosmeticId: 'cloud-room',
  },
  {
    id: 'sakura-garden',
    name: 'Sakura Garden',
    type: 'Backgrounds',
    period: 'weekly',
    price: 400,
    icon: '🌸',
    color: '#f4c2d7',
    cosmeticId: 'sakura-garden',
  },
  {
    id: 'mint-burst',
    name: 'Mint Burst',
    type: 'Themes',
    period: 'monthly',
    price: 500,
    icon: '💚',
    color: '#00ff2a',
    cosmeticId: 'mint-burst',
    theme: {
      accent: '#00ff2a',
      soft: '#bfffca',
      background: {
        base: '#0b0b10',
        image: '/images/themes/mint-burst.webp',
        accentRgb: '0,255,42',
        softRgb: '191,255,202',
        radialStop: 0.38,
        linearAccentStop: 0.52,
        linearSoftStop: 0.20,
        linearBaseStop: 0.82,
      },
      surfaces: {
        buttonFill: 'rgba(0,255,42,0.12)',
        buttonBorder: 'rgba(0,255,42,0.45)',
        buttonText: '#b6ffda',
        buttonFillHover: 'rgba(0,255,42,0.20)',
        buttonBorderHover: 'rgba(0,255,42,0.7)',
        card: 'rgba(15,14,22,0.86)',
        input: 'rgba(255,255,255,0.04)',
        inputBorder: 'rgba(255,255,255,0.10)',
        inputFocusBorder: 'rgba(0,255,42,0.6)',
        inputFocusRing: 'rgba(0,255,42,0.15)',
        mutedText: '#9ca3af',
        subtleLine: 'rgba(255,255,255,0.08)',
      },
    },
  },
  {
    id: 'ocean-blue',
    name: 'Ocean Blue',
    type: 'Themes',
    period: 'monthly',
    price: 450,
    icon: '💙',
    color: '#3059fd',
    cosmeticId: 'ocean-blue',
    theme: {
      accent: '#3059fd',
      soft: '#cbd6fe',
      background: {
        base: '#0b0b10',
        image: '/images/themes/ocean-blue.webp',
        accentRgb: '48,89,253',
        softRgb: '203,214,254',
        radialStop: 0.38,
        linearAccentStop: 0.52,
        linearSoftStop: 0.20,
        linearBaseStop: 0.82,
      },
      surfaces: {
        buttonFill: 'rgba(48,89,253,0.12)',
        buttonBorder: 'rgba(48,89,253,0.45)',
        buttonText: '#c7d2fe',
        buttonFillHover: 'rgba(48,89,253,0.20)',
        buttonBorderHover: 'rgba(48,89,253,0.7)',
        card: 'rgba(15,14,22,0.86)',
        input: 'rgba(255,255,255,0.04)',
        inputBorder: 'rgba(255,255,255,0.10)',
        inputFocusBorder: 'rgba(48,89,253,0.6)',
        inputFocusRing: 'rgba(48,89,253,0.15)',
        mutedText: '#9ca3af',
        subtleLine: 'rgba(255,255,255,0.08)',
      },
    },
  },
  {
    id: 'violet-haze',
    name: 'Violet Haze',
    type: 'Themes',
    period: 'seasonal',
    price: 550,
    icon: '💜',
    color: '#d765e6',
    cosmeticId: 'violet-haze',
    theme: {
      accent: '#d765e6',
      soft: '#f5d8f9',
      background: {
        base: '#0b0b10',
        image: '/images/themes/violet-haze.webp',
        accentRgb: '215,101,230',
        softRgb: '245,216,249',
        radialStop: 0.38,
        linearAccentStop: 0.52,
        linearSoftStop: 0.20,
        linearBaseStop: 0.82,
      },
      surfaces: {
        buttonFill: 'rgba(215,101,230,0.12)',
        buttonBorder: 'rgba(215,101,230,0.45)',
        buttonText: '#f3d6f7',
        buttonFillHover: 'rgba(215,101,230,0.20)',
        buttonBorderHover: 'rgba(215,101,230,0.7)',
        card: 'rgba(15,14,22,0.86)',
        input: 'rgba(255,255,255,0.04)',
        inputBorder: 'rgba(255,255,255,0.10)',
        inputFocusBorder: 'rgba(215,101,230,0.6)',
        inputFocusRing: 'rgba(215,101,230,0.15)',
        mutedText: '#9ca3af',
        subtleLine: 'rgba(255,255,255,0.08)',
      },
    },
  },
  {
    id: 'coral-red',
    name: 'Coral Red',
    type: 'Themes',
    period: 'monthly',
    price: 450,
    icon: '❤️',
    color: '#e66565',
    cosmeticId: 'coral-red',
    theme: {
      accent: '#e66565',
      soft: '#f9d8d8',
      background: {
        base: '#0b0b10',
        image: '/images/themes/coral-red.webp',
        accentRgb: '230,101,101',
        softRgb: '249,216,216',
        radialStop: 0.38,
        linearAccentStop: 0.52,
        linearSoftStop: 0.20,
        linearBaseStop: 0.82,
      },
      surfaces: {
        buttonFill: 'rgba(230,101,101,0.12)',
        buttonBorder: 'rgba(230,101,101,0.45)',
        buttonText: '#f9c8c8',
        buttonFillHover: 'rgba(230,101,101,0.20)',
        buttonBorderHover: 'rgba(230,101,101,0.7)',
        card: 'rgba(15,14,22,0.86)',
        input: 'rgba(255,255,255,0.04)',
        inputBorder: 'rgba(255,255,255,0.10)',
        inputFocusBorder: 'rgba(230,101,101,0.6)',
        inputFocusRing: 'rgba(230,101,101,0.15)',
        mutedText: '#9ca3af',
        subtleLine: 'rgba(255,255,255,0.08)',
      },
    },
  },
  {
    id: 'amber-sun',
    name: 'Amber Sun',
    type: 'Themes',
    period: 'seasonal',
    price: 500,
    icon: '🧡',
    color: '#fdb230',
    cosmeticId: 'amber-sun',
    theme: {
      accent: '#fdb230',
      soft: '#feeccb',
      background: {
        base: '#0b0b10',
        image: '/images/themes/amber-sun.webp',
        accentRgb: '253,178,48',
        softRgb: '254,236,203',
        radialStop: 0.38,
        linearAccentStop: 0.52,
        linearSoftStop: 0.20,
        linearBaseStop: 0.82,
      },
      surfaces: {
        buttonFill: 'rgba(253,178,48,0.12)',
        buttonBorder: 'rgba(253,178,48,0.45)',
        buttonText: '#fde6b0',
        buttonFillHover: 'rgba(253,178,48,0.20)',
        buttonBorderHover: 'rgba(253,178,48,0.7)',
        card: 'rgba(15,14,22,0.86)',
        input: 'rgba(255,255,255,0.04)',
        inputBorder: 'rgba(255,255,255,0.10)',
        inputFocusBorder: 'rgba(253,178,48,0.6)',
        inputFocusRing: 'rgba(253,178,48,0.15)',
        mutedText: '#9ca3af',
        subtleLine: 'rgba(255,255,255,0.08)',
      },
    },
  },
  {
    id: 'blush-pink',
    name: 'Blush Pink',
    type: 'Themes',
    period: 'permanent',
    price: 150,
    icon: '🩷',
    color: '#ffd1ec',
    cosmeticId: 'blush-pink',
    theme: {
      accent: '#ffd1ec',
      soft: '#fff4fa',
      surfaceTone: 'dark',
      background: {
        base: '#1a1214',
        image: '/images/themes/blush-pink.webp',
        accentRgb: '255,209,236',
        softRgb: '255,244,250',
        radialStop: 0.30,
        linearAccentStop: 0.42,
        linearSoftStop: 0.18,
        linearBaseStop: 0.80,
      },
      surfaces: {
        buttonFill: 'rgba(255,209,236,0.92)',
        buttonBorder: 'rgba(255,244,250,0.90)',
        buttonText: '#3a1220',
        buttonFillHover: 'rgba(255,240,248,0.98)',
        buttonBorderHover: 'rgba(255,255,255,0.95)',
        card: 'rgba(15,14,22,0.86)',
        input: 'rgba(255,255,255,0.04)',
        inputBorder: 'rgba(255,255,255,0.10)',
        inputFocusBorder: 'rgba(255,209,236,0.80)',
        inputFocusRing: 'rgba(255,209,236,0.22)',
        mutedText: '#9ca3af',
        subtleLine: 'rgba(255,255,255,0.08)',
      },
    },
  },
  {
    id: 'lemon-drop',
    name: 'Electric Shine',
    type: 'Themes',
    period: 'permanent',
    price: 150,
    icon: '💛',
    color: '#ffe042',
    cosmeticId: 'lemon-drop',
    theme: {
      accent: '#ffe042',
      soft: '#fff7d0',
      surfaceTone: 'dark',
      background: {
        base: '#1a160c',
        image: '/images/themes/lemon-drop.webp',
        accentRgb: '255,224,66',
        softRgb: '255,247,208',
        radialStop: 0.30,
        linearAccentStop: 0.42,
        linearSoftStop: 0.18,
        linearBaseStop: 0.80,
      },
      surfaces: {
        buttonFill: 'rgba(255,224,66,0.92)',
        buttonBorder: 'rgba(255,240,150,0.90)',
        buttonText: '#3a2e00',
        buttonFillHover: 'rgba(255,236,120,0.98)',
        buttonBorderHover: 'rgba(255,250,200,0.95)',
        card: 'rgba(15,14,22,0.86)',
        input: 'rgba(255,255,255,0.04)',
        inputBorder: 'rgba(255,255,255,0.10)',
        inputFocusBorder: 'rgba(255,224,66,0.80)',
        inputFocusRing: 'rgba(255,224,66,0.22)',
        mutedText: '#9ca3af',
        subtleLine: 'rgba(255,255,255,0.08)',
      },
    },
  },
  {
    id: 'snow-white',
    name: 'Snow White',
    type: 'Themes',
    period: 'permanent',
    price: 150,
    icon: '🤍',
    color: '#ffffff',
    cosmeticId: 'snow-white',
    theme: {
      accent: '#ffffff',
      soft: '#f2f2f2',
      surfaceTone: 'dark',
      background: {
        base: '#101012',
        image: '/images/themes/snow-white.webp',
        accentRgb: '255,255,255',
        softRgb: '242,242,242',
        radialStop: 0.28,
        linearAccentStop: 0.38,
        linearSoftStop: 0.16,
        linearBaseStop: 0.80,
      },
      surfaces: {
        buttonFill: 'rgba(255,255,255,0.92)',
        buttonBorder: 'rgba(255,255,255,0.90)',
        buttonText: '#1a1a22',
        buttonFillHover: 'rgba(255,255,255,0.98)',
        buttonBorderHover: 'rgba(255,255,255,0.95)',
        card: 'rgba(15,14,22,0.86)',
        input: 'rgba(255,255,255,0.04)',
        inputBorder: 'rgba(255,255,255,0.10)',
        inputFocusBorder: 'rgba(255,255,255,0.80)',
        inputFocusRing: 'rgba(255,255,255,0.20)',
        mutedText: '#9ca3af',
        subtleLine: 'rgba(255,255,255,0.08)',
      },
    },
  },
  {
    id: 'rank-donator',
    name: 'Donator',
    type: 'Ranks',
    period: 'permanent',
    price: null,
    icon: '✦',
    color: '#43c7df',
    rank: 'donator',
    donation: true,
    benefits: ['$1+ crypto donation', 'Donator badge', '150 MB uploads', '13 packs per bundle', '2 members\' picks a week'],
  },
  {
    id: 'rank-vip',
    name: 'VIP',
    type: 'Ranks',
    period: 'permanent',
    price: 2500,
    priceUsdMinor: RANK_PRICES_USD_MINOR.vip,
    icon: '♛',
    color: '#3d9700',
    rank: 'vip',
    benefits: ['VIP badge', 'Rank profile theme', '200 MB uploads', '16 packs per bundle', '5 saved searches', '5 members\' picks a week', '5,000 API calls a day'],
  },
  {
    id: 'rank-vip-plus',
    name: 'VIP+',
    type: 'Ranks',
    period: 'permanent',
    price: null,
    priceUsdMinor: RANK_PRICES_USD_MINOR['vip+'],
    icon: '♕',
    color: '#27bd4e',
    rank: 'vip+',
    benefits: ['VIP+ badge', 'Rank profile theme', 'Profile name font', '250 MB uploads', '20 packs per bundle', '8 saved searches', '10 members\' picks a week', '10,000 API calls a day'],
  },
  {
    id: 'rank-mvp',
    name: 'MVP',
    type: 'Ranks',
    period: 'permanent',
    price: 5000,
    priceUsdMinor: RANK_PRICES_USD_MINOR.mvp,
    icon: '★',
    color: '#ff8500',
    rank: 'mvp',
    benefits: ['MVP badge', 'Rank profile theme', 'Name font and profile banner', '300 MB uploads', '30 packs per bundle', '10 saved searches', '15 members\' picks a week', '20,000 API calls a day'],
  },
  {
    id: 'rank-mvp-plus',
    name: 'MVP+',
    type: 'Ranks',
    period: 'permanent',
    price: null,
    priceUsdMinor: RANK_PRICES_USD_MINOR['mvp+'],
    icon: '✪',
    color: '#ff6a00',
    rank: 'mvp+',
    benefits: ['MVP+ badge', 'Name font and profile banner', '400 MB uploads', 'Up to 100 packs per bundle', '15 saved searches', '20 members\' picks a week', 'Up to 25 mod sync packs', '30,000 API calls a day'],
  },
  {
    id: 'rank-gold',
    name: 'Gold',
    type: 'Ranks',
    period: 'permanent',
    price: null,
    priceUsdMinor: RANK_PRICES_USD_MINOR.gold,
    icon: '♚',
    color: '#ffd84f',
    rank: 'gold',
    benefits: ['Gold badge', 'Seller rights for paid packs', '500 MB uploads', 'Up to 100 packs per bundle', '20 saved searches', '25 members\' picks a week', '50 mod sync packs', '40,000 API calls a day'],
  },
  {
    id: 'rank-gold-plus',
    name: 'Gold+',
    type: 'Ranks',
    period: 'permanent',
    price: null,
    priceUsdMinor: RANK_PRICES_USD_MINOR['gold+'],
    icon: '👑',
    color: '#ffc400',
    rank: 'gold+',
    benefits: ['Gold+ badge', 'Seller rights for paid packs', 'All profile themes, fonts and banners', '600 MB uploads', 'Up to 100 packs per bundle', 'Unlimited saved searches', '25 members\' picks a week', 'Unlimited mod sync packs', '50,000 API calls a day'],
  },
];

function getBuiltinItems() {
  return BUILTIN_SHOP_ITEMS.map((item) => ({ ...item }));
}

function getBuiltinItem(id) {
  const wanted = String(id || '').trim();
  if (!wanted) return null;
  return BUILTIN_SHOP_ITEMS.find((item) => item.id === wanted) || null;
}

function isBuiltinCosmetic(id) {
  const wanted = String(id || '').trim();
  return Boolean(wanted) && BUILTIN_SHOP_ITEMS.some((item) => item.cosmeticId === wanted);
}

// When a theme ships a full palette, this builds the site CSS variables from it.
function buildSitePalette(theme, accentHex) {
  const bg = theme.background || null;
  const surfaces = theme.surfaces || null;
  const accentRgb = bg && typeof bg.accentRgb === 'string' ? bg.accentRgb : '236,72,153';
  const softRgb = bg && typeof bg.softRgb === 'string' ? bg.softRgb : '255,228,240';
  return {
    accent: accentHex || theme.accent || '#ec4899',
    soft: theme.soft || '#fff4fa',
    surfaceTone: theme.surfaceTone || 'dark',
    background: {
      base: bg && typeof bg.base === 'string' ? bg.base : '#0b0b10',
      image: bg && typeof bg.image === 'string' && /^\/images\/themes\/[a-z0-9-]+\.(webp|png|jpe?g)$/.test(bg.image) ? bg.image : '',
      accentRgb,
      softRgb,
      radialStop: typeof bg && bg.radialStop === 'number' ? bg.radialStop : 0.38,
      linearAccentStop: typeof bg && bg.linearAccentStop === 'number' ? bg.linearAccentStop : 0.52,
      linearSoftStop: typeof bg && bg.linearSoftStop === 'number' ? bg.linearSoftStop : 0.20,
      linearBaseStop: typeof bg && bg.linearBaseStop === 'number' ? bg.linearBaseStop : 0.82,
    },
    surfaces: surfaces && typeof surfaces === 'object' ? surfaces : DEFAULT_SITE_PALETTE.surfaces,
  };
}

function buildFallbackSitePalette(accentRgb, softRgb) {
  const a = accentRgb || '236,72,153';
  const s = softRgb || '255,228,240';
  return {
    accent: '#ec4899',
    soft: '#fff4fa',
    surfaceTone: 'dark',
    background: {
      base: '#0b0b10',
      accentRgb: a,
      softRgb: s,
      radialStop: 0.38,
      linearAccentStop: 0.52,
      linearSoftStop: 0.20,
      linearBaseStop: 0.82,
    },
    surfaces: DEFAULT_SITE_PALETTE.surfaces,
  };
}

function hexToRgb(hex) {
  const value = hex.replace(/^#/, '');
  if (value.length === 3) {
    const r = parseInt(value[0] + value[0], 16);
    const g = parseInt(value[1] + value[1], 16);
    const b = parseInt(value[2] + value[2], 16);
    return `${r},${g},${b}`;
  }
  if (value.length === 6) {
    const r = parseInt(value.slice(0, 2), 16);
    const g = parseInt(value.slice(2, 4), 16);
    const b = parseInt(value.slice(4, 6), 16);
    return `${r},${g},${b}`;
  }
  return '236,72,153';
}

// One shared palette object so the layout, the API and the static profile page
// all render the same colours for a theme.
const DEFAULT_SITE_PALETTE = buildSitePalette({
  accent: '#ec4899',
  soft: '#fff4fa',
  background: {
    base: '#0b0b10',
    accentRgb: '236,72,153',
    softRgb: '255,228,240',
    radialStop: 0.38,
    linearAccentStop: 0.52,
    linearSoftStop: 0.20,
    linearBaseStop: 0.82,
  },
  surfaces: {
    buttonFill: 'rgba(236,72,153,0.12)',
    buttonBorder: 'rgba(236,72,153,0.45)',
    buttonText: '#f9a8d4',
    buttonFillHover: 'rgba(236,72,153,0.20)',
    buttonBorderHover: 'rgba(236,72,153,0.7)',
    card: 'rgba(15,14,22,0.86)',
    input: 'rgba(255,255,255,0.04)',
    inputBorder: 'rgba(255,255,255,0.10)',
    inputFocusBorder: 'rgba(236,72,153,0.6)',
    inputFocusRing: 'rgba(236,72,153,0.15)',
    mutedText: '#9ca3af',
    subtleLine: 'rgba(255,255,255,0.08)',
  },
});

// Custom cosmetic palette. A bought theme or custom cosmetic may ship its own
// palette; when it does, the site theme CSS reads that palette from
// <html data-theme="...">.
function defaultSitePalette() {
  return DEFAULT_SITE_PALETTE;
}

function sitePaletteForCosmetic(cosmetic) {
  const value = cosmetic && typeof cosmetic === 'object' ? cosmetic : null;
  if (!value) return defaultSitePalette();

  // A cosmetic resolved earlier already carries the full palette.
  if (value.palette && typeof value.palette === 'object' && value.palette.background && value.palette.surfaces) {
    return value.palette;
  }

  // A built-in theme or a shop item that ships a full palette.
  const theme = value.theme && typeof value.theme === 'object' ? value.theme : null;
  if (theme && typeof theme.background === 'object' && typeof theme.surfaces === 'object') {
    return buildSitePalette(theme, value.accent || value.color || null);
  }

  // Fall back to a built palette from the accent + soft colours.
  const accent = value.accent || value.color || null;
  // An 8-digit hex carries alpha; the gradient only needs the colour part.
  const rawSoft = String(value.soft || '');
  const soft = /^#[0-9a-f]{8}$/i.test(rawSoft) ? rawSoft.slice(0, 7) : rawSoft;
  if (accent && /^#[0-9a-f]{6}$/i.test(accent)) {
    const accentRgb = hexToRgb(accent);
    const softRgb = soft && /^#[0-9a-f]{6}$/i.test(soft) ? hexToRgb(soft) : null;
    return buildFallbackSitePalette(accentRgb, softRgb);
  }

  return defaultSitePalette();
}

function sitePaletteForShopItem(item) {
  if (!item || typeof item !== 'object') return defaultSitePalette();
  return sitePaletteForCosmetic(item);
}

function themePaletteForCss(palette) {
  const p = palette && typeof palette === 'object' ? palette : defaultSitePalette();
  const bg = p.background || DEFAULT_SITE_PALETTE.background;
  const surfaces = p.surfaces || DEFAULT_SITE_PALETTE.surfaces;
  return {
    accent: p.accent || '#ec4899',
    soft: p.soft || '#fff4fa',
    surfaceTone: p.surfaceTone || 'dark',
    '--accent': p.accent || '#ec4899',
    '--accent-rgb': bg.accentRgb || '236,72,153',
    '--soft-rgb': bg.softRgb || '255,228,240',
    '--bg-base': bg.base || '#0b0b10',
    '--bg-image': bg.image ? `url("${bg.image}")` : 'none',
    '--bg-radial-stop': bg.radialStop ?? 0.38,
    '--bg-linear-accent-stop': bg.linearAccentStop ?? 0.52,
    '--bg-linear-soft-stop': bg.linearSoftStop ?? 0.20,
    '--bg-linear-base-stop': bg.linearBaseStop ?? 0.82,
    '--btn-fill': surfaces.buttonFill || 'rgba(236,72,153,0.12)',
    '--btn-border': surfaces.buttonBorder || 'rgba(236,72,153,0.45)',
    '--btn-text': surfaces.buttonText || '#f9a8d4',
    '--btn-fill-hover': surfaces.buttonFillHover || 'rgba(236,72,153,0.20)',
    '--btn-border-hover': surfaces.buttonBorderHover || 'rgba(236,72,153,0.7)',
    '--card': surfaces.card || 'rgba(15,14,22,0.86)',
    '--input': surfaces.input || 'rgba(255,255,255,0.04)',
    '--input-border': surfaces.inputBorder || 'rgba(255,255,255,0.10)',
    '--input-focus-border': surfaces.inputFocusBorder || 'rgba(236,72,153,0.6)',
    '--input-focus-ring': surfaces.inputFocusRing || 'rgba(236,72,153,0.15)',
    '--muted': surfaces.mutedText || '#9ca3af',
    '--line': surfaces.subtleLine || 'rgba(255,255,255,0.08)',
  };
}

module.exports = {
  BUILTIN_SHOP_ITEMS,
  getBuiltinItem,
  getBuiltinItems,
  isBuiltinCosmetic,
  defaultSitePalette,
  sitePaletteForCosmetic,
  sitePaletteForShopItem,
  themePaletteForCss,
};
