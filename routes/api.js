const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const {
  getDashboardSummary: getMongoDashboardSummary,
  getDataStoreStatus,
  getMongoDocuments,
  isMongoConfigured,
} = require('../src/services/dataStore');
const {
  getDashboardSummary,
  getDocuments,
  listCollections,
} = require('../src/services/firestore');
const { getFirebaseStatus, isFirebaseConfigured } = require('../src/config/firebase');
const { resolveCosmetic } = require('../src/services/cosmetics');
let sharp = null;
try { sharp = require('sharp'); } catch (_) { sharp = null; }
const {
  clearAdminSession,
  getAdminSession,
  isAdminUsername,
  requireAdmin,
  setAdminSession,
} = require('../src/services/adminAuth');
const { claimDailyCoins, clearPendingRankPurchase, getBalance, getPendingRankPurchase, listBalances, refundPendingRankPurchase, runRankPurchase, setBalance } = require('../src/services/coinService');
const { clearAccountSession, getAccountSession, setAccountSession } = require('../src/services/accountAuth');
const { authenticateAccount, claimRankUpgrade, countPackFavorites, findAccountAdmin, getAccountById, getCrownsForUsernames, loginOrCreateClerkAccount, profilePerksFor, registerAccount, releaseRankUpgrade, resetAccountPassword, searchAccounts, setPlanOverride, toggleAccountPack, updateAccount, updateAccountRank } = require('../src/services/accountService');
const { authenticateClerkSessionToken, clerkPublicConfig } = require('../src/services/clerkAuth');
const { getDiscordLinks, unlinkDiscordAccount } = require('../src/services/discordLink');
const { addPackComment, getPackById, getPacksByIds, getUploaderRatingSummary, recordPackView, setPackRating, storePackBuffer, thumbnailUrl, togglePackList, isPackApproved, isPackOwner, ownedPackFilter } = require('../src/services/packService');
const { logPackEvent } = require('../src/services/studioService');
const Pack = require('../models/Pack');
const { BADGES, RANKS } = require('../src/services/ranks');
const {
  createShopItem,
  deleteShopItem,
  getActiveShopItem,
  getRotatedShopItems,
  listShopItems,
  updateShopItem,
} = require('../src/services/shopCatalogService');
const { getBuiltinItem, getBuiltinItems } = require('../src/services/shopCatalog');
const { storeBackgroundBuffer, getBackgroundStream } = require('../src/services/backgroundStore');
const { storeBannerBuffer, getBannerStream } = require('../src/services/bannerStore');
const { listPurchases, purchaseItem } = require('../src/services/shopPurchase');
const { RANK_ORDER, canPublishToVault, limitsFor, packAccessType, planFor } = require('../src/services/entitlements');
const { createRankCheckout, listRankOrders, refundRankOrder } = require('../src/services/rankCheckout');
const { paidRanksCheckoutEnabled } = require('../src/services/payments');
const {
  approveDonation,
  createDonationRequest,
  getDonationRequest,
  getRankKeyStatus,
  generateGiveawayKeys,
  issueRankKey,
  listRankKeys,
  redeemRankKey,
  verifyDonationPayment,
} = require('../src/services/rankKeyService');
const { recordAuditLog, getAuditLogs, getActivityCounts } = require('../src/services/auditLog');

const router = express.Router();

// Pending and rejected packs are owner-only on the JSON endpoints too, matching
// the HTML routes, so a 404 detail page cannot be bypassed through the API.
function isPackVisibleTo(pack, req) {
  if (isPackApproved(pack)) return true;
  return isPackOwner(pack, getAccountSession(req));
}

// Authenticate and authorise before the upload body is buffered, so an
// anonymous caller cannot make the server hold 100 MB in memory.
async function requirePackOwner(req, res, next) {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const pack = await getPackById(req.params.id);
    if (!pack) return res.status(404).json({ error: 'Pack not found.' });
    if (!isPackOwner(pack, session)) {
      return res.status(403).json({ error: 'Only the pack owner can edit this pack.' });
    }
    req.pack = pack;
    return next();
  } catch (error) {
    return next(error);
  }
}

// The pack edit upload limit follows the owner's plan, the same number the
// upload page uses. The account is kept for the vault opt-in check in the route.
async function loadPackEditPlan(req, res, next) {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const account = await getAccountById(session.accountId);
    req.editAccount = account;
    const limits = limitsFor(planFor(account));
    req.uploadMaxMb = limits.uploadMaxMb;
    req.uploadMaxBytes = limits.uploadMaxMb * 1024 * 1024;
    return next();
  } catch (error) {
    return next(error);
  }
}

function packEditUploadForPlan(req, res, next) {
  const maxBytes = req.uploadMaxBytes || 100 * 1024 * 1024;
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxBytes, files: 1 } });
  upload.single('javaFile')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `That Java file is larger than the ${req.uploadMaxMb || 600} MB upload limit for your plan.` });
    }
    return res.status(400).json({ error: error.message || 'The Java file could not be read.' });
  });
}

// A vote or a favorite is a small write, but a script can send many of them.
// Successful writes count here, unlike the auth limit, because a flood of good
// requests is the problem this limit answers.
const reactionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { error: 'Too many votes or favorites. Try again in a few minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Stricter rate limiting for auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many authentication attempts, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
});

// CSRF token endpoint for frontend (global CSRF middleware from server.js provides req.csrfToken())
router.get('/csrf-token', (req, res) => {
  res.json({ csrfToken: req.csrfToken() });
});

// ---- Public catalog for the Sakura.hook client (sakura-hook/) ----
// The client reads JSON instead of parsing the gallery HTML. Only approved
// packs are listed, with the fields a list row and an install need.
const CATALOG_LIMIT = 100;
const CATALOG_FIELDS = 'name description resolution category tags uploader thumbnail thumbnailStorageId downloads fileSize ratingAverage ratingCount javaFileStorageId access createdAt updatedAt';

// The client draws coloured initials when a pack has no image, so a pack without
// a usable image gets null here instead of a generic placeholder.
function catalogThumbnail(pack) {
  if (pack.thumbnailStorageId) return `/packs/${pack._id}/thumbnail`;
  const image = typeof pack.thumbnail === 'string' ? pack.thumbnail.trim() : '';
  return /^(?:\/|https?:\/\/)/i.test(image) ? image : null;
}

function catalogRow(pack) {
  return {
    id: String(pack._id),
    name: pack.name,
    description: pack.description || '',
    resolution: pack.resolution || '',
    category: pack.category || '',
    tags: pack.tags || [],
    uploader: pack.uploader || 'Anonymous',
    thumbnailUrl: catalogThumbnail(pack),
    downloads: pack.downloads || 0,
    fileSize: pack.fileSize || 0,
    ratingAverage: pack.ratingAverage || 0,
    ratingCount: pack.ratingCount || 0,
    hasJavaFile: Boolean(pack.javaFileStorageId),
    access: packAccessType(pack),
    createdAt: pack.createdAt || null,
    // The client compares this with the time it installed a pack, so a pack
    // that was replaced on the site shows as an update instead of a guess.
    updatedAt: pack.updatedAt || null,
  };
}

router.get('/packs', async (req, res, next) => {
  try {
    const limit = Math.min(CATALOG_LIMIT, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const skip = Math.max(0, Number.parseInt(req.query.skip, 10) || 0);
    const query = String(req.query.q || '').trim().slice(0, 80);
    const filter = { status: { $in: ['approved', null] }, access: { $ne: 'members' } };
    if (query) {
      // Escape the text so a search cannot act as a pattern.
      const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: pattern }, { description: pattern }, { tags: pattern }, { category: pattern }, { uploader: pattern }];
    }
    const packs = await Pack.find(filter)
      .select(CATALOG_FIELDS)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    res.json({ packs: packs.map(catalogRow), count: packs.length, skip, limit });
  } catch (error) {
    next(error);
  }
});

router.get('/packs/:id', async (req, res, next) => {
  try {
    const pack = await getPackById(req.params.id);
    // getPackById rejects a malformed id, so a bad link is a 404, not a 500.
    if (!pack || !isPackApproved(pack) || packAccessType(pack) === 'members') {
      return res.status(404).json({ error: 'Pack not found.' });
    }
    res.json({ pack: catalogRow(pack) });
  } catch (error) {
    next(error);
  }
});

router.patch('/packs/:id', requirePackOwner, loadPackEditPlan, packEditUploadForPlan, async (req, res, next) => {
  try {
    const updates = {
      bedrockVersion: String(req.body.bedrockVersion || '').trim().slice(0, 40),
      javaVersion: String(req.body.javaVersion || '').trim().slice(0, 40),
    };
    if (req.body.access !== undefined) {
      const access = String(req.body.access || '').trim().toLowerCase();
      if (access === 'paid') return res.status(400).json({ error: 'Paid packs are not available yet.' });
      if (!['free', 'members'].includes(access)) {
        return res.status(400).json({ error: 'Choose free or members only for this pack.' });
      }
      // Step 1b: only Gold and Gold+ owners can set a pack to the Members' vault.
      // An owner can still save other changes on a pack that is already there.
      const alreadyMembers = req.pack && packAccessType(req.pack) === 'members';
      if (access === 'members' && !alreadyMembers && !canPublishToVault(req.editAccount)) {
        return res.status(403).json({ error: "Only Gold and Gold+ owners can add a pack to the Members' vault." });
      }
      updates.access = access;
    }
    if (req.file) {
      if (!/\.zip$/i.test(req.file.originalname)) return res.status(400).json({ error: 'Java Edition files must be .zip archives.' });
      updates.javaFileStorageId = await storePackBuffer(req.file.buffer, req.file.originalname, req.file.mimetype || 'application/zip');
      // Stored in GridFS, not on the ephemeral container disk.
      updates.javaFile = `gridfs:${updates.javaFileStorageId}`;
      updates.originalJavaFileName = req.file.originalname;
    }
    const updated = await Pack.findByIdAndUpdate(req.params.id, { $set: updates }, { new: true })
      .select('_id name bedrockVersion javaVersion javaFileStorageId originalJavaFileName access')
      .lean();
    res.json({ pack: updated });
  } catch (error) {
    next(error);
  }
});

router.post('/account/register', authLimiter, async (req, res, next) => {
  try {
    const account = await registerAccount(req.body);
    setAccountSession(res, req, account);
    res.status(201).json({ authenticated: true, account });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({ error: 'That username or email is already registered.' });
    }
    if (/Username|email|Password|already/.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.get('/auth/config', (req, res) => {
  res.json(clerkPublicConfig());
});

// The login page sends Clerk's short session token here after Clerk signs the
// user in. The token is verified on the server; only then is a Sakura session set.
router.post('/account/clerk', authLimiter, async (req, res, next) => {
  try {
    const token = String((req.body && req.body.token) || '').trim();
    if (!token) return res.status(400).json({ error: 'A Clerk session token is required.' });
    if (token.length > 8192) return res.status(400).json({ error: 'The Clerk session token is invalid.' });
    const profile = await authenticateClerkSessionToken(token);
    const account = await loginOrCreateClerkAccount(profile);
    setAccountSession(res, req, account);
    return res.json({ authenticated: true, account });
  } catch (error) {
    if (error && error.status && error.status < 500) {
      return res.status(error.status).json({ error: error.message, code: error.code || undefined });
    }
    return next(error);
  }
});

router.post('/account/login', authLimiter, async (req, res, next) => {
  try {
    const account = await authenticateAccount(req.body.username, req.body.password);
    if (!account) return res.status(401).json({ error: 'Invalid username or password.' });
    setAccountSession(res, req, account);
    res.json({ authenticated: true, account });
  } catch (error) {
    next(error);
  }
});

router.get('/account/me', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    const account = session ? await getAccountById(session.accountId) : null;
    res.json({
      authenticated: Boolean(account),
      account,
      appearanceThemeColor: account && account.profileTheme ? account.profileTheme : null,
      profilePerks: account ? profilePerksFor(account) : null,
      payments: { rankCheckout: paidRanksCheckoutEnabled() },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/shop/catalog', async (req, res, next) => {
  try {
    // Built-in items are always on the shelf; only admin-created items rotate.
    res.json({
      items: [...getBuiltinItems(), ...(await getRotatedShopItems())],
      paymentsEnabled: paidRanksCheckoutEnabled(),
    });
  } catch (error) {
    next(error);
  }
});

// Built-in items live in src/services/shopCatalog.js; admin-created items keep
// their `catalog-<ObjectId>` id. Either way the server decides the price, so a
// tampered request cannot set its own.
async function resolvePurchasableItem(itemId) {
  if (itemId.startsWith('catalog-')) {
    const document = await getActiveShopItem(itemId.slice('catalog-'.length));
    if (!document) return null;
    return {
      itemId: `catalog-${document._id}`,
      name: document.name,
      price: document.price,
      // Same rule as the admin form: an item without its own cosmetic id uses
      // the id the shop already addresses it by.
      cosmeticId: document.cosmeticId || `catalog-${document._id}`,
    };
  }

  const builtin = getBuiltinItem(itemId);
  if (!builtin || builtin.rank || builtin.donation) return null;
  return {
    itemId: builtin.id,
    name: builtin.name,
    price: builtin.price,
    cosmeticId: builtin.cosmeticId || null,
  };
}

router.post('/shop/purchase', authLimiter, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const itemId = String(req.body.itemId || '').trim();
    if (!itemId) return res.status(400).json({ error: 'Item ID is required.' });

    const item = await resolvePurchasableItem(itemId);
    if (!item) return res.status(404).json({ error: 'Shop item not found.' });
    if (item.price === null || item.price === undefined) {
      return res.status(400).json({ error: 'This item is not purchasable with coins.' });
    }

    const result = await purchaseItem(session.username, item);
    if (!result.ok) {
      return res.status(409).json({ error: 'You already own this item.' });
    }

    res.json({
      success: true,
      balance: result.balance,
      cosmeticId: result.cosmeticId,
      itemId: result.itemId,
      itemName: result.itemName,
    });
  } catch (error) {
    if (/coins|enough|required/.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.get('/shop/purchases', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const purchases = await listPurchases(session.username);
    // Every owned item is described here, so the locker can list all of them
    // even when the item is no longer in the shop rotation. An item bought
    // before cosmetic ids were automatic is still resolved from its shop id.
    const items = await Promise.all(purchases.map(async (purchase) => {
      const cosmeticId = purchase.cosmeticId
        || (String(purchase.itemId).startsWith('catalog-') ? purchase.itemId : null);
      const cosmetic = cosmeticId ? await resolveCosmetic(cosmeticId) : null;
      return {
        itemId: purchase.itemId,
        name: purchase.name || (cosmetic ? cosmetic.label : 'Shop item'),
        purchasedAt: purchase.purchasedAt || null,
        cosmeticId,
        cosmetic: cosmetic ? { id: cosmeticId, ...cosmetic } : null,
      };
    }));
    const cosmetics = items.map((item) => item.cosmetic).filter(Boolean);

    res.json({
      items,
      itemIds: items.map((item) => item.itemId),
      cosmeticIds: [...new Set(cosmetics.map((cosmetic) => cosmetic.id))],
      cosmetics,
    });
  } catch (error) {
    next(error);
  }
});

// The daily reward is a real credit with a 24-hour cooldown; it used to be a
// localStorage number that the next balance read threw away.
router.post('/shop/daily-claim', authLimiter, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    res.json(await claimDailyCoins(session.username));
  } catch (error) {
    if (error.code === 'CLAIM_COOLDOWN') {
      return res.status(429).json({ error: error.message, retryAfterSeconds: error.retryAfterSeconds });
    }
    next(error);
  }
});

router.post('/account/logout', (req, res) => {
  clearAccountSession(res);
  res.json({ authenticated: false });
});

// Discord accounts linked to the signed-in Sakura account. Uploads through the
// Discord bot belong to this Sakura account.
router.get('/account/discord', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const links = await getDiscordLinks(session.accountId);
    res.json({
      links,
      configured: Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET),
    });
  } catch (error) {
    next(error);
  }
});

router.post('/account/discord/unlink', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const discordId = String((req.body && req.body.id) || '').trim();
    if (!/^\d{5,25}$/.test(discordId)) {
      return res.status(400).json({ error: 'A Discord account id is required.' });
    }
    const links = await unlinkDiscordAccount(session.accountId, discordId);
    if (!links) return res.status(404).json({ error: 'Account not found.' });
    res.json({ links });
  } catch (error) {
    next(error);
  }
});

router.get('/account/search', async (req, res, next) => {
  try {
    const query = String(req.query.q || '').trim();
    if (query.length < 2) return res.json({ accounts: [] });
    res.json({ accounts: await searchAccounts(query, req.query.limit) });
  } catch (error) {
    next(error);
  }
});

// Profile background upload and public read. The saved account setting holds
// the returned URL, so the image follows the account to other browsers.
const BACKGROUND_IMAGE_TYPES = new Map([
  ['image/png', /\.png$/i],
  ['image/jpeg', /\.jpe?g$/i],
  ['image/webp', /\.webp$/i],
  ['image/gif', /\.gif$/i],
]);
const backgroundUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const allowedName = BACKGROUND_IMAGE_TYPES.get(file.mimetype);
    if (!allowedName || !allowedName.test(file.originalname || '')) {
      return cb(new Error('Background must be a PNG, JPEG, WebP or GIF image.'));
    }
    cb(null, true);
  },
});

router.post('/account/profile/background', (req, res, next) => {
  backgroundUpload.single('image')(req, res, (uploadError) => {
    if (uploadError) {
      const message = uploadError.code === 'LIMIT_FILE_SIZE'
        ? 'Choose a background image under 8 MB.'
        : (uploadError.message || 'Background upload failed.');
      return res.status(400).json({ error: message });
    }
    next();
  });
}, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    if (!req.file || !req.file.buffer || !req.file.buffer.length) {
      return res.status(400).json({ error: 'Choose a background image.' });
    }
    const id = await storeBackgroundBuffer(req.file.buffer, req.file.originalname || 'background', req.file.mimetype || 'image/png');
    res.json({ url: `/api/profile-backgrounds/${id}` });
  } catch (error) {
    next(error);
  }
});

router.get('/profile-backgrounds/:id', async (req, res, next) => {
  try {
    const stored = await getBackgroundStream(req.params.id);
    if (!stored) return res.status(404).end();
    const { bucket, file } = stored;
    res.setHeader('Content-Type', file.contentType || 'application/octet-stream');
    if (file.length) res.setHeader('Content-Length', String(file.length));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return bucket.openDownloadStream(file._id).on('error', next).pipe(res);
  } catch (error) {
    return next(error);
  }
});

// Profile banner upload and public read. The image is resized to a wide cover
// and stored in GridFS; the account field holds the returned URL.
const bannerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const allowedName = BACKGROUND_IMAGE_TYPES.get(file.mimetype);
    if (!allowedName || !allowedName.test(file.originalname || '')) {
      return cb(new Error('Banner must be a PNG, JPEG, WebP or GIF image.'));
    }
    cb(null, true);
  },
});

router.post('/account/profile/banner', (req, res, next) => {
  bannerUpload.single('image')(req, res, (uploadError) => {
    if (uploadError) {
      const message = uploadError.code === 'LIMIT_FILE_SIZE'
        ? 'Choose a banner image under 8 MB.'
        : (uploadError.message || 'Banner upload failed.');
      return res.status(400).json({ error: message });
    }
    next();
  });
}, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const account = await getAccountById(session.accountId);
    if (!account) return res.status(401).json({ error: 'Account authentication required.' });
    if (!limitsFor(planFor(account)).profile.banner) {
      return res.status(403).json({ error: 'Profile banners are for MVP and higher.' });
    }
    if (!req.file || !req.file.buffer || !req.file.buffer.length) {
      return res.status(400).json({ error: 'Choose a banner image.' });
    }
    let buffer = req.file.buffer;
    if (sharp) {
      buffer = await sharp(buffer).resize(1280, 360, { fit: 'cover' }).jpeg({ quality: 86 }).toBuffer();
    }
    const id = await storeBannerBuffer(buffer, 'profile-banner.jpg', 'image/jpeg');
    res.json({ url: `/api/profile-banners/${id}` });
  } catch (error) {
    next(error);
  }
});

router.get('/profile-banners/:id', async (req, res, next) => {
  try {
    const stored = await getBannerStream(req.params.id);
    if (!stored) return res.status(404).end();
    const { bucket, file } = stored;
    res.setHeader('Content-Type', file.contentType || 'application/octet-stream');
    if (file.length) res.setHeader('Content-Length', String(file.length));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return bucket.openDownloadStream(file._id).on('error', next).pipe(res);
  } catch (error) {
    return next(error);
  }
});

router.patch('/account/profile', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const updates = { ...req.body };
    if (updates.profilePicture !== undefined) {
      const picture = String(updates.profilePicture || '');
      if (picture && !/^data:image\/(?:jpeg|png|gif);base64,[a-z0-9+/]+=*$/i.test(picture)) {
        return res.status(400).json({ error: 'Profile picture must be a valid image.' });
      }
      if (picture.length > 7 * 1024 * 1024) {
        return res.status(400).json({ error: 'Profile picture is too large.' });
      }
      updates.profilePicture = picture;
    }
    const account = await updateAccount(session.accountId, updates);
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    res.json({ account });
  } catch (error) {
    next(error);
  }
});

// The list of favorite packs. Each row carries the same small set of fields the
// mobile cards need, so the page does not have to know how a cover is stored.
router.get('/account/library', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const account = await getAccountById(session.accountId);
    const packs = (await getPacksByIds(account?.savedPacks || [])).map((pack) => ({
      id: String(pack._id),
      name: pack.name,
      uploader: pack.uploader,
      resolution: pack.resolution,
      image: thumbnailUrl(pack),
    }));
    res.json({ packs });
  } catch (error) {
    next(error);
  }
});

// The uploader's own view of how their packs rate: the votes each pack got in
// the last 30 days, and how many votes each star got. The votes carry the day
// they were given, so the count needs no extra record.
router.get('/account/rating-summary', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const account = await getAccountById(session.accountId);
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    const summary = await getUploaderRatingSummary({
      accountId: session.accountId,
      username: account.username,
    });
    res.json(summary);
  } catch (error) {
    next(error);
  }
});

router.get('/account/summary', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const account = await getAccountById(session.accountId);
    if (!account) return res.status(404).json({ error: 'Account not found.' });

    const [packs, savedPacks, likedPacks] = await Promise.all([
      Pack.find(ownedPackFilter(session))
        .select('_id name uploader thumbnail downloads views likedBy')
        .sort({ createdAt: -1 })
        .lean(),
      getPacksByIds(account.savedPacks || []).then((records) => records.map(({ _id, name, uploader, thumbnail }) => ({
        _id,
        name,
        uploader,
        thumbnail,
      }))),
      getPacksByIds(account.likedPacks || []).then((records) => records.map(({ _id, name, uploader, thumbnail }) => ({
        _id,
        name,
        uploader,
        thumbnail,
      }))),
    ]);
    const comments = await Pack.find({ 'comments.accountId': session.accountId })
      .select('_id name comments')
      .lean();
    const authoredComments = comments.flatMap((pack) => (pack.comments || [])
      .filter((comment) => String(comment.accountId) === String(session.accountId))
      .map((comment) => ({ ...comment, packId: pack._id, packName: pack.name })));

    res.json({
      packs,
      savedPacks,
      likedPacks,
      comments: authoredComments,
      stats: {
        packs: packs.length,
        downloads: packs.reduce((total, pack) => total + (pack.downloads || 0), 0),
        views: packs.reduce((total, pack) => total + (pack.views || 0), 0),
        likes: packs.reduce((total, pack) => total + (pack.likedBy || []).length, 0),
      },
    });
  } catch (error) {
    next(error);
  }
});

router.post('/packs/:id/view', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    const visitorSource = session?.accountId
      ? `account:${session.accountId}`
      : `visitor:${req.ip}|${req.get('user-agent') || 'unknown'}`;
    const existing = await getPackById(req.params.id);
    if (!existing || !isPackVisibleTo(existing, req)) {
      return res.status(404).json({ error: 'Pack not found.' });
    }
    const visitorKey = crypto.createHash('sha256').update(visitorSource).digest('hex');
    const pack = await recordPackView(req.params.id, visitorKey);
    if (!pack) return res.status(404).json({ error: 'Pack not found.' });
    if (pack.counted) await logPackEvent(existing, 'view');
    res.json({ views: pack.views, counted: pack.counted });
  } catch (error) {
    next(error);
  }
});

router.post('/packs/:id/library', reactionLimiter, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Sign in to favorite packs.' });
    const result = await toggleAccountPack(session.accountId, 'savedPacks', req.params.id);
    if (!result) return res.status(404).json({ error: 'Account not found.' });
    // The account list is the record; the count comes back with the answer so
    // the button can show the new total without a reload.
    const favorites = await countPackFavorites(req.params.id).catch(() => result.values.length);
    res.json({ saved: result.active, favorites });
  } catch (error) {
    next(error);
  }
});

// A signed-in account rates a pack 1 to 5 stars. A second call changes that
// account's rating instead of adding another vote, and a value of 0 takes the
// vote back.
router.post('/packs/:id/rating', reactionLimiter, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Sign in to rate packs.' });
    const pack = await getPackById(req.params.id);
    if (!pack || !isPackVisibleTo(pack, req)) return res.status(404).json({ error: 'Pack not found.' });
    // An owner could push their own pack up the list, so their vote is refused.
    if (isPackOwner(pack, session)) {
      return res.status(403).json({ error: 'You cannot rate your own pack.' });
    }
    // The age of the voter sets how much the vote counts, so a new account
    // cannot move the average as much as an old one.
    const voter = await getAccountById(session.accountId);
    const rating = await setPackRating(
      req.params.id,
      session.accountId,
      req.body.value,
      { voterCreatedAt: voter && voter.createdAt }
    );
    if (!rating) return res.status(404).json({ error: 'Pack not found.' });
    // setPackRating answers with the new average, the new count and this
    // account's value, so the stars update from one response.
    res.json(rating);
  } catch (error) {
    if (/Choose a rating/.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.post('/packs/:id/like', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Sign in to like packs.' });
    const pack = await getPackById(req.params.id);
    if (!pack || !isPackVisibleTo(pack, req)) return res.status(404).json({ error: 'Pack not found.' });
    const result = await togglePackList(req.params.id, 'likedBy', session.accountId);
    if (!result) return res.status(404).json({ error: 'Pack not found.' });
    await toggleAccountPack(session.accountId, 'likedPacks', req.params.id);
    res.json({ liked: result.active, likes: result.count });
  } catch (error) {
    next(error);
  }
});

router.post('/packs/:id/super-react', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Sign in to send a super reaction.' });
    const pack = await getPackById(req.params.id);
    if (!pack || !isPackVisibleTo(pack, req)) return res.status(404).json({ error: 'Pack not found.' });
    const result = await togglePackList(req.params.id, 'superReactedBy', session.accountId);
    if (!result) return res.status(404).json({ error: 'Pack not found.' });
    res.json({ reacted: result.active, reactions: result.count });
  } catch (error) {
    next(error);
  }
});

router.get('/packs/:id/comments', async (req, res, next) => {
  try {
    const pack = await getPackById(req.params.id);
    if (!pack || !isPackVisibleTo(pack, req)) return res.status(404).json({ error: 'Pack not found.' });
    const comments = pack.comments || [];
    let crowns = {};
    try {
      crowns = await getCrownsForUsernames(comments.map((comment) => comment.username));
    } catch (_) {
      crowns = {};
    }
    res.json({
      comments: comments.map((comment) => ({
        ...comment,
        crown: crowns[String(comment.username || '').trim().toLowerCase()] || null,
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.post('/packs/:id/comments', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Sign in to comment.' });
    const pack = await getPackById(req.params.id);
    if (!pack || !isPackVisibleTo(pack, req)) return res.status(404).json({ error: 'Pack not found.' });
    const comment = await addPackComment(req.params.id, session.accountId, session.username, req.body.body);
    if (!comment) return res.status(404).json({ error: 'Pack not found.' });
    res.status(201).json({ comment });
  } catch (error) {
    if (/Comments must/.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.get('/coins', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const username = String(session.username).trim();
    const balance = await getBalance(username);
    res.json({
      username,
      balance: balance?.balance ?? null,
      source: balance ? 'server' : 'local',
      nextDailyClaimAt: balance?.nextDailyClaimAt ?? null,
    });
  } catch (error) {
    next(error);
  }
});

// Ranks sold for coins, cheapest first. A purchase applies the rank to the
// buyer, so the power order also stops a lower rank from replacing a higher one.
const RANK_POWER = RANK_ORDER;
// Accounts that have a purchase running in this process. A charge marker for one
// of them belongs to a live request, not to a crash, so it must not be refunded.
// A counter, not a set: several clicks can be in flight at once and only the last
// one to finish may clear the entry.
const rankPurchasesInFlight = new Map();
function startRankPurchase(username) {
  rankPurchasesInFlight.set(username, (rankPurchasesInFlight.get(username) || 0) + 1);
}
function finishRankPurchase(username) {
  const remaining = (rankPurchasesInFlight.get(username) || 0) - 1;
  if (remaining > 0) rankPurchasesInFlight.set(username, remaining);
  else rankPurchasesInFlight.delete(username);
}

router.post('/ranks/purchase', authLimiter, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const username = String(session.username || '').trim().toLowerCase();
    const rank = String(req.body.rank || '').trim().toLowerCase();
    const prices = { vip: 2500, mvp: 5000 };
    if (!prices[rank]) return res.status(400).json({ error: 'That rank is not available for coin purchase.' });

    const account = await getAccountById(session.accountId);
    if (!account) return res.status(401).json({ error: 'Account authentication required.' });
    // The key is redeemed for the buyer now, so a second purchase would only
    // burn coins. Staff ranks have no power value and are never overwritten.
    const currentPower = RANK_POWER[account.rankId] ?? Number.POSITIVE_INFINITY;

    // A request that stopped mid-purchase leaves a charge marker behind. Settle
    // it before anything else: keep the charge when the account already has the
    // rank it paid for, and give the coins back when the rank never landed. This
    // runs before the rank check so a finished-but-unmarked purchase is tidied
    // up even though it can no longer be bought again.
    const pending = await getPendingRankPurchase(username);
    if (pending && !rankPurchasesInFlight.has(username)) {
      const pendingPower = RANK_POWER[pending.rank] ?? Number.POSITIVE_INFINITY;
      if (currentPower >= pendingPower) {
        await clearPendingRankPurchase(username);
      } else {
        await refundPendingRankPurchase(username);
        console.warn('Refunded a rank purchase that never applied:', username, pending.rank);
      }
    }

    if (currentPower >= RANK_POWER[rank]) {
      return res.status(400).json({ error: 'You already have that rank or a higher one.' });
    }

    startRankPurchase(username);
    try {
      const result = await runRankPurchase({
        username,
        rank,
        price: prices[rank],
        apply: async () => {
          const claimed = await claimRankUpgrade(username, account.rankId, rank, { source: 'coins' });
          if (!claimed) return false;

          const rollback = async () => {
            await releaseRankUpgrade(username, account.rankId, rank, {
              rankSource: account.rankSource,
              rankSince: account.rankSince,
            }).catch((error) => {
              console.error('Rank rollback failed:', error.message);
            });
          };

          let issued;
          try {
            issued = await issueRankKey(username, rank);
          } catch (error) {
            await rollback();
            console.error('Rank key issue failed:', error.message);
            throw new Error('Could not activate your rank right now. Your coins have been refunded.');
          }

          try {
            await redeemRankKey(issued.key, username);
          } catch (error) {
            await rollback();
            console.error('Rank activation failed:', error.message);
            throw new Error('Could not activate your rank right now. Your coins have been refunded.');
          }

          return claimed;
        },
      });

      if (!result.ok) {
        if (result.reason === 'pending') {
          return res.status(409).json({ error: 'That rank purchase is already being applied. Check your rank before trying again.' });
        }
        if (result.reason === 'already-has-rank') {
          return res.status(400).json({ error: 'You already have that rank or a higher one.' });
        }
        if (result.reason === 'conflict') {
          return res.status(409).json({ error: 'That rank purchase is already being applied. Check your rank before trying again.' });
        }
        if (result.reason === 'funds') {
          return res.status(400).json({ error: 'You do not have enough Sakura coins for that rank.' });
        }
        return res.status(400).json({ error: 'You do not have enough Sakura coins for that rank.' });
      }

      res.status(201).json({
        applied: true,
        rank: result.applied.rank,
        rankId: rank,
        balance: result.balance,
      });
    } finally {
      finishRankPurchase(username);
    }
  } catch (error) {
    if (/coins|rank|amount|account/.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

// Paid rank checkout with the configured payment provider. The rank is not
// granted here; the provider webhook grants it after the payment is verified.
router.post('/ranks/checkout', authLimiter, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const result = await createRankCheckout({
      accountId: session.accountId,
      rank: req.body && req.body.rank,
    });
    res.status(201).json({ ok: true, orderId: result.order._id, checkoutUrl: result.checkoutUrl, order: result.order });
  } catch (error) {
    if (error && error.status && error.status < 500) {
      return res.status(error.status).json({ error: error.message, code: error.code || undefined });
    }
    next(error);
  }
});

router.post('/ranks/redeem', authLimiter, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const keyStatus = await getRankKeyStatus(req.body.key);
    if (keyStatus.status !== 'available') {
      return res.status(400).json({
        error: keyStatus.status === 'redeemed' ? 'That rank key has already been redeemed.' : 'That rank key is not valid.',
      });
    }
    const redeemed = await redeemRankKey(req.body.key, session.username);
    const account = await updateAccountRank(session.username, redeemed.rank, undefined, { source: 'key' });
    res.json({ redeemed: true, rank: account.rank });
  } catch (error) {
    if (/valid rank key|invalid|redeemed|account/.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.get('/ranks/key-status', authLimiter, async (req, res, next) => {
  try {
    res.json(await getRankKeyStatus(req.query.key));
  } catch (error) {
    next(error);
  }
});

router.get('/ranks/keys', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    res.json({ keys: await listRankKeys(session.username) });
  } catch (error) {
    next(error);
  }
});

router.post('/ranks/donations', authLimiter, async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const donation = await createDonationRequest(session.username, req.body.amount, req.body.transactionId);
    res.status(201).json({ ...donation, message: 'Donation submitted for verification. Your Donator key will appear here after approval.' });
  } catch (error) {
    if (/minimum|transaction|already/.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.get('/ranks/donation-info', (req, res) => {
  const addresses = {
    BTC: process.env.DONATION_BTC_ADDRESS || '',
    LTC: process.env.DONATION_LTC_ADDRESS || '',
    ETH: process.env.DONATION_ETH_ADDRESS || '',
    SOL: process.env.DONATION_SOL_ADDRESS || '',
    XMR: process.env.DONATION_XMR_ADDRESS || '',
    USDT: process.env.DONATION_USDT_ETH_ADDRESS || '',
  };
  res.json({
    addresses,
    networks: { USDT: 'Ethereum' },
    minimumUsd: 1,
  });
});

router.post('/ranks/donations/webhook', async (req, res, next) => {
  try {
    const secret = process.env.DONATION_WEBHOOK_SECRET;
    const timestamp = String(req.get('x-donation-timestamp') || '');
    const signature = String(req.get('x-donation-signature') || '');
    if (!secret || !timestamp || !signature) return res.status(401).json({ error: 'Webhook authentication is not configured.' });
    const timestampNumber = Number(timestamp);
    // Reduced replay window from 5 minutes to 60 seconds
    if (!Number.isFinite(timestampNumber) || Math.abs(Date.now() - timestampNumber * 1000) > 60 * 1000) {
      return res.status(401).json({ error: 'Webhook timestamp is expired.' });
    }
    const payload = `${timestamp}.${JSON.stringify(req.body)}`;
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      return res.status(401).json({ error: 'Invalid webhook signature.' });
    }
    const result = await verifyDonationPayment(req.body);
    res.json(result);
  } catch (error) {
    if (/configured|destination|minimum|transaction|confirmations|processed|requested|not found/.test(error.message)) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

router.get('/ranks/donations/:id', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.status(401).json({ error: 'Account authentication required.' });
    const donation = await getDonationRequest(req.params.id, session.username);
    if (!donation) return res.status(404).json({ error: 'Donation request not found.' });
    res.json({ donation });
  } catch (error) {
    next(error);
  }
});

router.get('/admin/balances', requireAdmin, async (req, res, next) => {
  try {
    res.json({ balances: await listBalances(req.query.limit) });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/balances', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const result = await setBalance(req.body.username, req.body.balance, session.username);
    // Audit log
    await recordAuditLog({
      actor: session.username,
      action: 'balance.set',
      targetType: 'user',
      targetId: req.body.username,
      details: { newBalance: result.balance },
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json(result);
  } catch (error) {
    if (error.code === 'COOLDOWN') {
      return res.status(429).json({ error: error.message, retryAfterSeconds: error.retryAfterSeconds });
    }
    if (/required|whole number|between/.test(error.message)) {
      return res.status(400).json({ error: error.message });
    }
    return next(error);
  }
});

router.post('/admin/accounts/reset-password', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const account = await resetAccountPassword(req.body.identifier, req.body.password);
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    // Audit log
    await recordAuditLog({
      actor: session.username,
      action: 'account.password.reset',
      targetType: 'user',
      targetId: account.username,
      details: {},
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ reset: true, account });
  } catch (error) {
    if (/required|at least/.test(error.message)) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

router.get('/admin/ranks', requireAdmin, (req, res) => {
  res.json({ ranks: RANKS, badges: BADGES });
});

router.post('/admin/ranks/giveaway-keys', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const result = await generateGiveawayKeys(req.body.rank, req.body.count);
    await recordAuditLog({
      actor: session.username,
      action: 'rank.giveaway.create',
      targetType: 'rankKey',
      targetId: result.keys[0] || 'multiple',
      details: { rank: result.rank, count: req.body.count, keysGenerated: result.keys.length },
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.status(201).json(result);
  } catch (error) {
    if (/rank|between|configured|secret/i.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.get('/admin/shop/items', requireAdmin, async (req, res, next) => {
  try {
    res.json({ items: await listShopItems() });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/shop/items', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const item = await createShopItem(req.body);
    await recordAuditLog({
      actor: session.username,
      action: 'shop.item.create',
      targetType: 'shopItem',
      targetId: item._id?.toString() || item.id?.toString() || 'unknown',
      details: { name: item.name, price: item.price, period: item.period, rank: item.rank },
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ item });
  } catch (error) {
    if (/required|period|price|cosmetic id/.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.patch('/admin/shop/items/:id', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const item = await updateShopItem(req.params.id, req.body);
    if (!item) return res.status(404).json({ error: 'Shop item not found.' });
    await recordAuditLog({
      actor: session.username,
      action: 'shop.item.update',
      targetType: 'shopItem',
      targetId: req.params.id,
      details: { changes: req.body },
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ item });
  } catch (error) {
    if (/not found/i.test(error.message)) return res.status(404).json({ error: error.message });
    if (/required|period|price|cosmetic id/.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.delete('/admin/shop/items/:id', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const deleted = await deleteShopItem(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Shop item not found.' });
    await recordAuditLog({
      actor: session.username,
      action: 'shop.item.delete',
      targetType: 'shopItem',
      targetId: req.params.id,
      details: {},
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ deleted: true });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/accounts/rank', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const account = await updateAccountRank(req.body.identifier, req.body.rank, req.body.badges, { source: 'admin' });
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    // Audit log
    await recordAuditLog({
      actor: session.username,
      action: 'account.rank.update',
      targetType: 'user',
      targetId: account.username,
      details: { newRank: account.rank, badges: account.badges },
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ updated: true, account });
  } catch (error) {
    if (/required|rank does not exist/i.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

// Rank orders from the payment provider, newest first, and admin refunds. A
// refund also takes the rank back when the account still holds this order's rank.
router.get('/admin/rank-orders', requireAdmin, async (req, res, next) => {
  try {
    res.json({ orders: await listRankOrders(req.query.limit) });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/rank-orders/:id/refund', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const order = await refundRankOrder(req.params.id, session.username);
    await recordAuditLog({
      actor: session.username,
      action: 'rank.order.refund',
      targetType: 'order',
      targetId: String(order._id),
      details: { username: order.username, rank: order.rank, amountMinor: order.amountMinor, refundReason: order.refundReason },
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ refunded: true, order });
  } catch (error) {
    if (error && error.status && error.status < 500) return res.status(error.status).json({ error: error.message, code: error.code || undefined });
    if (/order|paid|refund|payment/i.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

// Plan override: force a plan that is not the account's rank (for example for
// staff or support accounts). An empty plan follows the rank again.
router.post('/admin/accounts/plan', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const account = await setPlanOverride(req.body.identifier, req.body.plan);
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    await recordAuditLog({
      actor: session.username,
      action: 'account.plan.update',
      targetType: 'user',
      targetId: account.username,
      details: { planOverride: account.planOverride, plan: account.plan },
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ updated: true, account });
  } catch (error) {
    if (error && error.status === 400) return res.status(400).json({ error: error.message });
    if (/required|valid plan/i.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

router.get('/admin/accounts/lookup', requireAdmin, async (req, res, next) => {
  try {
    const identifier = String(req.query.identifier || '').trim();
    if (!identifier) return res.status(400).json({ error: 'Username or email is required.' });
    const account = await findAccountAdmin(identifier);
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    res.json({ account });
  } catch (error) {
    next(error);
  }
});

router.get('/admin/activity', requireAdmin, async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    res.json({ logs: await getAuditLogs({ limit }) });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/rank-donations/:id/approve', requireAdmin, async (req, res, next) => {
  try {
    const session = getAdminSession(req);
    const result = await approveDonation(req.params.id, session.username);
    if (!result) return res.status(404).json({ error: 'Pending donation not found.' });
    await recordAuditLog({
      actor: session.username,
      action: 'donation.approve',
      targetType: 'donation',
      targetId: req.params.id,
      details: { approved: true, donation: result },
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.get('/admin/access', requireAdmin, (req, res) => {
  res.json({ isAdmin: isAdminUsername(req.query.username) });
});

router.get('/admin/session', (req, res) => {
  const session = getAdminSession(req);
  res.json({ authenticated: Boolean(session), username: session?.username || null });
});

router.post('/admin/login', authLimiter, (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');

  if (!process.env.ADMIN_PASSWORD) {
    return res.status(503).json({ error: 'Admin login is not configured on this server. Set ADMIN_PASSWORD in Render.' });
  }

  // Constant-time comparison to prevent timing attacks. timingSafeEqual throws
  // on a length mismatch, so the lengths are compared first.
  const isValidUsername = isAdminUsername(username);
  const adminPassword = process.env.ADMIN_PASSWORD;
  const passwordBuffer = Buffer.from(password, 'utf8');
  const expectedBuffer = Buffer.from(adminPassword, 'utf8');
  const passwordMatch =
    passwordBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(passwordBuffer, expectedBuffer);

  if (!isValidUsername || !passwordMatch) {
    return res.status(401).json({ error: 'Invalid admin credentials.' });
  }

  setAdminSession(res, req, username);
  return res.json({ authenticated: true, username });
});

router.post('/admin/logout', (req, res) => {
  clearAdminSession(res);
  res.json({ authenticated: false });
});

router.get('/admin/summary', requireAdmin, async (req, res, next) => {
  try {
    const summary = isMongoConfigured()
      ? await getMongoDashboardSummary()
      : await getDashboardSummary();
    summary.activity = await getActivityCounts(7).catch(() => []);
    res.json(summary);
  } catch (error) {
    next(error);
  }
});

router.get('/admin/collections/:collectionName', requireAdmin, async (req, res, next) => {
  try {
    const data = isMongoConfigured()
      ? await getMongoDocuments(req.params.collectionName, { limit: req.query.limit })
      : await getDocuments(req.params.collectionName, {
          limit: req.query.limit,
          orderBy: req.query.orderBy,
          orderDirection: req.query.orderDirection,
        });
    res.json(data);
  } catch (error) {
    next(error);
  }
});

router.get('/firebase/status', requireAdmin, async (req, res) => {
  if (isMongoConfigured()) {
    const mongoStatus = await getDataStoreStatus();
    return res.json({
      ...mongoStatus,
      configured: true,
      kind: 'mongodb',
    });
  }

  if (!isFirebaseConfigured()) {
    return res.status(503).json({
      connected: false,
      configured: false,
      message: 'No database credentials are configured.',
    });
  }

  const status = getFirebaseStatus();
  return res.json({
    ...status,
    configured: true,
    kind: 'firebase',
  });
});

router.get('/firebase/collections', requireAdmin, async (req, res, next) => {
  try {
    const collections = await listCollections();
    res.json({ collections });
  } catch (error) {
    next(error);
  }
});

router.get('/firebase/collections/:collectionName', requireAdmin, async (req, res, next) => {
  try {
    const data = isMongoConfigured()
      ? await getMongoDocuments(req.params.collectionName, { limit: req.query.limit })
      : await getDocuments(req.params.collectionName, {
          limit: req.query.limit,
          orderBy: req.query.orderBy,
          orderDirection: req.query.orderDirection,
        });

    res.json(data);
  } catch (error) {
    next(error);
  }
});

router.get('/firebase/summary', requireAdmin, async (req, res, next) => {
  try {
    const summary = isMongoConfigured()
      ? await getMongoDashboardSummary()
      : await getDashboardSummary();
    res.json(summary);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
