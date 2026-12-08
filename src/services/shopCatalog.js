// The built-in shop catalogue. It used to live only inside shop.js, which meant
// the server had no idea what these items cost and POST /api/shop/purchase
// rejected every one of them with "Invalid item ID". The server is now the only
// place a price comes from; the browser just renders what it is told.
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
    id: 'lavender',
    name: 'Lavender Dream',
    type: 'Themes',
    period: 'monthly',
    price: 500,
    icon: '💜',
    color: '#d9c6f7',
    cosmeticId: 'lavender',
  },
  {
    id: 'sunset',
    name: 'Soft Sunset',
    type: 'Themes',
    period: 'monthly',
    price: 450,
    icon: '🌅',
    color: '#ffc69b',
    cosmeticId: 'sunset',
  },
  {
    id: 'starlight',
    name: 'Starlight',
    type: 'Themes',
    period: 'seasonal',
    price: 550,
    icon: '✨',
    color: '#e0f7ff',
    cosmeticId: 'starlight',
  },
  {
    id: 'sakura-classic',
    name: 'Sakura Classic',
    type: 'Themes',
    period: 'permanent',
    price: 150,
    icon: '🌸',
    color: '#ffd6e7',
    cosmeticId: 'sakura-classic',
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
    benefits: ['$1+ crypto donation', 'Donator badge'],
  },
  {
    id: 'rank-vip',
    name: 'VIP',
    type: 'Ranks',
    period: 'permanent',
    price: 2500,
    icon: '♛',
    color: '#3d9700',
    rank: 'vip',
    benefits: ['VIP badge', 'Exclusive profile styling'],
  },
  {
    id: 'rank-mvp',
    name: 'MVP',
    type: 'Ranks',
    period: 'permanent',
    price: 5000,
    icon: '★',
    color: '#ff8500',
    rank: 'mvp',
    benefits: ['MVP badge', 'Priority community perks'],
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

module.exports = {
  BUILTIN_SHOP_ITEMS,
  getBuiltinItem,
  getBuiltinItems,
  isBuiltinCosmetic,
};
