const crypto = require('crypto');
const { getAccountCollection } = require('./accountStore');
const { RANKS, getBadges, getRank, normalizeBadges, normalizeRank } = require('./ranks');
const { hasCosmetic } = require('./shopPurchase');
const { AVATAR_COSMETICS, SLOT_GROUPS, resolveCosmetic } = require('./cosmetics');

function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  const [salt, hash] = String(storedHash || '').split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function publicAccount(account) {
  if (!account) return null;
  const { passwordHash, ...safeAccount } = account;
  // rankId keeps the raw id next to the display object so the shop can tell
  // which rank an account already has.
  return { ...safeAccount, rank: getRank(safeAccount.rank), rankId: normalizeRank(safeAccount.rank), badges: getBadges(safeAccount.badges) };
}

function publicSearchAccount(account) {
  const rank = getRank(account.rank);
  return {
    username: account.username,
    displayName: account.displayName || account.username,
    bio: account.bio || '',
    profilePicture: account.profilePicture || '',
    equippedCosmetic: account.equippedCosmetic || null,
    cosmetic: AVATAR_COSMETICS[account.equippedCosmetic] || null,
    rank,
    badges: getBadges(account.badges),
  };
}

async function registerAccount({ username, email, password }) {
  const normalizedUsername = normalizeUsername(username);
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(normalizedUsername)) throw new Error('Username must be 3-24 characters using letters, numbers, or underscores.');
  if (!/^\S+@\S+\.\S+$/.test(normalizedEmail)) throw new Error('Enter a valid email address.');
  if (String(password || '').length < 8) throw new Error('Password must be at least 8 characters.');

  const collection = await getAccountCollection();
  const existing = await collection.findOne({ $or: [{ username: normalizedUsername }, { email: normalizedEmail }] });
  if (existing) throw new Error(existing.username === normalizedUsername ? 'That username is already taken.' : 'That email is already registered.');

  const now = new Date();
  const account = {
    username: normalizedUsername,
    email: normalizedEmail,
    passwordHash: hashPassword(password),
    displayName: String(username).trim(),
    bio: '',
    pronouns: '',
    location: '',
    website: '',
    profilePicture: '',
    equippedCosmetic: null,
    profileBackground: '',
    profileTheme: '',
    savedPacks: [],
    likedPacks: [],
    discordLinks: [],
    rank: 'member',
    badges: [],
    discoverable: true,
    createdAt: now,
    updatedAt: now,
  };
  const result = await collection.insertOne(account);
  account._id = result.insertedId;
  return publicAccount(account);
}

async function authenticateAccount(username, password) {
  const login = String(username || '').trim();
  const normalizedLogin = login.toLowerCase();
  const account = await (await getAccountCollection()).findOne({
    $or: [{ username: normalizedLogin }, { email: normalizedLogin }],
  });
  if (!account || !verifyPassword(password, account.passwordHash)) return null;
  return publicAccount(account);
}

async function resetAccountPassword(identifier, password) {
  const login = String(identifier || '').trim().toLowerCase();
  if (!login) throw new Error('Username or email is required.');
  if (String(password || '').length < 8) throw new Error('Password must be at least 8 characters.');

  const collection = await getAccountCollection();
  const account = await collection.findOne({
    $or: [{ username: login }, { email: login }],
  });

  if (!account) return null;

  await collection.updateOne(
    { _id: account._id },
    { $set: { passwordHash: hashPassword(password), updatedAt: new Date() } }
  );

  return { username: account.username, email: account.email };
}

// Applies a rank upgrade with one conditional update: the account must still
// hold the rank the buyer saw when they clicked. Two requests that read the same
// starting rank cannot both match, so a double click buys the upgrade once.
async function claimRankUpgrade(username, fromRank, toRank) {
  const account = await (await getAccountCollection()).findOneAndUpdate(
    { username: normalizeUsername(username), rank: normalizeRank(fromRank) },
    { $set: { rank: normalizeRank(toRank), updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  return account ? publicAccount(account.value || account) : null;
}

// Used when the coins or the key could not be settled. It only moves the account
// back while it still holds the rank this request applied, so a later gift key
// is never undone.
async function releaseRankUpgrade(username, fromRank, toRank) {
  await (await getAccountCollection()).updateOne(
    { username: normalizeUsername(username), rank: normalizeRank(toRank) },
    { $set: { rank: normalizeRank(fromRank), updatedAt: new Date() } }
  );
}

async function findAccountAdmin(identifier) {
  const login = String(identifier || '').trim().toLowerCase();
  if (!login) return null;
  const account = await (await getAccountCollection()).findOne({
    $or: [{ username: login }, { email: login }],
  });
  if (!account) return null;
  return {
    username: account.username,
    email: account.email,
    rankId: normalizeRank(account.rank),
    rank: getRank(account.rank),
    badges: normalizeBadges(account.badges),
  };
}

async function updateAccountRank(identifier, rank, badges) {
  const login = String(identifier || '').trim().toLowerCase();
  if (!login) throw new Error('Username or email is required.');
  const rankId = String(rank || '').trim().toLowerCase();
  if (!RANKS[rankId]) throw new Error('That rank does not exist.');
  const account = await (await getAccountCollection()).findOne({
    $or: [{ username: login }, { email: login }],
  });
  if (!account) return null;

  const changes = { rank: rankId, updatedAt: new Date() };
  if (badges !== undefined) changes.badges = normalizeBadges(badges);
  await (await getAccountCollection()).updateOne({ _id: account._id }, { $set: changes });
  return {
    username: account.username,
    rankId,
    rank: getRank(rankId),
    badges: getBadges(changes.badges || account.badges),
  };
}

async function getAccountById(id) {
  const { ObjectId } = require('mongoose').Types;
  if (!ObjectId.isValid(id)) return null;
  return publicAccount(await (await getAccountCollection()).findOne({ _id: new ObjectId(id) }));
}

async function updateAccount(id, updates) {
  const { ObjectId } = require('mongoose').Types;
  if (!ObjectId.isValid(id)) return null;

  const collection = await getAccountCollection();
  const account = await collection.findOne({ _id: new ObjectId(id) });
  if (!account) return null;

  const allowed = ['displayName', 'bio', 'pronouns', 'location', 'website', 'discoverable', 'equippedCosmetic', 'profileBackground', 'profileTheme', 'profileBackgroundSettings', 'profilePicture'];
  const changes = Object.fromEntries(allowed.filter((key) => updates[key] !== undefined).map((key) => [key, updates[key]]));

  if (changes.profileBackgroundSettings !== undefined) {
    const raw = changes.profileBackgroundSettings;
    if (raw === null) {
      changes.profileBackgroundSettings = null;
    } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const mode = ['theme', 'image', 'off'].includes(raw.mode) ? raw.mode : 'theme';
      const image = String(raw.image || '').trim();
      if (image && !/^(?:https?:\/\/\S+|\/api\/profile-backgrounds\/[a-f0-9]{24}|\/images\/themes\/[a-z0-9-]+\.webp)$/i.test(image)) {
        const error = new Error('Background image must be a link or an uploaded image.');
        error.status = 400;
        throw error;
      }
      if (image.length > 2000) {
        const error = new Error('Background image link is too long.');
        error.status = 400;
        throw error;
      }
      const fit = ['fill', 'fit', 'tile', 'center'].includes(raw.fit) ? raw.fit : 'fill';
      let dim = null;
      if (raw.dim !== null && raw.dim !== undefined && raw.dim !== '') {
        dim = Number(raw.dim);
        if (!Number.isFinite(dim)) {
          const error = new Error('Background dim must be a number.');
          error.status = 400;
          throw error;
        }
        dim = Math.min(90, Math.max(0, Math.round(dim)));
      }
      let blur = 0;
      if (raw.blur !== null && raw.blur !== undefined && raw.blur !== '') {
        blur = Number(raw.blur);
        if (!Number.isFinite(blur)) {
          const error = new Error('Background blur must be a number.');
          error.status = 400;
          throw error;
        }
        blur = Math.min(30, Math.max(0, Math.round(blur)));
      }
      changes.profileBackgroundSettings = { mode, image, fit, dim, blur };
    } else {
      const error = new Error('Background settings are not valid.');
      error.status = 400;
      throw error;
    }
  }

  if (changes.website !== undefined) {
    const website = String(changes.website || '').trim();
    // The public profile turns this into a link, so a bare `javascript:` value
    // must never reach it.
    if (website && !/^https?:\/\/\S+$/i.test(website)) {
      const error = new Error('Website must start with http:// or https://.');
      error.status = 400;
      throw error;
    }
    changes.website = website.slice(0, 200);
  }

  // Each appearance slot only accepts a cosmetic that belongs to that slot and
  // that the account actually bought.
  for (const [field, group] of Object.entries(SLOT_GROUPS)) {
    if (changes[field] === undefined) continue;
    const value = changes[field] === null ? '' : String(changes[field]).trim();
    changes[field] = value;
    if (!value) continue;

    // Built-in and admin-created cosmetics both resolve here; an item that was
    // deleted resolves to null and is simply not equippable.
    const cosmetic = await resolveCosmetic(value);
    if (!cosmetic || cosmetic.group !== group) {
      const error = new Error('That cosmetic cannot be equipped in this slot.');
      error.status = 400;
      throw error;
    }
    if (!(await hasCosmetic(account.username, value))) {
      const error = new Error('You do not own that cosmetic.');
      error.status = 400;
      throw error;
    }
  }
  changes.updatedAt = new Date();
  await collection.updateOne({ _id: account._id }, { $set: changes });
  return getAccountById(id);
}

// One update reads the list and writes it, so two clicks at once cannot both
// act on the same list and lose one of the two changes.
async function toggleAccountPack(id, field, packId) {
  const { ObjectId } = require('mongoose').Types;
  if (!ObjectId.isValid(id) || !['savedPacks', 'likedPacks'].includes(field)) return null;
  const collection = await getAccountCollection();
  const value = String(packId);
  const result = await collection.findOneAndUpdate(
    { _id: new ObjectId(id) },
    [{
      $set: {
        [field]: {
          $cond: [
            { $in: [value, { $ifNull: [`$${field}`, []] }] },
            {
              $filter: {
                input: { $ifNull: [`$${field}`, []] },
                as: 'pack',
                cond: { $ne: ['$$pack', value] },
              },
            },
            { $concatArrays: [{ $ifNull: [`$${field}`, []] }, [value]] },
          ],
        },
        updatedAt: new Date(),
      },
    }],
    { returnDocument: 'after' }
  );
  // The driver returns the document itself; older versions wrapped it in `value`.
  const account = result && (result.value || result);
  if (!account) return null;
  const values = Array.isArray(account[field]) ? account[field].map(String) : [];
  return { active: values.includes(value), values };
}

// A favorite is a saved pack, so the count is the number of accounts that hold
// this pack in their list. No copy of the number is stored on the pack.
async function countPackFavorites(packId) {
  const value = String(packId || '');
  if (!value) return 0;
  return (await getAccountCollection()).countDocuments({ savedPacks: value });
}

async function searchAccounts(query, limit = 20) {
  const normalizedQuery = String(query || '').trim().toLowerCase();
  if (normalizedQuery.length < 2) return [];

  const escapedQuery = normalizedQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const records = await (await getAccountCollection()).find({
    discoverable: { $ne: false },
    $or: [
      { username: { $regex: escapedQuery, $options: 'i' } },
      { displayName: { $regex: escapedQuery, $options: 'i' } },
    ],
  }, {
    projection: { _id: 0, username: 1, displayName: 1, bio: 1, profilePicture: 1, equippedCosmetic: 1 },
  }).sort({ username: 1 }).limit(Math.min(Number(limit) || 20, 50)).toArray();

  return records.map(publicSearchAccount);
}

// Public profile data only: no email, no saved or liked lists, no settings.
async function getPublicProfile(username) {
  const login = String(username || '').trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(login)) return null;

  const account = await (await getAccountCollection()).findOne({ username: login });
  if (!account) return null;

  return {
    username: account.username,
    displayName: account.displayName || account.username,
    bio: String(account.bio || ''),
    pronouns: String(account.pronouns || ''),
    location: String(account.location || ''),
    website: String(account.website || ''),
    profilePicture: String(account.profilePicture || ''),
    equippedCosmetic: account.equippedCosmetic || null,
    profileBackground: account.profileBackground || null,
    profileTheme: account.profileTheme || null,
    profileBackgroundSettings: account.profileBackgroundSettings || null,
    rank: getRank(account.rank),
    badges: getBadges(account.badges),
    discoverable: account.discoverable !== false,
    createdAt: account.createdAt || null,
  };
}

module.exports = { AVATAR_COSMETICS, authenticateAccount, claimRankUpgrade, countPackFavorites, findAccountAdmin, getAccountById, getPublicProfile, registerAccount, releaseRankUpgrade, resetAccountPassword, searchAccounts, toggleAccountPack, updateAccount, updateAccountRank };