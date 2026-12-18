const { ObjectId } = require('mongoose').Types;
const { getAccountConnection } = require('./accountStore');

const PERIODS = new Set(['daily', 'weekly', 'monthly', 'seasonal', 'permanent']);
const MAX_ITEMS = 100;

function normalizeItem(input) {
  const name = String(input.name || '').trim().slice(0, 80);
  const type = String(input.type || '').trim().slice(0, 50);
  const period = String(input.period || 'weekly').trim().toLowerCase();
  const price = input.price === null || input.price === '' ? null : Number(input.price);
  const benefits = Array.isArray(input.benefits)
    ? input.benefits.map((benefit) => String(benefit).trim().slice(0, 120)).filter(Boolean).slice(0, 8)
    : [];
  // Optional cosmeticId to link shop items to profile cosmetics
  const cosmeticId = input.cosmeticId ? String(input.cosmeticId).trim().slice(0, 50) : null;

  if (!name || !type) throw new Error('Item name and type are required.');
  if (!PERIODS.has(period)) throw new Error('That shop rotation period is not supported.');
  if (price !== null && (!Number.isInteger(price) || price < 0)) {
    throw new Error('Shop item price must be a whole number or empty.');
  }

  return {
    name,
    type,
    period,
    price,
    icon: String(input.icon || '✦').trim().slice(0, 8) || '✦',
    color: /^#[0-9a-f]{6}$/i.test(String(input.color || '')) ? input.color : '#f4c2d7',
    benefits,
    active: input.active !== false,
    rotationLimit: Math.min(20, Math.max(1, Number(input.rotationLimit) || 3)),
    cosmeticId,
  };
}

async function getCollection() {
  const collection = (await getAccountConnection()).db.collection('shopItems');
  await collection.createIndex({ active: 1, period: 1 });
  await collection.createIndex({ createdAt: -1 });
  await collection.createIndex({ cosmeticId: 1 });
  return collection;
}

// A cosmetic id must identify exactly one item, otherwise a custom cosmetic's
// slot (derived from the item type) would be ambiguous.
async function assertCosmeticIdAvailable(collection, cosmeticId, ignoreId = null) {
  if (!cosmeticId) return;
  const query = { cosmeticId };
  if (ignoreId) query._id = { $ne: new ObjectId(ignoreId) };
  const existing = await collection.findOne(query, { projection: { _id: 1 } });
  if (existing) throw new Error('That cosmetic id is already used by another shop item.');
}

// Custom cosmetics are shop items with a cosmeticId. The lookup deliberately
// ignores `active`, so deactivating an item does not strip it from the accounts
// that already bought it.
async function findShopCosmetic(cosmeticId) {
  const wanted = String(cosmeticId || '').trim();
  if (!wanted) return null;
  const collection = await getCollection();
  const projection = { projection: { name: 1, type: 1, icon: 1, color: 1 } };
  // `catalog-<ObjectId>` is the shop id of an admin item. Items created before
  // cosmetic ids were automatic stored none, so the document id answers too.
  if (wanted.startsWith('catalog-')) {
    const rawId = wanted.slice('catalog-'.length);
    if (ObjectId.isValid(rawId)) {
      const byId = await collection.findOne({ _id: new ObjectId(rawId) }, projection);
      if (byId) return byId;
    }
  }
  return collection.findOne({ cosmeticId: wanted }, projection);
}

// Every admin item gets a cosmetic id, so a bought item always reaches the
// locker. An explicit id from the admin form still wins.
function cosmeticIdFor(id, requested) {
  const value = String(requested || '').trim();
  return value || `catalog-${id}`;
}

function hash(value) {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result = Math.imul(result ^ value.charCodeAt(index), 16777619);
  }
  return result >>> 0;
}

// Shop rotation timezone - configurable via SHOP_TIMEZONE env var (default: America/New_York)
// IMPORTANT: All servers in a cluster MUST use the same timezone for consistent shop rotations
const SHOP_TIMEZONE = process.env.SHOP_TIMEZONE || 'America/New_York';

function periodKey(period, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: SHOP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now).map((part) => [part.type, part.value]));
  if (period === 'daily') return `${parts.year}-${parts.month}-${parts.day}`;
  if (period === 'monthly') return `${parts.year}-${parts.month}`;
  if (period === 'seasonal') {
    // Seasons, not months: the seasonal shelf used to turn over every month.
    const month = Number(parts.month);
    const season = month === 12 || month <= 2
      ? 'winter'
      : month <= 5
        ? 'spring'
        : month <= 8
          ? 'summer'
          : 'autumn';
    return `${parts.year}-${season}`;
  }
  if (period === 'weekly') {
    const date = new Date(`${parts.year}-${parts.month}-${parts.day}T12:00:00Z`);
    return `${parts.year}-W${String(Math.ceil((((date - new Date(Date.UTC(date.getUTCFullYear(), 0, 1))) / 86400000) + date.getUTCDay() + 1) / 7)).padStart(2, '0')}`;
  }
  return 'permanent';
}

function publicItem(item) {
  return {
    id: `catalog-${item._id.toString()}`,
    name: item.name,
    type: item.type,
    period: item.period,
    price: item.price,
    icon: item.icon,
    color: item.color,
    benefits: item.benefits,
    cosmeticId: item.cosmeticId,
  };
}

async function listShopItems({ activeOnly = false, limit = MAX_ITEMS } = {}) {
  const collection = await getCollection();
  const query = activeOnly ? { active: true } : {};
  const documents = await collection.find(query).sort({ createdAt: -1 }).limit(Math.min(MAX_ITEMS, Math.max(1, Number(limit) || MAX_ITEMS))).toArray();
  return documents.map((item) => ({ ...item, id: item._id.toString() }));
}

// Only admin-created items rotate; the built-in catalogue is always on the
// shelf (it is merged in by GET /api/shop/catalog).
async function getRotatedShopItems() {
  const items = await listShopItems({ activeOnly: true });
  const grouped = new Map();
  items.forEach((item) => {
    if (!grouped.has(item.period)) grouped.set(item.period, []);
    grouped.get(item.period).push(item);
  });
  return [...grouped.entries()].flatMap(([period, periodItems]) => {
    const seed = `${period}:${periodKey(period)}`;
    const limit = Math.min(periodItems.length, Math.max(...periodItems.map((item) => item.rotationLimit || 3)));
    return periodItems
      .sort((left, right) => hash(`${seed}:${left._id}`) - hash(`${seed}:${right._id}`))
      .slice(0, limit)
      .map(publicItem);
  });
}

// Purchase lookup: only an active item can be bought, and the caller must use
// the stored price rather than whatever the browser sent.
async function getActiveShopItem(id) {
  if (!ObjectId.isValid(id)) return null;
  const collection = await getCollection();
  return collection.findOne({ _id: new ObjectId(id), active: true });
}

async function createShopItem(input) {
  const collection = await getCollection();
  const _id = new ObjectId();
  const item = normalizeItem({ ...input, cosmeticId: cosmeticIdFor(_id, input.cosmeticId) });
  await assertCosmeticIdAvailable(collection, item.cosmeticId);
  await collection.insertOne({ _id, ...item, createdAt: new Date(), updatedAt: new Date() });
  return { ...item, id: _id.toString() };
}

async function updateShopItem(id, input) {
  if (!ObjectId.isValid(id)) throw new Error('Shop item not found.');
  const collection = await getCollection();
  const existing = await collection.findOne({ _id: new ObjectId(id) });
  if (!existing) throw new Error('Shop item not found.');
  // A partial update, such as an active toggle, keeps the rest of the item.
  const merged = {
    name: existing.name,
    type: existing.type,
    period: existing.period,
    price: existing.price,
    icon: existing.icon,
    color: existing.color,
    benefits: existing.benefits,
    active: existing.active,
    rotationLimit: existing.rotationLimit,
    cosmeticId: existing.cosmeticId || null,
    ...input,
  };
  const item = normalizeItem({ ...merged, cosmeticId: cosmeticIdFor(id, merged.cosmeticId) });
  await assertCosmeticIdAvailable(collection, item.cosmeticId, id);
  const result = await collection.findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { ...item, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!result) throw new Error('Shop item not found.');
  const updated = result.value || result;
  return { ...updated, id: updated._id.toString() };
}

async function deleteShopItem(id) {
  if (!ObjectId.isValid(id)) return false;
  const result = await (await getCollection()).deleteOne({ _id: new ObjectId(id) });
  return result.deletedCount === 1;
}

module.exports = {
  createShopItem,
  deleteShopItem,
  findShopCosmetic,
  getActiveShopItem,
  getRotatedShopItems,
  listShopItems,
  updateShopItem,
};
