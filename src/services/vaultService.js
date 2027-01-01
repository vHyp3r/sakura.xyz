// Members' vault: weekly claim picks on packs with access: "members".
// vaultAccess in TIER_LIMITS decides which plans can claim. Claims are
// permanent and count against the plan's weekly pick limit (Monday 00:00 UTC
// to the next Monday 00:00 UTC).

const mongoose = require('mongoose');
const Pack = require('../../models/Pack');
const { getAccountConnection } = require('./accountStore');
const { limitsFor, planFor, planLabel, packAccessType } = require('./entitlements');

let indexesPromise = null;

function httpError(message, status = 400, code = '') {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

async function ensureIndexes() {
  const connection = await getAccountConnection();
  if (!indexesPromise) {
    indexesPromise = Promise.all([
      connection.db.collection('memberClaims').createIndex({ accountId: 1, packId: 1 }, { unique: true }),
      connection.db.collection('memberClaims').createIndex({ accountId: 1, weekKey: 1 }),
      connection.db.collection('vaultWeeklyCounters').createIndex({ accountId: 1, weekKey: 1 }, { unique: true }),
    ]).catch((error) => {
      indexesPromise = null;
      throw error;
    });
  }
  await indexesPromise;
}

async function claimsCollection() {
  await ensureIndexes();
  const connection = await getAccountConnection();
  return connection.db.collection('memberClaims');
}

async function countersCollection() {
  await ensureIndexes();
  const connection = await getAccountConnection();
  return connection.db.collection('vaultWeeklyCounters');
}

// The Monday 00:00 UTC date that starts the week for the given time, as
// YYYY-MM-DD. Monday 00:00:00 UTC belongs to the week that starts then.
function weekKey(date = new Date()) {
  const current = date instanceof Date ? new Date(date.getTime()) : new Date(date);
  const utc = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate()));
  const day = utc.getUTCDay() || 7; // Sunday is 7, so Monday is 1.
  utc.setUTCDate(utc.getUTCDate() - (day - 1));
  return utc.toISOString().slice(0, 10);
}

function accountKey(accountOrId) {
  if (!accountOrId) return '';
  if (typeof accountOrId === 'string') return accountOrId;
  if (accountOrId._id) return String(accountOrId._id);
  if (accountOrId.accountId) return String(accountOrId.accountId);
  return '';
}

async function getClaimedPackIds(accountOrId) {
  const accountId = accountKey(accountOrId);
  if (!accountId) return [];
  const claims = await claimsCollection();
  const rows = await claims.find({ accountId }).project({ packId: 1 }).toArray();
  return rows.map((row) => String(row.packId));
}

async function listVaultPacks(limit = 80) {
  const count = Math.max(1, Math.min(Number.parseInt(limit, 10) || 80, 200));
  return Pack.find({ status: { $in: ['approved', null] }, access: 'members' })
    .select('-ratings')
    .sort({ createdAt: -1 })
    .limit(count)
    .lean();
}

async function getVaultSummary(account, now = new Date()) {
  if (!account) {
    return {
      signedIn: false,
      plan: 'member',
      planLabel: planLabel('member'),
      vaultAccess: false,
      limit: 0,
      used: 0,
      remaining: 0,
      weekKey: weekKey(now),
      claims: [],
      claimPackIds: [],
    };
  }
  const accountId = accountKey(account);
  const plan = planFor(account);
  const limits = limitsFor(plan);
  const vaultAccess = Boolean(limits.vaultAccess);
  const limit = vaultAccess ? (limits.memberPicksPerWeek || 0) : 0;
  const week = weekKey(now);
  const claims = await claimsCollection();
  const [used, rows] = await Promise.all([
    claims.countDocuments({ accountId, weekKey: week }),
    claims.find({ accountId }).sort({ claimedAt: -1 }).toArray(),
  ]);
  return {
    signedIn: true,
    plan,
    planLabel: planLabel(plan),
    vaultAccess,
    limit,
    used,
    remaining: Math.max(0, limit - used),
    weekKey: week,
    claims: rows.map((row) => ({ ...row, _id: String(row._id), packId: String(row.packId) })),
    claimPackIds: rows.map((row) => String(row.packId)),
  };
}

async function decrementWeekCounter(counters, key) {
  await counters.updateOne(
    { ...key, count: { $gt: 0 } },
    { $inc: { count: -1 } },
  ).catch(() => {});
}

// Claim one members' pack. Returns { claimed, already, limit, used, remaining }.
async function claimPack(account, packId, options = {}) {
  if (!account) throw httpError('Sign in to claim members\' packs.', 401, 'login_required');
  const now = options.now instanceof Date ? options.now : new Date();
  const accountId = accountKey(account);
  const plan = planFor(account);
  const limits = limitsFor(plan);
  const limit = limits.memberPicksPerWeek || 0;
  if (!limits.vaultAccess || limit <= 0) {
    throw httpError("Members' vault picks are for VIP+ and higher ranks. See the shop to unlock them.", 403, 'plan_required');
  }
  const validId = mongoose.isValidObjectId(packId);
  const pack = validId ? await Pack.findById(packId).select('_id uploaderId uploader status access').lean() : null;
  const status = pack ? (pack.status || 'approved') : '';
  if (!pack || !['approved', null].includes(status)) {
    throw httpError('Pack not found.', 404, 'not_found');
  }
  if (packAccessType(pack) !== 'members') {
    throw httpError('That pack is not in the Members\' vault.', 400, 'not_members_pack');
  }
  if (pack.uploaderId && String(pack.uploaderId) === String(accountId)) {
    throw httpError('You already own this pack.', 400, 'own_pack');
  }

  const claims = await claimsCollection();
  const packKey = String(pack._id);
  const existing = await claims.findOne({ accountId, packId: packKey });
  if (existing) {
    const week = weekKey(now);
    const used = await claims.countDocuments({ accountId, weekKey: week });
    return {
      claimed: true,
      already: true,
      limit,
      used,
      remaining: Math.max(0, limit - used),
    };
  }

  const week = weekKey(now);
  const counters = await countersCollection();
  const counterKey = { accountId, weekKey: week };
  let counter;
  try {
    counter = await counters.findOneAndUpdate(
      counterKey,
      { $inc: { count: 1 } },
      { upsert: true, returnDocument: 'after' },
    );
  } catch (error) {
    if (error && error.code === 11000) {
      counter = await counters.findOneAndUpdate(
        counterKey,
        { $inc: { count: 1 } },
        { returnDocument: 'after' },
      );
    } else {
      throw error;
    }
  }
  const count = counter ? Number(counter.count !== undefined ? counter.count : (counter.value && counter.value.count)) : 1;
  if (!Number.isFinite(count) || count > limit) {
    await decrementWeekCounter(counters, counterKey);
    throw httpError(`Your plan allows ${limit} members' pick${limit === 1 ? '' : 's'} each week. Try again next week or upgrade.`, 403, 'weekly_limit');
  }

  try {
    await claims.insertOne({
      accountId,
      username: account.username || '',
      packId: packKey,
      weekKey: week,
      claimedAt: now,
    });
  } catch (error) {
    if (error && error.code === 11000) {
      await decrementWeekCounter(counters, counterKey);
      const used = await claims.countDocuments({ accountId, weekKey: week });
      return { claimed: true, already: true, limit, used, remaining: Math.max(0, limit - used) };
    }
    await decrementWeekCounter(counters, counterKey);
    throw error;
  }
  return { claimed: true, already: false, limit, used: count, remaining: Math.max(0, limit - count) };
}

module.exports = {
  claimPack,
  getClaimedPackIds,
  getVaultSummary,
  listVaultPacks,
  weekKey,
};
