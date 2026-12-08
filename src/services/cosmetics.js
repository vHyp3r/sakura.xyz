// One appearance catalogue shared by the account API, the shop and the public
// profile page. A shop item links to an entry here through its cosmeticId, and
// each entry belongs to exactly one profile slot.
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

function getCosmetic(id) {
  return COSMETICS[String(id || '').trim()] || null;
}

// What the public profile renders: the three equipped pieces, or nothing when a
// slot is empty or holds something that is not a cosmetic.
function describeAppearance(account = {}) {
  const pick = (value, group) => {
    const cosmetic = getCosmetic(value);
    return cosmetic && cosmetic.group === group ? cosmetic : null;
  };

  return {
    avatar: pick(account.equippedCosmetic, 'avatarCosmetic'),
    background: pick(account.profileBackground, 'profileBackground'),
    theme: pick(account.profileTheme, 'profileTheme'),
  };
}

module.exports = {
  AVATAR_COSMETICS,
  COSMETICS,
  SLOT_GROUPS,
  describeAppearance,
  getCosmetic,
};
