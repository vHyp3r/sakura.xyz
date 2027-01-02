// Studio: the pages and JSON endpoints for the twelve new features.
//
// Page routes render EJS. JSON routes live under /studio/api and are called by
// public/js/studio.js through the shared CSRF fetch wrapper.

const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const Pack = require('../models/Pack');
const { getPacksByIds, getPackById, thumbnailUrl, isPackApproved, incrementDownloads, deleteThumbnail, storeThumbnailBuffer, getMyRatings, MAX_GALLERY_IMAGES, packGallery, packMainImageId, isPackOwner, ownedPackFilter, replacePackThumbnail, MAX_GALLERY_VIDEOS, MAX_VIDEO_BYTES, detectVideoType, storeVideoBuffer, deleteVideo, packVideos } = require('../src/services/packService');
const { getAccountSession } = require('../src/services/accountAuth');
const { getAdminSession } = require('../src/services/adminAuth');
const { getAccountById } = require('../src/services/accountService');
const { bundleLimitFor, canDownload, planFor } = require('../src/services/entitlements');
const { getClaimedPackIds } = require('../src/services/vaultService');
const { inspectPackCached, checkOnly, previewOnly, buildPackBundle } = require('../src/services/packArchive');
const studio = require('../src/services/studioService');
const csrfProtection = require('../src/lib/csrfProtection');

let sharp = null;
try {
  sharp = require('sharp');
} catch (error) {
  sharp = null;
}

const router = express.Router();

// Every studio route, including the JSON API, reads the CSRF token. GET pages
// render it into the page; JSON calls send it in the X-CSRF-Token header.
router.use(csrfProtection);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  message: { error: 'Too many studio actions. Try again in a few minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

function viewer(req) {
  return getAccountSession(req);
}

function requirePageAccount(req, res, next) {
  if (viewer(req)) return next();
  return res.redirect(`/login?returnTo=${encodeURIComponent(req.originalUrl)}`);
}

function requireApiAccount(req, res, next) {
  if (viewer(req)) return next();
  return res.status(401).json({ error: 'Sign in to use this feature.' });
}

function handleApi(action) {
  return async (req, res) => {
    try {
      await action(req, res);
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500;
      if (status >= 500) console.error('Studio API error:', error);
      if (!res.headersSent) res.status(status).json({ error: status >= 500 ? 'Something went wrong. Please try again.' : error.message });
    }
  };
}

function validIds(value) {
  const raw = Array.isArray(value) ? value.join(',') : String(value || '');
  return [...new Set(raw.split(',').map((id) => id.trim()).filter((id) => mongoose.isValidObjectId(id)))];
}

function canViewPack(pack, req) {
  if (!pack) return false;
  if (isPackApproved(pack)) return true;
  if (getAdminSession(req)) return true;
  const session = viewer(req);
  return isPackOwner(pack, session);
}

function pageToken(req) {
  return req.csrfToken();
}

// Order packs the same way the ids were given.
function orderPacks(packs, ids) {
  const map = new Map(packs.map((pack) => [String(pack._id), pack]));
  return ids.map((id) => map.get(String(id))).filter(Boolean);
}

// ---- Hub ----

router.get('/', (req, res) => {
  res.render('studio/index', {
    title: 'Studio | Sakura',
    active: 'studio',
    signedIn: Boolean(viewer(req)),
    csrfToken: pageToken(req),
  });
});

// ---- 01 Preview studio ----

router.get('/preview/:id', async (req, res, next) => {
  try {
    const pack = await getPackById(req.params.id);
    if (!canViewPack(pack, req)) {
      return res.status(404).render('error', { title: 'Pack Not Found', message: 'The requested texture pack could not be found.', status: 404 });
    }
    return res.render('studio/preview', {
      title: `${pack.name} — Pack Preview | Sakura`,
      active: 'studio',
      pack,
      previewThumb: thumbnailUrl(pack),
      signedIn: Boolean(viewer(req)),
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/api/packs/:id/preview', apiLimiter, handleApi(async (req, res) => {
  const pack = await getPackById(req.params.id);
  if (!canViewPack(pack, req)) return res.status(404).json({ error: 'Pack not found.' });
  const inspection = await inspectPackCached(pack);
  return res.json({ pack: { id: String(pack._id), name: pack.name, resolution: pack.resolution || '', category: pack.category || '' }, ...previewOnly(inspection) });
}));

router.get('/api/packs/:id/check', apiLimiter, handleApi(async (req, res) => {
  const pack = await getPackById(req.params.id);
  if (!canViewPack(pack, req)) return res.status(404).json({ error: 'Pack not found.' });
  const inspection = await inspectPackCached(pack);
  return res.json(checkOnly(inspection));
}));

// ---- 03 Collections ----

router.get('/collections', requirePageAccount, async (req, res, next) => {
  try {
    const session = viewer(req);
    const collections = await studio.listCollections(session.accountId);
    const allPacks = collections.length
      ? await getPacksByIds([...new Set(collections.flatMap((item) => item.packIds || []))])
      : [];
    const packMap = new Map(allPacks.map((pack) => [String(pack._id), pack]));
    const cards = collections.map((collection) => ({
      ...collection,
      packs: (collection.packIds || []).map((id) => packMap.get(String(id))).filter(Boolean).slice(0, 4),
      packCount: (collection.packIds || []).length,
    }));
    return res.render('studio/collections', {
      title: 'Loadout Collections | Sakura',
      active: 'studio',
      cards,
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/collections/:slug', async (req, res, next) => {
  try {
    const session = viewer(req);
    const collection = await studio.getCollectionBySlug(req.params.slug, session && session.accountId);
    if (!collection) {
      return res.status(404).render('error', { title: 'Collection Not Found', message: 'That collection is private or does not exist.', status: 404 });
    }
    const packs = await getPacksByIds(collection.packIds || []);
    const ordered = (collection.packIds || []).map((id) => packs.find((pack) => String(pack._id) === String(id))).filter(Boolean);
    const isOwner = Boolean(session && String(session.accountId) === String(collection.ownerId));
    const myRatings = isOwner ? await getMyRatings(ordered.map((pack) => pack._id), session.accountId).catch(() => new Map()) : new Map();
    return res.render('studio/collection', {
      title: `${collection.name} — Collection | Sakura`,
      active: 'studio',
      collection,
      packs: ordered,
      isOwner,
      myRatings,
      signedIn: Boolean(session),
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/api/collections', requireApiAccount, handleApi(async (req, res) => {
  const rows = await studio.listCollections(viewer(req).accountId);
  res.json({ collections: rows.map((row) => ({ id: String(row._id), name: row.name, isPublic: row.isPublic, packCount: (row.packIds || []).length })) });
}));

router.post('/api/collections', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const collection = await studio.createCollection(session.accountId, session.username, req.body || {});
  res.status(201).json({ collection: { id: String(collection._id), name: collection.name, slug: collection.slug } });
}));

router.patch('/api/collections/:id', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const collection = await studio.updateCollection(viewer(req).accountId, req.params.id, req.body || {});
  res.json({ collection: { id: String(collection._id), name: collection.name, description: collection.description, isPublic: collection.isPublic } });
}));

router.delete('/api/collections/:id', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  res.json(await studio.deleteCollection(viewer(req).accountId, req.params.id));
}));

router.post('/api/collections/:id/packs', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const collection = await studio.addPackToCollection(viewer(req).accountId, req.params.id, req.body.packId);
  res.json({ id: String(collection._id), packCount: (collection.packIds || []).length });
}));

router.delete('/api/collections/:id/packs/:packId', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const collection = await studio.removePackFromCollection(viewer(req).accountId, req.params.id, req.params.packId);
  res.json({ id: String(collection._id), packCount: (collection.packIds || []).length });
}));

// ---- 04 Compare ----

router.get('/compare', async (req, res, next) => {
  try {
    const ids = validIds(req.query.ids || req.query.packs).slice(0, 4);
    const packs = orderPacks(await getPacksByIds(ids), ids);
    const rows = [];
    for (const pack of packs) {
      const inspection = await inspectPackCached(pack);
      rows.push({ pack, check: checkOnly(inspection) });
    }
    // Pick the two packs shown in the 3D view. The left and right params let
    // the page keep a chosen pair when there are more than two packs.
    const packIds = rows.map((row) => String(row.pack._id));
    let leftId = packIds.includes(String(req.query.left || '')) ? String(req.query.left) : (packIds[0] || '');
    let rightId = packIds.includes(String(req.query.right || '')) ? String(req.query.right) : '';
    if (!rightId || rightId === leftId) rightId = packIds.find((id) => id !== leftId) || '';
    return res.render('studio/compare', {
      title: 'Compare Texture Packs | Sakura',
      active: 'studio',
      ids,
      rows,
      leftId,
      rightId,
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

// ---- 05 Creator analytics ----

router.get('/analytics', requirePageAccount, async (req, res, next) => {
  try {
    const session = viewer(req);
    const data = await studio.creatorAnalytics(session.accountId, session.username, 7);
    return res.render('studio/analytics', {
      title: 'Creator Analytics | Sakura',
      active: 'studio',
      data,
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

// ---- 06 Following ----

router.get('/following', requirePageAccount, async (req, res, next) => {
  try {
    const session = viewer(req);
    const [following, feed] = await Promise.all([
      studio.listFollowing(session.accountId),
      studio.followingFeed(session.accountId),
    ]);
    const myRatings = await getMyRatings(feed.packs.map((pack) => pack._id), session.accountId).catch(() => new Map());
    return res.render('studio/following', {
      title: 'Following | Sakura',
      active: 'studio',
      following,
      packs: feed.packs,
      myRatings,
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/api/follow', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const creator = String((req.body && req.body.creator) || '');
  const follow = req.body && typeof req.body.follow === 'boolean'
    ? req.body.follow
    : !(await studio.isFollowing(session.accountId, creator));
  res.json(await studio.setFollow(session.accountId, creator, follow));
}));

// ---- 07 Saved searches ----

router.get('/alerts', requirePageAccount, async (req, res, next) => {
  try {
    const session = viewer(req);
    const searches = await studio.listSavedSearchAlerts(session.accountId);
    return res.render('studio/alerts', {
      title: 'Saved Searches & Alerts | Sakura',
      active: 'studio',
      searches,
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/api/searches', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const result = await studio.saveSearch(viewer(req).accountId, req.body && req.body.query);
  res.status(result.created ? 201 : 200).json({ search: { id: String(result.search._id), query: result.search.query, alertsOn: result.search.alertsOn }, created: result.created });
}));

router.delete('/api/searches/:id', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  res.json(await studio.deleteSavedSearch(viewer(req).accountId, req.params.id));
}));

router.post('/api/searches/:id/seen', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const updated = await studio.markSavedSearchSeen(viewer(req).accountId, req.params.id);
  res.json({ id: String(updated._id), lastSeenAt: updated.lastSeenAt });
}));

// ---- 08 Updates and changelog ----

router.post('/api/packs/:id/updates', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const pack = await getPackById(req.params.id);
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  if (!isPackOwner(pack, session)) {
    return res.status(403).json({ error: 'Only the pack owner can post an update.' });
  }
  const update = await studio.addPackUpdate(pack, req.body.version, req.body.notes, session.username);
  return res.status(201).json({ update: { id: String(update._id), version: update.version, notes: update.notes, createdAt: update.createdAt } });
}));

// ---- 09 Issue reports ----

router.post('/api/packs/:id/reports', apiLimiter, handleApi(async (req, res) => {
  const pack = await getPackById(req.params.id);
  if (!pack || !isPackApproved(pack)) return res.status(404).json({ error: 'Pack not found.' });
  const report = await studio.reportPack(pack, viewer(req), req.body || {});
  return res.status(201).json({ report: { id: String(report._id), category: report.category, categoryLabel: report.categoryLabel, status: report.status } });
}));

router.post('/api/reports/:id/resolve', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const report = await mongoose.model('IssueReport').findById(req.params.id).lean();
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  const pack = await getPackById(report.packId);
  const resolved = await studio.resolveReport(req.params.id, pack, {
    id: session.accountId,
    username: session.username,
    isAdmin: Boolean(getAdminSession(req)),
  });
  return res.json({ report: { id: String(resolved._id), status: resolved.status } });
}));

// ---- 10 Request board ----

router.get('/requests', async (req, res, next) => {
  try {
    const session = viewer(req);
    const status = ['open', 'claimed', 'fulfilled'].includes(req.query.status) ? req.query.status : 'all';
    const sort = req.query.sort === 'new' ? 'new' : 'votes';
    const requests = await studio.listRequests({ status, sort });
    const packIds = requests.map((row) => row.packId).filter((id) => mongoose.isValidObjectId(id));
    const linkedPacks = packIds.length ? await getPacksByIds(packIds) : [];
    const packNames = new Map(linkedPacks.map((pack) => [String(pack._id), pack.name]));
    const viewerId = session ? String(session.accountId) : '';
    const ownedPacks = session
      ? await Pack.find(ownedPackFilter(session)).select('_id name').sort({ createdAt: -1 }).lean()
      : [];
    return res.render('studio/requests', {
      title: 'Pack Request Board | Sakura',
      active: 'studio',
      viewerId,
      ownedPacks,
      requests: requests.map((row) => ({
        ...row,
        voteCount: (row.votes || []).length,
        voted: viewerId && (row.votes || []).map(String).includes(viewerId),
        votedByViewer: Boolean(viewerId && (row.votes || []).map(String).includes(viewerId)),
        linkedPackName: packNames.get(String(row.packId)) || '',
      })),
      filters: { status, sort },
      signedIn: Boolean(session),
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/api/requests', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const request = await studio.createRequest(viewer(req), req.body || {});
  res.status(201).json({ request: { id: String(request._id), title: request.title } });
}));

router.post('/api/requests/:id/vote', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  res.json(await studio.toggleRequestVote(viewer(req).accountId, req.params.id));
}));

router.post('/api/requests/:id/claim', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const request = await studio.claimRequest(viewer(req), req.params.id);
  res.json({ request: { id: String(request._id), status: request.status, claimedBy: request.claimedBy } });
}));

router.post('/api/requests/:id/fulfill', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const request = await studio.fulfillRequest(viewer(req), req.params.id, req.body && req.body.packId);
  res.json({ request: { id: String(request._id), status: request.status, packId: request.packId } });
}));

// ---- 11 Multi-pack download ----

// Bundle size and access follow the account plan. Signed-out visitors get the
// member limit, and members' packs still need a vault claim.
async function bundleLimitForRequest(req) {
  const session = viewer(req);
  let account = null;
  if (session && session.accountId) {
    account = await getAccountById(session.accountId).catch(() => null);
  }
  return bundleLimitFor(planFor(account));
}

async function bundleViewer(req, session = viewer(req)) {
  const context = { accountId: '', isAdmin: Boolean(getAdminSession(req)), memberClaimPackIds: [] };
  if (session && session.accountId) {
    context.accountId = String(session.accountId);
    context.memberClaimPackIds = await getClaimedPackIds(session.accountId).catch(() => []);
  }
  return context;
}

router.get('/download-list', async (req, res, next) => {
  try {
    const limit = await bundleLimitForRequest(req);
    const ids = validIds(req.query.ids).slice(0, limit);
    const viewerContext = await bundleViewer(req);
    const packs = orderPacks(await getPacksByIds(ids), ids)
      .filter((pack) => canDownload(pack, viewerContext).allowed);
    return res.render('studio/download-list', {
      title: 'Download List | Sakura',
      active: 'studio',
      initialPacks: packs.map((pack) => ({
        id: String(pack._id),
        name: pack.name,
        resolution: pack.resolution || '',
        size: Number(pack.fileSize) || 0,
        image: thumbnailUrl(pack),
      })),
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/api/bundle', apiLimiter, handleApi(async (req, res) => {
  const allIds = validIds(req.body && req.body.ids);
  if (!allIds.length) return res.status(400).json({ error: 'Choose at least one pack.' });
  const limit = await bundleLimitForRequest(req);
  if (allIds.length > limit) {
    return res.status(403).json({ error: `Your plan allows up to ${limit} packs in one bundle.` });
  }
  const viewerContext = await bundleViewer(req);
  const packs = orderPacks(await getPacksByIds(allIds), allIds);
  if (!packs.length) return res.status(404).json({ error: 'None of those packs are available.' });
  for (const pack of packs) {
    const access = canDownload(pack, viewerContext);
    if (access.allowed) continue;
    if (access.reason === 'members_only') {
      return res.status(403).json({ error: "One or more packs need a claim in the Members' vault." });
    }
    if (access.reason === 'purchase_required') {
      return res.status(403).json({ error: 'One or more packs must be bought before download.' });
    }
    return res.status(403).json({ error: 'One or more packs are not available.' });
  }
  const bundle = await buildPackBundle(packs);
  if (!bundle) return res.status(404).json({ error: 'The pack files are not available.' });
  for (const pack of packs) {
    const included = bundle.files.some((file) => file.id === String(pack._id));
    if (included) await incrementDownloads(pack._id).catch(() => {});
  }
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="sakura-pack-bundle.zip"');
  return res.send(bundle.buffer);
}));

// ---- 12 Thumbnail and cover studio ----

router.get('/cover', requirePageAccount, async (req, res, next) => {
  try {
    const session = viewer(req);
    const owned = await Pack.find(ownedPackFilter(session))
      .select('_id name uploader thumbnail thumbnailStorageId updatedAt')
      .sort({ createdAt: -1 })
      .lean();
    let selected = null;
    if (req.query.pack) {
      selected = owned.find((pack) => String(pack._id) === String(req.query.pack)) || null;
      if (!selected) {
        return res.status(404).render('error', { title: 'Pack Not Found', message: 'You can only make a cover for your own pack.', status: 404 });
      }
    } else if (owned.length) {
      selected = owned[0];
    }
    return res.render('studio/cover', {
      title: 'Thumbnail & Cover Studio | Sakura',
      active: 'studio',
      owned,
      selected,
      imageUrl: selected ? `/packs/${selected._id}/thumbnail` : '/images/default-thumbnail.svg',
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/api/cover', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const packId = String((req.body && req.body.packId) || '');
  const image = String((req.body && req.body.image) || '');
  const pack = mongoose.isValidObjectId(packId) ? await Pack.findById(packId) : null;
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  if (!isPackOwner(pack, session)) {
    return res.status(403).json({ error: 'You can only save a cover for your own pack.' });
  }
  const match = /^data:image\/(png|jpeg);base64,([a-z0-9+/=\s]+)$/i.exec(image);
  if (!match) return res.status(400).json({ error: 'The cover must be a PNG or JPEG image.' });
  let buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length < 100 || buffer.length > 2 * 1024 * 1024) {
    return res.status(400).json({ error: 'The cover must be under 2 MB.' });
  }
  if (sharp) {
    buffer = await sharp(buffer).resize(1280, 720, { fit: 'cover' }).jpeg({ quality: 86 }).toBuffer();
  }
  const storageId = await replacePackThumbnail(pack, buffer, 'cover-studio.jpg', 'image/jpeg');
  res.json({ url: `/packs/${pack._id}/thumbnail?v=${Date.now()}`, id: String(storageId) });
}));

// ---- 13 Pack gallery ----

// The owner adds several pictures to one pack page. The thumbnail stays the
// first image; these pictures follow it in the gallery.
router.get('/gallery', requirePageAccount, async (req, res, next) => {
  try {
    const session = viewer(req);
    const owned = await Pack.find(ownedPackFilter(session))
      .select('_id name uploader thumbnail thumbnailStorageId galleryImages galleryVideos mainImageStorageId updatedAt')
      .sort({ createdAt: -1 })
      .lean();
    let selected = null;
    if (req.query.pack) {
      selected = owned.find((pack) => String(pack._id) === String(req.query.pack)) || null;
      if (!selected) {
        return res.status(404).render('error', { title: 'Pack Not Found', message: 'You can only add pictures to your own pack.', status: 404 });
      }
    } else if (owned.length) {
      selected = owned[0];
    }
    return res.render('studio/gallery', {
      title: 'Pack Gallery | Sakura',
      active: 'studio',
      owned,
      selected,
      images: selected ? packGallery(selected) : [],
      mainImageId: selected ? packMainImageId(selected) : '',
      videos: selected ? packVideos(selected) : [],
      maxImages: MAX_GALLERY_IMAGES,
      maxVideos: MAX_GALLERY_VIDEOS,
      csrfToken: pageToken(req),
    });
  } catch (error) {
    return next(error);
  }
});

const GALLERY_IMAGE_TYPES = /^data:image\/(png|jpeg|webp);base64,([a-z0-9+/=\s]+)$/i;
const MAX_GALLERY_IMAGE_BYTES = 2 * 1024 * 1024;

router.post('/api/gallery', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const packId = String((req.body && req.body.packId) || '');
  const image = String((req.body && req.body.image) || '');
  const pack = mongoose.isValidObjectId(packId) ? await Pack.findById(packId) : null;
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  if (!isPackOwner(pack, session)) {
    return res.status(403).json({ error: 'You can only add pictures to your own pack.' });
  }
  const count = Array.isArray(pack.galleryImages) ? pack.galleryImages.length : 0;
  if (count >= MAX_GALLERY_IMAGES) {
    return res.status(400).json({ error: `A pack can hold up to ${MAX_GALLERY_IMAGES} gallery pictures.` });
  }
  const match = GALLERY_IMAGE_TYPES.exec(image);
  if (!match) return res.status(400).json({ error: 'Each picture must be a PNG, JPEG or WebP image.' });
  let buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length < 100 || buffer.length > MAX_GALLERY_IMAGE_BYTES) {
    return res.status(400).json({ error: 'Each picture must be under 2 MB.' });
  }
  let filename = 'gallery.jpg';
  let contentType = 'image/jpeg';
  if (sharp) {
    // Keep the whole picture and cap its width, so a screenshot keeps its shape.
    buffer = await sharp(buffer).rotate().resize(1600, 1000, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  } else {
    filename = `gallery.${match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()}`;
    contentType = `image/${match[1].toLowerCase()}`;
  }
  const storageId = await storeThumbnailBuffer(buffer, filename, contentType);
  pack.galleryImages.push({ storageId, filename, contentType });
  await pack.save();
  return res.status(201).json({
    image: { id: String(storageId), url: `/packs/${pack._id}/gallery/${storageId}` },
    count: pack.galleryImages.length,
  });
}));

router.delete('/api/gallery/:imageId', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const packId = String((req.query && req.query.packId) || (req.body && req.body.packId) || '');
  const pack = mongoose.isValidObjectId(packId) ? await Pack.findById(packId) : null;
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  if (!isPackOwner(pack, session)) {
    return res.status(403).json({ error: 'You can only remove pictures from your own pack.' });
  }
  const imageId = String(req.params.imageId || '');
  const image = (pack.galleryImages || []).find((item) => String(item.storageId) === imageId);
  if (!image) return res.status(404).json({ error: 'Picture not found.' });
  const storageId = image.storageId;
  pack.galleryImages = (pack.galleryImages || []).filter((item) => String(item.storageId) !== imageId);
  // Removing the main image puts the thumbnail back as the main image.
  if (pack.mainImageStorageId && String(pack.mainImageStorageId) === imageId) {
    pack.mainImageStorageId = null;
  }
  await pack.save();
  await deleteThumbnail(storageId).catch(() => {});
  return res.json({ removed: imageId, count: pack.galleryImages.length, mainImageId: pack.mainImageStorageId ? String(pack.mainImageStorageId) : '' });
}));

// Pick which gallery picture is the main image on the pack page. An empty
// imageId picks the thumbnail.
router.post('/api/gallery/main', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const packId = String((req.body && req.body.packId) || '');
  const imageId = String((req.body && req.body.imageId) || '');
  const pack = mongoose.isValidObjectId(packId) ? await Pack.findById(packId) : null;
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  if (!isPackOwner(pack, session)) {
    return res.status(403).json({ error: 'You can only change the main image of your own pack.' });
  }
  const image = imageId ? (pack.galleryImages || []).find((item) => String(item.storageId) === imageId) : null;
  if (imageId && !image) return res.status(404).json({ error: 'Picture not found.' });
  pack.mainImageStorageId = image ? image.storageId : null;
  await pack.save();
  return res.json({ mainImageId: packMainImageId(pack) });
}));

// Upload a new thumbnail picture for any pack the signed-in owner made. The
// picture is cropped to 1280 x 720 and replaces the old thumbnail blob.
router.post('/api/thumbnail', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const packId = String((req.body && req.body.packId) || '');
  const image = String((req.body && req.body.image) || '');
  const pack = mongoose.isValidObjectId(packId) ? await Pack.findById(packId) : null;
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  if (!isPackOwner(pack, session)) {
    return res.status(403).json({ error: 'You can only change the thumbnail of your own pack.' });
  }
  const match = /^data:image\/(png|jpeg|webp);base64,([a-z0-9+/=\s]+)$/i.exec(image);
  if (!match) return res.status(400).json({ error: 'The thumbnail must be a PNG, JPEG or WebP image.' });
  let buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length < 100 || buffer.length > 2 * 1024 * 1024) {
    return res.status(400).json({ error: 'The thumbnail must be under 2 MB.' });
  }
  let filename = `thumbnail.${match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()}`;
  let contentType = `image/${match[1].toLowerCase() === 'jpeg' ? 'jpeg' : match[1].toLowerCase()}`;
  if (sharp) {
    buffer = await sharp(buffer).rotate().resize(1280, 720, { fit: 'cover' }).jpeg({ quality: 86 }).toBuffer();
    filename = 'thumbnail.jpg';
    contentType = 'image/jpeg';
  }
  const storageId = await replacePackThumbnail(pack, buffer, filename, contentType);
  return res.json({ url: `/packs/${pack._id}/thumbnail?v=${Date.now()}`, id: String(storageId) });
}));

// Showcase videos for the pack preview. The browser sends a multipart form
// with packId first, then the video file under the "video" field.
const videoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_VIDEO_BYTES, files: 1 },
});

function acceptVideoUpload(req, res, next) {
  videoUpload.single('video')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'That video is larger than 25 MB.' });
    }
    return res.status(400).json({ error: 'The video could not be read.' });
  });
}

router.post('/api/gallery/video', apiLimiter, requireApiAccount, acceptVideoUpload, handleApi(async (req, res) => {
  const session = viewer(req);
  const packId = String((req.body && req.body.packId) || '');
  const pack = mongoose.isValidObjectId(packId) ? await Pack.findById(packId) : null;
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  if (!isPackOwner(pack, session)) {
    return res.status(403).json({ error: 'You can only add videos to your own pack.' });
  }
  const count = Array.isArray(pack.galleryVideos) ? pack.galleryVideos.length : 0;
  if (count >= MAX_GALLERY_VIDEOS) {
    return res.status(400).json({ error: `A pack can hold up to ${MAX_GALLERY_VIDEOS} videos.` });
  }
  const file = req.file;
  if (!file || !file.buffer || !file.buffer.length) {
    return res.status(400).json({ error: 'Choose an MP4 or WebM video to upload.' });
  }
  const originalName = String(file.originalname || '').split(/[\\/]/).pop();
  // The name and the MIME type come from the browser. Read the file bytes to
  // be sure the file is really an MP4 or a WebM before it is stored.
  const contentType = detectVideoType(file.buffer);
  if (!contentType) {
    return res.status(400).json({ error: 'Videos must be MP4 or WebM files.' });
  }
  const extension = contentType === 'video/webm' ? 'webm' : 'mp4';
  const base = originalName.replace(/\.[^.]*$/, '').trim().slice(0, 100) || 'pack-video';
  const filename = `${base}.${extension}`;
  const storageId = await storeVideoBuffer(file.buffer, filename, contentType);
  pack.galleryVideos.push({ storageId, filename, contentType, size: file.buffer.length });
  try {
    await pack.save();
  } catch (error) {
    await deleteVideo(storageId).catch(() => {});
    throw error;
  }
  return res.status(201).json({
    video: { id: String(storageId), url: `/packs/${pack._id}/video/${storageId}`, filename, contentType, size: file.buffer.length },
    count: pack.galleryVideos.length,
  });
}));

router.delete('/api/gallery/video/:videoId', apiLimiter, requireApiAccount, handleApi(async (req, res) => {
  const session = viewer(req);
  const packId = String((req.query && req.query.packId) || (req.body && req.body.packId) || '');
  const pack = mongoose.isValidObjectId(packId) ? await Pack.findById(packId) : null;
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  if (!isPackOwner(pack, session)) {
    return res.status(403).json({ error: 'You can only remove videos from your own pack.' });
  }
  const videoId = String(req.params.videoId || '');
  const video = (pack.galleryVideos || []).find((item) => String(item.storageId) === videoId);
  if (!video) return res.status(404).json({ error: 'Video not found.' });
  const storageId = video.storageId;
  pack.galleryVideos = (pack.galleryVideos || []).filter((item) => String(item.storageId) !== videoId);
  await pack.save();
  await deleteVideo(storageId).catch(() => {});
  return res.json({ removed: videoId, count: pack.galleryVideos.length });
}));

module.exports = router;
