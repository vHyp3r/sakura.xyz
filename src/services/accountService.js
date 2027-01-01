const crypto = require('crypto');
const { getAccountCollection } = require('./accountStore');
const { RANKS, getBadges, getRank, normalizeBadges, normalizeRank } = require('./ranks');
const { hasCosmetic } = require('./shopPurchase');
const { AVATAR_COSMETICS, SLOT_GROUPS, profileThemeOptions, resolveCosmetic } = require('./cosmetics');
const {
  NAME_FONTS, NAME_FONT_IDS, PAID_TIERS, RANK_ORDER, crownFor, limitsFor, normalizePlan, planFor, planLabel,
} = require('./entitlements');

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
  const plan = planFor(safeAccount);
  // rankId keeps the raw id next to the display object so the shop can tell
  // which rank an account already has. limits and crown follow the effective
  // plan, so the pages and API never work out perks on their own.
  return {
    ...safeAccount,
    rank: getRank(safeAccount.rank),
    rankId: normalizeRank(safeAccount.rank),
    badges: getBadges(safeAccount.badges),
    plan,
    planLabel: planLabel(plan),
    limits: limitsFor(plan),
    crown: crownFor(safeAccount),
  };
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
    nameFont: '',
    profileBanner: '',
    savedPacks: [],
    likedPacks: [],
    discordLinks: [],
    rank: 'member',
    rankSince: null,
    rankSource: '',
    rankOrderId: '',
    planOverride: '',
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

function accountError(message, status = 400, code = '') {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

function clerkUsernameSeed(profile) {
  const fromClerk = normalizeUsername(profile.username);
  if (/^[a-z0-9_]{3,24}$/.test(fromClerk)) return fromClerk;
  const local = String(profile.email || '').split('@')[0].toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  if (/^[a-z0-9_]{3,24}$/.test(local)) return local;
  const idPart = String(profile.clerkUserId || '').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(-6);
  const fallback = `user_${idPart || crypto.randomBytes(3).toString('hex')}`.slice(0, 24);
  return /^[a-z0-9_]{3,24}$/.test(fallback) ? fallback : `user_${crypto.randomBytes(3).toString('hex')}`;
}

// Signs in through Clerk. A returning Clerk user is matched by clerkUserId, an
// existing password account is linked once by its email address, and a new
// account is created otherwise. The Clerk email must be verified.
async function loginOrCreateClerkAccount(profile = {}) {
  const clerkUserId = String(profile.clerkUserId || '').trim();
  if (!clerkUserId) throw accountError('The Clerk account is missing an id.', 400, 'invalid_clerk_user');
  if (!profile.emailVerified) throw accountError('Verify your email address in Clerk before you continue.', 403, 'email_unverified');
  const email = String(profile.email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw accountError('Your Clerk account needs a valid email address.', 400, 'invalid_email');

  const collection = await getAccountCollection();
  const linked = await collection.findOne({ clerkUserId });
  if (linked) return publicAccount(linked);

  const linkExisting = async (existing) => {
    if (existing.clerkUserId && existing.clerkUserId !== clerkUserId) {
      throw accountError('This email is linked to another Clerk account.', 409, 'clerk_conflict');
    }
    const now = new Date();
    const updates = { clerkUserId, updatedAt: now };
    if (!existing.displayName) {
      updates.displayName = String(profile.displayName || profile.username || existing.username).trim().slice(0, 60) || existing.username;
    }
    await collection.updateOne({ _id: existing._id }, { $set: updates });
    return publicAccount(await collection.findOne({ _id: existing._id }));
  };

  const existingByEmail = await collection.findOne({ email });
  if (existingByEmail) return linkExisting(existingByEmail);

  const base = clerkUsernameSeed(profile);
  const displayName = String(profile.displayName || profile.username || base).trim().slice(0, 60) || base;
  const now = new Date();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    let username = base;
    if (attempt > 0) {
      const suffix = String(Math.floor(Math.random() * 9000) + 1000);
      username = `${base.slice(0, 24 - suffix.length)}${suffix}`;
    }
    const account = {
      username,
      email,
      // A Clerk account has no Sakura password. This random hash can never be
      // matched by a password login because nobody sees the random value.
      passwordHash: hashPassword(crypto.randomBytes(32).toString('hex')),
      clerkUserId,
      displayName,
      bio: '',
      pronouns: '',
      location: '',
      website: '',
      profilePicture: '',
      equippedCosmetic: null,
      profileBackground: '',
      profileTheme: '',
      nameFont: '',
      profileBanner: '',
      savedPacks: [],
      likedPacks: [],
      discordLinks: [],
      rank: 'member',
      rankSince: null,
      rankSource: '',
      rankOrderId: '',
      planOverride: '',
      badges: [],
      discoverable: true,
      createdAt: now,
      updatedAt: now,
    };
    try {
      const result = await collection.insertOne(account);
      account._id = result.insertedId;
      return publicAccount(account);
    } catch (error) {
      if (!error || error.code !== 11000) throw error;
      // Another request may have created or linked the same account meanwhile.
      const raced = await collection.findOne({ clerkUserId });
      if (raced) return publicAccount(raced);
      const racedEmail = await collection.findOne({ email });
      if (racedEmail) return linkExisting(racedEmail);
      // Otherwise the username is taken; try again with a numeric suffix.
    }
  }
  throw accountError('Could not create a unique username for the Clerk account.', 409, 'username_conflict');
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
async function claimRankUpgrade(username, fromRank, toRank, meta = {}) {
  const source = String(meta.source || 'coins').trim().slice(0, 40) || 'coins';
  const now = new Date();
  const account = await (await getAccountCollection()).findOneAndUpdate(
    { username: normalizeUsername(username), rank: normalizeRank(fromRank) },
    [{
      $set: {
        rank: normalizeRank(toRank),
        rankSource: source,
        // The time crown counts from the first paid rank. An upgrade keeps it.
        rankSince: { $ifNull: ['$rankSince', now] },
        updatedAt: now,
      },
    }],
    { returnDocument: 'after' }
  );
  const document = account && (account.value || account);
  return document ? publicAccount(document) : null;
}

// Used when the coins or the key could not be settled. It only moves the account
// back while it still holds the rank this request applied, so a later gift key
// is never undone.
async function releaseRankUpgrade(username, fromRank, toRank, previous = {}) {
  const changes = { rank: normalizeRank(fromRank), updatedAt: new Date() };
  if (previous && previous.rankSource !== undefined) changes.rankSource = String(previous.rankSource || '');
  if (previous && previous.rankSince !== undefined) changes.rankSince = previous.rankSince || null;
  await (await getAccountCollection()).updateOne(
    { username: normalizeUsername(username), rank: normalizeRank(toRank) },
    { $set: changes }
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
    plan: planFor(account),
    planLabel: planLabel(planFor(account)),
    planOverride: normalizePlan(account.planOverride),
    rankSince: account.rankSince || null,
  };
}

async function updateAccountRank(identifier, rank, badges, options = {}) {
  const login = String(identifier || '').trim().toLowerCase();
  if (!login) throw new Error('Username or email is required.');
  const rankId = String(rank || '').trim().toLowerCase();
  if (!RANKS[rankId]) throw new Error('That rank does not exist.');
  const account = await (await getAccountCollection()).findOne({
    $or: [{ username: login }, { email: login }],
  });
  if (!account) return null;

  const now = new Date();
  const paid = PAID_TIERS.includes(rankId);
  const previousRank = normalizeRank(account.rank);
  const changes = { rank: rankId, updatedAt: now };
  if (badges !== undefined) changes.badges = normalizeBadges(badges);
  if (paid) {
    if (!account.rankSince) changes.rankSince = now;
    if (options.source && (previousRank !== rankId || !account.rankSource)) {
      changes.rankSource = String(options.source).slice(0, 40);
    }
    if (previousRank !== rankId) changes.rankOrderId = '';
  } else {
    changes.rankSince = null;
    changes.rankSource = '';
    changes.rankOrderId = '';
  }
  await (await getAccountCollection()).updateOne({ _id: account._id }, { $set: changes });
  return {
    username: account.username,
    rankId,
    rank: getRank(rankId),
    badges: getBadges(changes.badges || account.badges),
    rankSince: changes.rankSince !== undefined ? changes.rankSince : (account.rankSince || null),
    rankSource: changes.rankSource !== undefined ? changes.rankSource : (account.rankSource || ''),
  };
}

// Admin plan override. Empty means the plan follows the account rank again.
async function setPlanOverride(identifier, plan) {
  const login = String(identifier || '').trim().toLowerCase();
  if (!login) {
    const error = new Error('Username or email is required.');
    error.status = 400;
    throw error;
  }
  const raw = String(plan === undefined || plan === null ? '' : plan).trim().toLowerCase();
  const override = raw === '' || raw === 'member' || raw === 'none' ? '' : normalizePlan(raw);
  if (raw && raw !== 'member' && raw !== 'none' && !override) {
    const error = new Error('Choose a valid plan.');
    error.status = 400;
    throw error;
  }
  const collection = await getAccountCollection();
  const account = await collection.findOne({ $or: [{ username: login }, { email: login }] });
  if (!account) return null;
  await collection.updateOne(
    { _id: account._id },
    { $set: { planOverride: override, updatedAt: new Date() } },
  );
  return getAccountById(account._id);
}

// Grants a paid rank after a verified checkout payment. It reads the account
// fresh and writes only while the account still holds the rank it saw, so two
// payments cannot overwrite a higher rank. Returns one of:
// { applied }, { already }, { higher }, { missing }, { conflict }.
async function grantCheckoutRank({ accountId, rank, orderId }) {
  const { ObjectId } = require('mongoose').Types;
  const wanted = String(rank || '').trim().toLowerCase();
  if (!ObjectId.isValid(accountId) || !PAID_TIERS.includes(wanted)) return { missing: true };
  const collection = await getAccountCollection();
  const previous = await collection.findOne({ _id: new ObjectId(accountId) });
  if (!previous) return { missing: true };
  const currentRank = normalizeRank(previous.rank);
  if (currentRank === wanted && String(previous.rankOrderId || '') === String(orderId || '')) {
    return { already: true };
  }
  const currentPower = Object.prototype.hasOwnProperty.call(RANK_ORDER, currentRank)
    ? RANK_ORDER[currentRank]
    : Number.POSITIVE_INFINITY;
  if (currentPower >= RANK_ORDER[wanted]) return { higher: true };
  const now = new Date();
  const result = await collection.updateOne(
    { _id: previous._id, rank: previous.rank },
    {
      $set: {
        rank: wanted,
        rankSource: 'checkout',
        rankOrderId: String(orderId || ''),
        rankSince: previous.rankSince || now,
        updatedAt: now,
      },
    },
  );
  if (!result.modifiedCount) return { conflict: true };
  return { applied: true };
}

// Takes a checkout rank back after a refund, but only when the account still
// holds the rank that this order granted.
async function revokeRankForOrder({ accountId, rank, orderId }) {
  const { ObjectId } = require('mongoose').Types;
  if (!ObjectId.isValid(accountId)) return false;
  const result = await (await getAccountCollection()).updateOne(
    {
      _id: new ObjectId(accountId),
      rank: String(rank || '').trim().toLowerCase(),
      rankOrderId: String(orderId || ''),
    },
    { $set: { rank: 'member', rankSource: '', rankOrderId: '', rankSince: null, updatedAt: new Date() } },
  );
  return result.modifiedCount > 0;
}

// What a profile can use from its plan, for the settings page. Shop purchases
// are still checked separately when a cosmetic is equipped.
function profilePerksFor(account) {
  const plan = planFor(account);
  const limits = limitsFor(plan);
  const perks = limits.profile;
  const themes = profileThemeOptions();
  let available = [];
  if (perks.allThemes) available = themes;
  else if (perks.rankTheme) available = themes.filter((theme) => theme.rankTheme);
  return {
    plan,
    planLabel: planLabel(plan),
    rankTheme: perks.rankTheme,
    nameFont: perks.nameFont,
    banner: perks.banner,
    allThemes: perks.allThemes,
    themes: available,
    fonts: NAME_FONTS.map((font) => ({ ...font })),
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

  const allowed = ['displayName', 'bio', 'pronouns', 'location', 'website', 'discoverable', 'equippedCosmetic', 'profileBackground', 'profileTheme', 'profileBackgroundSettings', 'profilePicture', 'nameFont', 'profileBanner'];
  const changes = Object.fromEntries(allowed.filter((key) => updates[key] !== undefined).map((key) => [key, updates[key]]));
  const plan = planFor(account);
  const profileLimits = limitsFor(plan).profile;

  if (changes.nameFont !== undefined) {
    const font = changes.nameFont === null ? '' : String(changes.nameFont).trim().toLowerCase();
    if (font && !NAME_FONT_IDS.includes(font)) {
      const error = new Error('Choose a valid name font.');
      error.status = 400;
      throw error;
    }
    if (font && !profileLimits.nameFont) {
      const error = new Error('Name fonts are for VIP+ and higher.');
      error.status = 403;
      throw error;
    }
    changes.nameFont = font;
  }

  if (changes.profileBanner !== undefined) {
    const banner = changes.profileBanner === null ? '' : String(changes.profileBanner).trim();
    if (banner && !/^\/api\/profile-banners\/[a-f0-9]{24}$/i.test(banner)) {
      const error = new Error('Profile banner must be an uploaded image.');
      error.status = 400;
      throw error;
    }
    if (banner && !profileLimits.banner) {
      const error = new Error('Profile banners are for MVP and higher.');
      error.status = 403;
      throw error;
    }
    changes.profileBanner = banner;
  }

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
    const owned = await hasCosmetic(account.username, value);
    const isThemeSlot = group === 'profileTheme';
    let allowed = owned;
    // Gold+ can use every profile theme without a shop purchase. VIP and up
    // can use the rank-only theme without a purchase.
    if (!allowed && isThemeSlot && profileLimits.allThemes) allowed = true;
    if (!allowed && isThemeSlot && cosmetic.rankTheme && profileLimits.rankTheme) allowed = true;
    if (!allowed) {
      const rankLocked = isThemeSlot && cosmetic.rankTheme;
      const error = new Error(rankLocked ? 'The rank theme is for VIP and higher.' : 'You do not own that cosmetic.');
      error.status = rankLocked ? 403 : 400;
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

// Crown labels for a list of usernames, keyed by lowercase username. Used to
// show the time crown next to comment authors without exposing account rows.
async function getCrownsForUsernames(usernames) {
  const list = [...new Set((Array.isArray(usernames) ? usernames : []).map((name) => normalizeUsername(name)).filter(Boolean))].slice(0, 200);
  if (!list.length) return {};
  const accounts = await (await getAccountCollection()).find(
    { username: { $in: list } },
    { projection: { _id: 0, username: 1, rank: 1, rankSince: 1, planOverride: 1 } }
  ).toArray();
  const crowns = {};
  for (const account of accounts) {
    const crown = crownFor(account);
    if (crown) crowns[account.username] = { tier: crown.tier, label: crown.label };
  }
  return crowns;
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
    nameFont: String(account.nameFont || ''),
    profileBanner: String(account.profileBanner || ''),
    rank: getRank(account.rank),
    badges: getBadges(account.badges),
    crown: crownFor(account),
    discoverable: account.discoverable !== false,
    createdAt: account.createdAt || null,
  };
}

module.exports = {
  AVATAR_COSMETICS,
  authenticateAccount,
  claimRankUpgrade,
  countPackFavorites,
  findAccountAdmin,
  getAccountById,
  getCrownsForUsernames,
  getPublicProfile,
  grantCheckoutRank,
  loginOrCreateClerkAccount,
  profilePerksFor,
  registerAccount,
  releaseRankUpgrade,
  resetAccountPassword,
  revokeRankForOrder,
  searchAccounts,
  setPlanOverride,
  toggleAccountPack,
  updateAccount,
  updateAccountRank,
};