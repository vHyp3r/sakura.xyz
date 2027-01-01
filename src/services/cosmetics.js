const { findShopCosmetic } = require('./shopCatalogService');
const { getBuiltinItem, sitePaletteForCosmetic } = require('./shopCatalog');

// The built-in appearance catalogue. Admin-created shop items are not listed
// here: they are resolved from the shopItems collection by their cosmeticId, so
// a custom item becomes equippable without a code change.
const COSMETICS = {
  'rose-crown': { group: 'avatarCosmetic', label: 'Rose Crown', icon: '🌹' },
  'moon-glasses': { group: 'avatarCosmetic', label: 'Moon Glasses', icon: '🌙' },
  'cloud-room': { group: 'profileBackground', label: 'Cloud Room', color: '#c7e8f5' },
  'sakura-garden': { group: 'profileBackground', label: 'Sakura Garden', color: '#f4c2d7' },
  'mint-burst': { group: 'profileTheme', label: 'Mint Burst', accent: '#00ff2a', soft: '#bfffca' },
  'ocean-blue': { group: 'profileTheme', label: 'Ocean Blue', accent: '#3059fd', soft: '#cbd6fe' },
  'violet-haze': { group: 'profileTheme', label: 'Violet Haze', accent: '#d765e6', soft: '#f5d8f9' },
  'coral-red': { group: 'profileTheme', label: 'Coral Red', accent: '#e66565', soft: '#f9d8d8' },
  'amber-sun': { group: 'profileTheme', label: 'Amber Sun', accent: '#fdb230', soft: '#feeccb' },
  'blush-pink': { group: 'profileTheme', label: 'Blush Pink', accent: '#ffd1ec', soft: '#fff4fa' },
  'lemon-drop': { group: 'profileTheme', label: 'Electric Shine', accent: '#ffe042', soft: '#fff7d0' },
  'snow-white': { group: 'profileTheme', label: 'Snow White', accent: '#ffffff', soft: '#f2f2f2' },
  'rank-blossom': { group: 'profileTheme', label: 'Rank Blossom', accent: '#ff4f9a', soft: '#ffd1e8', rankTheme: true },
};

// Which account field holds which kind of cosmetic.
const SLOT_GROUPS = {
  equippedCosmetic: 'avatarCosmetic',
  profileBackground: 'profileBackground',
  profileTheme: 'profileTheme',
};

const AVATAR_COSMETICS = {};
Object.entries(COSMETICS).forEach(([id, cosmetic]) => {
  if (cosmetic.group === 'avatarCosmetic') {
    AVATAR_COSMETICS[id] = { label: cosmetic.label, emoji: cosmetic.icon };
  }
});

// An admin-created item only has a free-text type, so the slot is inferred from
// that text. Anything unrecognised is not equippable rather than guessed.
function groupForType(type) {
  const value = String(type || '').trim().toLowerCase();
  if (!value) return null;
  if (value.includes('avatar') || value.includes('cosmetic')) return 'avatarCosmetic';
  if (value.includes('background') || value.includes('cover') || value.includes('banner')) return 'profileBackground';
  if (value.includes('theme') || value.includes('style')) return 'profileTheme';
  return null;
}

function getCosmetic(id) {
  return COSMETICS[String(id || '').trim()] || null;
}

// Built-in profile themes a rank can unlock without a shop purchase. Shop
// purchases and admin-created themes are checked separately.
function profileThemeOptions() {
  return Object.entries(COSMETICS)
    .filter(([, cosmetic]) => cosmetic.group === 'profileTheme')
    .map(([id, cosmetic]) => ({
      id,
      label: cosmetic.label,
      accent: cosmetic.accent,
      soft: cosmetic.soft,
      rankTheme: Boolean(cosmetic.rankTheme),
    }));
}

function describeShopItem(document) {
  const group = groupForType(document.type);
  if (!group) return null;

  const color = /^#[0-9a-f]{6}$/i.test(String(document.color || '')) ? document.color : '#f4c2d7';
  const cosmetic = {
    group,
    label: String(document.name || 'Custom cosmetic').slice(0, 80),
    icon: String(document.icon || '✦').slice(0, 8),
    color,
    custom: true,
  };
  if (group === 'profileTheme') {
    cosmetic.accent = color;
    // A translucent tint of the same colour, so a custom theme has both tones.
    cosmetic.soft = `${color}1a`;
    // Every theme carries the full site palette (background, buttons, surfaces).
    cosmetic.palette = sitePaletteForCosmetic(cosmetic);
  }
  return cosmetic;
}

// Built-in ids come from the map above; anything else is looked up among shop
// items. Returns null when the id is unknown, so a deleted item simply stops
// styling the page instead of breaking it.
async function resolveCosmetic(id) {
  const value = String(id || '').trim();
  if (!value) return null;

  const builtin = getCosmetic(value);
  if (builtin) {
    const resolved = { ...builtin, custom: false };
    if (resolved.group === 'profileTheme') {
      const item = getBuiltinItem(value);
      resolved.palette = sitePaletteForCosmetic(
        item && item.theme ? { accent: resolved.accent, soft: resolved.soft, theme: item.theme } : resolved
      );
    }
    return resolved;
  }

  const document = await findShopCosmetic(value);
  return document ? describeShopItem(document) : null;
}

async function describeAppearance(account = {}) {
  const pick = async (value, group) => {
    const cosmetic = await resolveCosmetic(value);
    return cosmetic && cosmetic.group === group ? cosmetic : null;
  };

  return {
    avatar: await pick(account.equippedCosmetic, 'avatarCosmetic'),
    background: await pick(account.profileBackground, 'profileBackground'),
    theme: await pick(account.profileTheme, 'profileTheme'),
  };
}

module.exports = {
  AVATAR_COSMETICS,
  COSMETICS,
  SLOT_GROUPS,
  describeAppearance,
  getCosmetic,
  groupForType,
  profileThemeOptions,
  resolveCosmetic,
};
