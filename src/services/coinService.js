const mongoose = require('mongoose');
const { getDataStoreStatus } = require('./dataStore');

const COLLECTION_NAME = 'userBalances';
const DEFAULT_BALANCE = 1200;
const DAILY_CLAIM_AMOUNT = 400;
const DAILY_CLAIM_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const DEFAULT_COOLDOWN_SECONDS = 300;

let balancesIndexReady = null;

function getCooldownMs() {
  const seconds = Number(process.env.ADMIN_COIN_UPDATE_COOLDOWN_SECONDS);
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_COOLDOWN_SECONDS) * 1000;
}

const { normalizeUsername } = require('./shopHelpers');

async function getBalancesCollection() {
  const status = await getDataStoreStatus();
  if (!status.connected) throw new Error(status.message);
  const collection = mongoose.connection.db.collection(COLLECTION_NAME);
  // Ensure unique index on username (created once)
  if (!balancesIndexReady) {
    balancesIndexReady = collection.createIndex({ username: 1 }, { unique: true }).catch((error) => {
      // Do not cache a rejection forever: allow the next request to retry.
      balancesIndexReady = null;
      throw error;
    });
  }
  await balancesIndexReady;
  return collection;
}

// Every account starts with the advertised balance. The record used to be
// created only by an admin, so a new account showed 1200 coins in the browser
// while the server had nothing and every purchase failed. Reading a balance now
// creates the starting record exactly once.
async function ensureBalance(username) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername) return null;

  const collection = await getBalancesCollection();
  const existing = await collection.findOne({ username: normalizedUsername });
  if (existing) return existing;

  try {
    await collection.insertOne({
      username: normalizedUsername,
      balance: DEFAULT_BALANCE,
      updatedAt: new Date(),
      updatedBy: 'signup',
    });
  } catch (error) {
    // A concurrent first read may have created it; anything else is real.
    if (error.code !== 11000) throw error;
  }

  return collection.findOne({ username: normalizedUsername });
}

async function getBalance(username) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername) return null;

  const status = await getDataStoreStatus();
  if (!status.connected) return null;

  const record = await ensureBalance(normalizedUsername);
  if (!record) return null;

  return {
    username: record.username,
    balance: record.balance,
    updatedAt: record.updatedAt,
    nextDailyClaimAt: record.lastDailyClaimAt
      ? new Date(new Date(record.lastDailyClaimAt).getTime() + DAILY_CLAIM_COOLDOWN_MS).toISOString()
      : null,
  };
}

async function setBalance(username, balance, updatedBy) {
  const normalizedUsername = normalizeUsername(username);
  const numericBalance = Number(balance);

  if (!normalizedUsername) throw new Error('A username is required.');
  if (!Number.isInteger(numericBalance) || numericBalance < 0 || numericBalance > 1000000000) {
    throw new Error('Balance must be a whole number between 0 and 1,000,000,000.');
  }

  const collection = await getBalancesCollection();
  const now = new Date();
  const cooldownMs = getCooldownMs();
  const cooldownCutoff = new Date(now.getTime() - cooldownMs);

  // Try atomic update: only update if document doesn't exist OR cooldown has passed
  // Use upsert with $setOnInsert for new documents, $set for existing
  try {
    const result = await collection.findOneAndUpdate(
      {
        username: normalizedUsername,
        $or: [
          { updatedAt: { $exists: false } },
          { updatedAt: { $lt: cooldownCutoff } }
        ]
      },
      [
        // Use aggregation pipeline for atomic conditional update
        {
          $set: {
            username: normalizedUsername,
            balance: numericBalance,
            updatedAt: now,
            updatedBy: normalizeUsername(updatedBy)
          }
        }
      ],
      { returnDocument: 'after', upsert: true }
    );

    if (!result) {
      // Check if record exists to give proper cooldown error
      const existing = await collection.findOne({ username: normalizedUsername });
      if (existing) {
        const error = new Error('This user balance was updated recently.');
        error.code = 'COOLDOWN';
        error.retryAfterSeconds = Math.ceil((new Date(existing.updatedAt).getTime() + cooldownMs - now.getTime()) / 1000);
        throw error;
      }
      throw new Error('Failed to update balance.');
    }

    return { username: normalizedUsername, balance: numericBalance, updatedAt: now.toISOString() };
  } catch (error) {
    // Handle duplicate key error from concurrent upserts
    if (error.code === 11000) {
      // Another request created the document, retry once
      const retry = await collection.findOneAndUpdate(
        {
          username: normalizedUsername,
          updatedAt: { $lt: cooldownCutoff }
        },
        [
          { $set: { balance: numericBalance, updatedAt: now, updatedBy: normalizeUsername(updatedBy) } }
        ],
        { returnDocument: 'after' }
      );
      if (!retry) {
        const existing = await collection.findOne({ username: normalizedUsername });
        const error2 = new Error('This user balance was updated recently.');
        error2.code = 'COOLDOWN';
        error2.retryAfterSeconds = Math.ceil((new Date(existing.updatedAt).getTime() + cooldownMs - now.getTime()) / 1000);
        throw error2;
      }
      return { username: normalizedUsername, balance: numericBalance, updatedAt: now.toISOString() };
    }
    throw error;
  }
}

// A rank is only applied after the coins are taken, so the charge and a marker
// for it are written in one atomic update. The marker also means only one
// purchase can be in flight per account. If the process stops before the rank is
// applied, the next purchase attempt refunds the marker instead of the server
// forgetting the money.
async function reserveRankPurchase(username, rank, price) {
  const normalizedUsername = normalizeUsername(username);
  const numericPrice = Number(price);
  if (!normalizedUsername || !Number.isInteger(numericPrice) || numericPrice < 1) {
    throw new Error('A valid coin amount is required.');
  }

  await ensureBalance(normalizedUsername);
  const collection = await getBalancesCollection();
  const now = new Date();
  const result = await collection.findOneAndUpdate(
    { username: normalizedUsername, balance: { $gte: numericPrice }, pendingRank: { $exists: false } },
    {
      $inc: { balance: -numericPrice },
      $set: {
        pendingRank: String(rank),
        pendingRankPrice: numericPrice,
        pendingRankAt: now,
        updatedAt: now,
        updatedBy: 'rank-shop',
      },
    },
    { returnDocument: 'after' }
  );
  const updated = result ? (result.value || result) : null;
  if (updated) return { ok: true, balance: updated.balance };

  const current = await collection.findOne({ username: normalizedUsername });
  if (!current) throw new Error('Your coin balance could not be loaded.');
  if (current.pendingRank) return { ok: false, reason: 'pending', balance: current.balance };
  return { ok: false, reason: 'funds', balance: current.balance };
}

async function getPendingRankPurchase(username) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername) return null;
  const record = await (await getBalancesCollection()).findOne(
    { username: normalizedUsername, pendingRank: { $exists: true } },
    { projection: { pendingRank: 1, pendingRankPrice: 1 } }
  );
  return record ? { rank: String(record.pendingRank), price: Number(record.pendingRankPrice) || 0 } : null;
}

// Gives back exactly what the marker took, using the stored price, and clears it
// in the same atomic update so two refunds cannot both pay out.
async function refundPendingRankPurchase(username) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername) return null;
  const result = await (await getBalancesCollection()).findOneAndUpdate(
    { username: normalizedUsername, pendingRank: { $exists: true } },
    [
      { $set: { balance: { $add: ['$balance', '$pendingRankPrice'] }, updatedAt: new Date(), updatedBy: 'rank-refund' } },
      { $unset: ['pendingRank', 'pendingRankPrice', 'pendingRankAt'] },
    ],
    { returnDocument: 'after' }
  );
  return result ? (result.value || result) : null;
}

async function clearPendingRankPurchase(username) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername) return;
  await (await getBalancesCollection()).updateOne(
    { username: normalizedUsername, pendingRank: { $exists: true } },
    { $unset: { pendingRank: '', pendingRankPrice: '', pendingRankAt: '' }, $set: { updatedAt: new Date() } }
  );
}

async function spendCoins(username, amount) {
  const normalizedUsername = normalizeUsername(username);
  const numericAmount = Number(amount);
  if (!normalizedUsername || !Number.isInteger(numericAmount) || numericAmount < 1) {
    throw new Error('A valid coin amount is required.');
  }
  const status = await getDataStoreStatus();
  if (!status.connected) throw new Error(status.message);
  await ensureBalance(normalizedUsername);
  const result = await mongoose.connection.db.collection(COLLECTION_NAME).findOneAndUpdate(
    { username: normalizedUsername, balance: { $gte: numericAmount } },
    { $inc: { balance: -numericAmount }, $set: { updatedAt: new Date(), updatedBy: 'rank-shop' } },
    { returnDocument: 'after' }
  );
  if (!result) throw new Error('You do not have enough Sakura coins.');
  return result;
}

// Used to undo a spend when the thing it paid for could not be delivered.
async function creditCoins(username, amount) {
  const normalizedUsername = normalizeUsername(username);
  const numericAmount = Number(amount);

  if (!normalizedUsername || !Number.isInteger(numericAmount) || numericAmount < 1) {
    throw new Error('A valid coin amount is required.');
  }

  const status = await getDataStoreStatus();
  if (!status.connected) throw new Error(status.message);

  await getBalancesCollection();
  return mongoose.connection.db.collection(COLLECTION_NAME).findOneAndUpdate(
    { username: normalizedUsername },
    { $inc: { balance: numericAmount }, $set: { updatedAt: new Date(), updatedBy: 'refund' } },
    { returnDocument: 'after' }
  );
}

// The daily reward used to be a localStorage number that the next /api/coins
// read overwrote. It is a real, once-per-24-hours credit now.
async function claimDailyCoins(username) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername) throw new Error('An account is required to claim coins.');

  const status = await getDataStoreStatus();
  if (!status.connected) throw new Error(status.message);

  await ensureBalance(normalizedUsername);
  const collection = await getBalancesCollection();
  const now = new Date();
  const cutoff = new Date(now.getTime() - DAILY_CLAIM_COOLDOWN_MS);

  const result = await collection.findOneAndUpdate(
    {
      username: normalizedUsername,
      $or: [
        { lastDailyClaimAt: { $exists: false } },
        { lastDailyClaimAt: { $lte: cutoff } },
      ],
    },
    {
      $inc: { balance: DAILY_CLAIM_AMOUNT },
      $set: { lastDailyClaimAt: now, updatedAt: now, updatedBy: 'daily-claim' },
    },
    { returnDocument: 'after' }
  );

  const record = result && result.value !== undefined ? result.value : result;
  if (!record) {
    const existing = await collection.findOne({ username: normalizedUsername });
    const claimedAt = existing && existing.lastDailyClaimAt
      ? new Date(existing.lastDailyClaimAt).getTime()
      : now.getTime();
    const error = new Error("You already claimed today's coins.");
    error.code = 'CLAIM_COOLDOWN';
    error.retryAfterSeconds = Math.max(
      0,
      Math.ceil((claimedAt + DAILY_CLAIM_COOLDOWN_MS - now.getTime()) / 1000)
    );
    throw error;
  }

  return {
    amount: DAILY_CLAIM_AMOUNT,
    balance: record.balance,
    nextClaimAt: new Date(now.getTime() + DAILY_CLAIM_COOLDOWN_MS).toISOString(),
  };
}

async function listBalances(limit = 50) {
  const status = await getDataStoreStatus();
  if (!status.connected) throw new Error(status.message);

  const records = await mongoose.connection.db.collection(COLLECTION_NAME)
    .find({}, { projection: { _id: 0, username: 1, balance: 1, updatedAt: 1, updatedBy: 1 } })
    .sort({ updatedAt: -1 })
    .limit(Math.min(Number(limit) || 50, 100))
    .toArray();

  return records;
}

// Runs the whole rank purchase money flow around a caller-supplied `apply`
// step. The caller does the account/key work in `apply` and returns a truthy
// value on success; returning falsy or throwing triggers a refund. Returns
// { ok, reason?, balance?, applied? }.
async function runRankPurchase({ username, rank, price, apply }) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername || !rank || !Number.isInteger(Number(price)) || Number(price) < 1) {
    throw new Error('A valid rank and coin amount are required.');
  }
  const numericPrice = Number(price);

  const reservation = await reserveRankPurchase(normalizedUsername, rank, numericPrice);
  if (!reservation.ok) {
    return { ok: false, reason: reservation.reason, balance: reservation.balance };
  }

  let applied;
  try {
    applied = await apply();
  } catch (error) {
    await refundPendingRankPurchase(normalizedUsername).catch(() => {});
    throw error;
  }
  if (!applied) {
    await refundPendingRankPurchase(normalizedUsername).catch(() => {});
    return { ok: false, reason: 'conflict', balance: reservation.balance };
  }

  await clearPendingRankPurchase(normalizedUsername).catch(() => {});
  return { ok: true, balance: reservation.balance, applied };
}

module.exports = {
  DAILY_CLAIM_AMOUNT,
  DEFAULT_BALANCE,
  claimDailyCoins,
  clearPendingRankPurchase,
  creditCoins,
  ensureBalance,
  getBalance,
  getCooldownMs,
  getPendingRankPurchase,
  listBalances,
  refundPendingRankPurchase,
  reserveRankPurchase,
  runRankPurchase,
  setBalance,
  spendCoins,
};
