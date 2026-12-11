const { getAccountConnection } = require('./accountStore');
const { normalizeUsername } = require('./shopHelpers');
const { spendCoins, creditCoins } = require('./coinService');

let purchasesIndexReady = null;

// Purchases written before the catalogue moved server-side stored the bare
// ObjectId for admin items; the shop addresses those as catalog-<id> now, so
// both spellings have to resolve to the same entitlement.
function normalizeItemId(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.startsWith('catalog-')) return raw;
  return /^[a-f0-9]{24}$/i.test(raw) ? `catalog-${raw}` : raw;
}

// One entitlement per account and item, so a double purchase cannot charge twice.
async function getPurchasesCollection() {
  const connection = await getAccountConnection();
  const collection = connection.db.collection('userPurchases');
  if (!purchasesIndexReady) {
    purchasesIndexReady = collection
      .createIndex({ username: 1, itemId: 1 }, { unique: true })
      .catch((error) => {
        // Do not cache a rejection forever: allow the next request to retry.
        purchasesIndexReady = null;
        throw error;
      });
  }
  await purchasesIndexReady;
  return collection;
}

async function listPurchases(username) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername) return [];
  const collection = await getPurchasesCollection();
  const records = await collection.find({ username: normalizedUsername }).sort({ purchasedAt: -1 }).toArray();
  return records.map((record) => ({ ...record, itemId: normalizeItemId(record.itemId) }));
}

async function hasPurchase(username, itemId) {
  const normalizedUsername = normalizeUsername(username);
  const wantedItem = String(itemId || '').trim();
  if (!normalizedUsername || !wantedItem) return false;

  const normalized = normalizeItemId(wantedItem);
  const candidates = [normalized];
  if (normalized.startsWith('catalog-')) candidates.push(normalized.slice('catalog-'.length));

  const collection = await getPurchasesCollection();
  return Boolean(await collection.findOne({ username: normalizedUsername, itemId: { $in: candidates } }));
}

// Equipping a cosmetic is allowed only for something the account actually bought.
async function hasCosmetic(username, cosmeticId) {
  const normalizedUsername = normalizeUsername(username);
  const wantedCosmetic = String(cosmeticId || '').trim();
  if (!normalizedUsername || !wantedCosmetic) return false;
  const collection = await getPurchasesCollection();
  // Purchases written before cosmetic ids were automatic have no cosmeticId,
  // so the item id counts as ownership too.
  const normalized = normalizeItemId(wantedCosmetic);
  const candidates = [...new Set([wantedCosmetic, normalized])];
  if (normalized.startsWith('catalog-')) candidates.push(normalized.slice('catalog-'.length));
  return Boolean(await collection.findOne({
    username: normalizedUsername,
    $or: [{ cosmeticId: { $in: candidates } }, { itemId: { $in: candidates } }],
  }));
}

async function recordPurchase({ username, itemId, cosmeticId = null, name = '', price = 0 }) {
  const collection = await getPurchasesCollection();
  return collection.insertOne({
    username: normalizeUsername(username),
    itemId: normalizeItemId(itemId),
    cosmeticId: cosmeticId || null,
    name: String(name || ''),
    price: Number(price) || 0,
    purchasedAt: new Date(),
  });
}

// One place for the whole purchase flow, so a spend and its entitlement stay
// together. Returns { ok, balance, cosmeticId, itemId, itemName } on success,
// or { ok: false, reason: 'owned' } when the account already owns the item.
// spendCoins throws when there are not enough coins; that error propagates.
async function purchaseItem(username, item) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername || !item) throw new Error('A username and an item are required.');

  if (await hasPurchase(normalizedUsername, item.itemId)) {
    return { ok: false, reason: 'owned' };
  }

  const balance = await spendCoins(normalizedUsername, item.price);

  try {
    await recordPurchase({
      username: normalizedUsername,
      itemId: item.itemId,
      cosmeticId: item.cosmeticId || null,
      name: item.name,
      price: item.price,
    });
  } catch (error) {
    // Never keep the coins when the entitlement could not be written.
    await creditCoins(normalizedUsername, item.price).catch(() => {});
    if (error && error.code === 11000) {
      return { ok: false, reason: 'owned' };
    }
    throw error;
  }

  return {
    ok: true,
    balance: balance.balance,
    cosmeticId: item.cosmeticId || null,
    itemId: item.itemId,
    itemName: item.name,
  };
}

module.exports = {
  getPurchasesCollection,
  hasCosmetic,
  hasPurchase,
  listPurchases,
  normalizeItemId,
  purchaseItem,
  recordPurchase,
};
