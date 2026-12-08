const { findShopCosmetic } = require('./shopCatalogService');

// The built-in appearance catalogue. Admin-created shop items are not listed
// here: they are resolved from the shopItems collection by their cosmeticId, so
// a custom item becomes equippable without a code change.
const COSMETICS = {
  'rose-crown': { group: 'avatarCosmetic', label: 'Rose Crown', icon: '🌹' },
  'moon-glasses': { group: 'avatarCosmetic', label: 'Moon Glasses', icon: '🌙' },
  'cloud-room': { group: 'profileBackground', label: 'Cloud Room', color: '#c7e8f5' },
  'sakura-garden': { group: 'profileBackground', label: 'Sakura Garden', color: '#f4c2d7' },
  lavender: { group: 'profileTheme', label: 'Lavender Dream', accent: '#7857e8', soft: '#f0edff' },
  sunset: { group: 'profileTheme', label: 'Soft Sunset', accent: '#c96b4c', soft: '#fff0e9' },
  starlight: { group: 'profileTheme', label: 'Starlight', accent: '#3389aa', soft: '#e9f8fc' },
  'sakura-classic': { group: 'profileTheme', label: 'Sakura Classic', accent: '#ec4899', soft: '#ffe4f0' },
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
  if (builtin) return { ...builtin, custom: false };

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
  resolveCosmetic,
};
