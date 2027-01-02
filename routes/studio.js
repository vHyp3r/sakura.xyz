// Studio: the pages and JSON endpoints for the twelve new features.
//
// Page routes render EJS. JSON routes live under /studio/api and are called by
// public/js/studio.js through the shared CSRF fetch wrapper.

const express = require('express');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const Pack = require('../models/Pack');
const { getPacks, getPacksByIds, getPackById, thumbnailUrl, isPackApproved, incrementDownloads, deleteThumbnail, storeThumbnailBuffer, getMyRatings, PUBLIC_PACK_FILTER } = require('../src/services/packService');
const { getAccountSession } = require('../src/services/accountAuth');
const { getAdminSession } = require('../src/services/adminAuth');
const { inspectPackCached, checkOnly, previewOnly, buildPackBundle } = require('../src/services/packArchive');
const studio = require('../src/services/studioService');
const packTools = require('../src/services/packTools');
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
  return Boolean(session && pack.uploaderId && String(pack.uploaderId) === String(session.accountId));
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
    return res.render('studio/compare', {
      title: 'Compare Texture Packs | Sakura',
      active: 'studio',
      ids,
      rows,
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
  if (!pack.uploaderId || String(pack.uploaderId) !== String(session.accountId)) {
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
      ? await Pack.find({ $or: [{ uploaderId: viewerId }, { uploader: session.username }] }).select('_id name').sort({ createdAt: -1 }).lean()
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

router.get('/download-list', async (req, res, next) => {
  try {
    const ids = validIds(req.query.ids).slice(0, 12);
    const packs = orderPacks(await getPacksByIds(ids), ids);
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
  const ids = validIds(req.body && req.body.ids).slice(0, 12);
  if (!ids.length) return res.status(400).json({ error: 'Choose at least one pack.' });
  const packs = orderPacks(await getPacksByIds(ids), ids);
  if (!packs.length) return res.status(404).json({ error: 'None of those packs are available.' });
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
    const owned = await Pack.find({ $or: [{ uploaderId: String(session.accountId) }, { uploader: session.username }] })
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
  if (!pack.uploaderId || String(pack.uploaderId) !== String(session.accountId)) {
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
  const storageId = await storeThumbnailBuffer(buffer, 'cover-studio.jpg', 'image/jpeg');
  const oldThumbnail = pack.thumbnailStorageId;
  pack.thumbnailStorageId = storageId;
  pack.thumbnail = 'cover-studio.jpg';
  await pack.save();
  if (oldThumbnail) await deleteThumbnail(oldThumbnail).catch(() => {});
  res.json({ url: `/packs/${pack._id}/thumbnail?v=${Date.now()}`, id: String(storageId) });
}));

// ---- 13-20 Pack tools ----

function pickerPack(pack) {
  return {
    id: String(pack._id),
    name: pack.name,
    uploader: pack.uploader || 'Anonymous',
    resolution: pack.resolution || '',
    thumbnail: thumbnailUrl(pack),
    fileSize: Number(pack.fileSize) || 0,
  };
}

async function toolContext(req) {
  const session = viewer(req);
  const rows = await getPacks({ limit: 48 });
  const wanted = String(req.query.pack || '');
  let selected = null;
  let selectedPack = null;
  if (wanted) {
    const pack = await getPackById(wanted);
    if (canViewPack(pack, req)) {
      selectedPack = pack;
      selected = pickerPack(pack);
    }
  }
  return {
    packs: rows.map(pickerPack),
    selected,
    selectedPack,
    signedIn: Boolean(session),
    csrfToken: pageToken(req),
  };
}

async function requireViewablePack(req, id) {
  const pack = await getPackById(id);
  if (!canViewPack(pack, req)) throw Object.assign(new Error('Pack not found.'), { status: 404 });
  return pack;
}

function sendZip(res, output) {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${String(output.filename || 'sakura-pack.zip').replace(/["\\]/g, '')}"`);
  return res.send(output.buffer);
}

router.get('/viewer', async (req, res, next) => {
  try {
    const context = await toolContext(req);
    return res.render('studio/viewer', {
      title: 'Texture Viewer | Sakura',
      active: 'studio',
      packs: context.packs,
      selected: context.selected,
      signedIn: context.signedIn,
      csrfToken: context.csrfToken,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/api/packs/:id/textures', apiLimiter, handleApi(async (req, res) => {
  const pack = await requireViewablePack(req, req.params.id);
  const data = await packTools.listTextures(pack);
  res.json({ pack: { id: String(pack._id), name: pack.name }, ...data });
}));

router.get('/api/packs/:id/texture', handleApi(async (req, res) => {
  const pack = await requireViewablePack(req, req.params.id);
  const buffer = await packTools.readTexture(pack, req.query.name);
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'private, max-age=60');
  return res.send(buffer);
}));

router.get('/recolor', async (req, res, next) => {
  try {
    const context = await toolContext(req);
    return res.render('studio/recolor', {
      title: 'Recolor Studio | Sakura',
      active: 'studio',
      packs: context.packs,
      selected: context.selected,
      groups: packTools.TEXTURE_GROUPS,
      signedIn: context.signedIn,
      csrfToken: context.csrfToken,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/api/tools/recolor', apiLimiter, handleApi(async (req, res) => {
  const pack = await requireViewablePack(req, req.body && req.body.packId);
  const output = await packTools.recolorPack(pack, req.body || {});
  return sendZip(res, output);
}));

router.get('/shrink', async (req, res, next) => {
  try {
    const context = await toolContext(req);
    return res.render('studio/shrink', {
      title: 'Pack Shrinker | Sakura',
      active: 'studio',
      packs: context.packs,
      selected: context.selected,
      signedIn: context.signedIn,
      csrfToken: context.csrfToken,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/api/tools/shrink', apiLimiter, handleApi(async (req, res) => {
  const pack = await requireViewablePack(req, req.body && req.body.packId);
  const output = await packTools.shrinkPack(pack, req.body || {});
  res.setHeader('X-Result-Json', '1');
  res.setHeader('X-Shrink-Stats', JSON.stringify({
    beforeBytes: output.beforeBytes,
    afterBytes: output.afterBytes,
    dropped: output.dropped,
    resized: output.resized,
    recompressed: output.recompressed,
    filename: output.filename,
  }));
  return sendZip(res, output);
}));

router.get('/mixer', async (req, res, next) => {
  try {
    const context = await toolContext(req);
    return res.render('studio/mixer', {
      title: 'Pack Mixer | Sakura',
      active: 'studio',
      packs: context.packs,
      selected: context.selected,
      signedIn: context.signedIn,
      csrfToken: context.csrfToken,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/api/tools/mix', apiLimiter, handleApi(async (req, res) => {
  const ids = validIds(req.body && req.body.ids).slice(0, 6);
  if (ids.length < 2) return res.status(400).json({ error: 'Choose at least two packs to mix.' });
  const packs = orderPacks(await getPacksByIds(ids), ids);
  if (packs.length < 2) return res.status(404).json({ error: 'Those pack files are not available.' });
  const output = await packTools.mixPacks(packs, req.body && req.body.name);
  res.setHeader('X-Mix-Stats', JSON.stringify({ files: output.files, stats: output.stats, filename: output.filename }));
  return sendZip(res, output);
}));

router.get('/tweaks', async (req, res, next) => {
  try {
    const context = await toolContext(req);
    return res.render('studio/tweaks', {
      title: 'PvP Tweaks | Sakura',
      active: 'studio',
      packs: context.packs,
      selected: context.selected,
      tweaks: packTools.TWEAKS,
      signedIn: context.signedIn,
      csrfToken: context.csrfToken,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/api/tools/tweaks', apiLimiter, handleApi(async (req, res) => {
  const pack = await requireViewablePack(req, req.body && req.body.packId);
  const output = await packTools.pvpTweaks(pack, req.body || {});
  res.setHeader('X-Tweak-Stats', JSON.stringify({ changed: output.changed, counts: output.counts, filename: output.filename }));
  return sendZip(res, output);
}));

router.get('/designer', (req, res) => {
  res.render('studio/designer', {
    title: 'Pack Designer | Sakura',
    active: 'studio',
    signedIn: Boolean(viewer(req)),
    csrfToken: pageToken(req),
  });
});

router.get('/skins', (req, res) => {
  res.render('studio/skins', {
    title: 'Skin Tools | Sakura',
    active: 'studio',
    signedIn: Boolean(viewer(req)),
    csrfToken: pageToken(req),
  });
});

router.get('/text', (req, res) => {
  res.render('studio/text', {
    title: 'Minecraft Text Tools | Sakura',
    active: 'studio',
    signedIn: Boolean(viewer(req)),
    csrfToken: pageToken(req),
  });
});

module.exports = router;
