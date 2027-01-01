// Community and creator features: collections, follows, saved searches,
// updates, reports, requests and the creator analytics summary.

const crypto = require('crypto');
const mongoose = require('mongoose');
const Pack = require('../../models/Pack');
const { PUBLIC_PACK_FILTER, getPackById, isPackOwner, searchPacks, countSearchResults, summarizeRatings } = require('./packService');
const {
  Collection, Follow, SavedSearch, PackUpdate, IssueReport, PackRequest, PackEvent,
} = require('../../models/Studio');
const { getAccountCollection } = require('./accountStore');
const { getAccountById } = require('./accountService');
const { limitsFor, planFor } = require('./entitlements');

const REPORT_CATEGORIES = ['broken-texture', 'wrong-version', 'stolen-work', 'broken-file', 'other'];
const REPORT_LABELS = {
  'broken-texture': 'Broken texture',
  'wrong-version': 'Wrong version',
  'stolen-work': 'Stolen work',
  'broken-file': 'Broken file',
  other: 'Other',
};

function clean(value, max = 200) {
  return String(value === undefined || value === null ? '' : value).trim().slice(0, max);
}

function validId(id) {
  return mongoose.isValidObjectId(id);
}

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function slugify(value) {
  return clean(value, 60).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'collection';
}

// ---- Collections ----

async function listCollections(ownerId) {
  return Collection.find({ ownerId: String(ownerId) }).sort({ createdAt: -1 }).lean();
}

async function createCollection(ownerId, ownerName, input = {}) {
  const name = clean(input.name, 60);
  if (name.length < 2) throw httpError('Give the collection a name of at least 2 characters.');
  const description = clean(input.description, 240);
  const slug = `${slugify(name)}-${crypto.randomBytes(3).toString('hex')}`;
  return Collection.create({
    ownerId: String(ownerId),
    ownerName: clean(ownerName, 40),
    name,
    description,
    slug,
    isPublic: Boolean(input.isPublic),
    packIds: [],
  });
}

async function updateCollection(ownerId, id, input = {}) {
  if (!validId(id)) throw httpError('Collection not found.', 404);
  const changes = {};
  if (input.name !== undefined) {
    const name = clean(input.name, 60);
    if (name.length < 2) throw httpError('Give the collection a name of at least 2 characters.');
    changes.name = name;
  }
  if (input.description !== undefined) changes.description = clean(input.description, 240);
  if (input.isPublic !== undefined) changes.isPublic = Boolean(input.isPublic);
  const updated = await Collection.findOneAndUpdate(
    { _id: id, ownerId: String(ownerId) },
    { $set: changes },
    { new: true }
  ).lean();
  if (!updated) throw httpError('Collection not found.', 404);
  return updated;
}

async function deleteCollection(ownerId, id) {
  if (!validId(id)) throw httpError('Collection not found.', 404);
  const result = await Collection.deleteOne({ _id: id, ownerId: String(ownerId) });
  if (!result.deletedCount) throw httpError('Collection not found.', 404);
  return { deleted: true };
}

async function addPackToCollection(ownerId, id, packId) {
  if (!validId(id) || !validId(packId)) throw httpError('Collection or pack not found.', 404);
  const pack = await Pack.findOne({ _id: packId, ...PUBLIC_PACK_FILTER }).select('_id').lean();
  if (!pack) throw httpError('Pack not found.', 404);
  const updated = await Collection.findOneAndUpdate(
    { _id: id, ownerId: String(ownerId) },
    { $addToSet: { packIds: String(packId) } },
    { new: true }
  ).lean();
  if (!updated) throw httpError('Collection not found.', 404);
  return updated;
}

async function removePackFromCollection(ownerId, id, packId) {
  if (!validId(id)) throw httpError('Collection not found.', 404);
  const updated = await Collection.findOneAndUpdate(
    { _id: id, ownerId: String(ownerId) },
    { $pull: { packIds: String(packId) } },
    { new: true }
  ).lean();
  if (!updated) throw httpError('Collection not found.', 404);
  return updated;
}

async function getCollectionBySlug(slug, viewerId) {
  const value = clean(slug, 80);
  if (!value) return null;
  const collection = await Collection.findOne({ slug: value }).lean();
  if (!collection) return null;
  if (!collection.isPublic && String(collection.ownerId) !== String(viewerId || '')) return null;
  return collection;
}

// ---- Follows ----

function normalizeCreator(value) {
  const name = clean(value, 40).toLowerCase().replace(/^@/, '');
  if (!/^[a-z0-9_.-]{2,40}$/.test(name)) throw httpError('Choose a creator to follow.');
  return name;
}

async function setFollow(followerId, creatorValue, follow) {
  const creator = normalizeCreator(creatorValue);
  if (String(followerId) === creator) throw httpError('You cannot follow yourself.');
  if (follow === false) {
    await Follow.deleteOne({ followerId: String(followerId), creator });
  } else {
    await Follow.updateOne(
      { followerId: String(followerId), creator },
      { $setOnInsert: { followerId: String(followerId), creator } },
      { upsert: true }
    );
  }
  // The display name keeps the case a creator uses on the site.
  const account = creator ? await sampleAccountName(creator) : '';
  const followers = await Follow.countDocuments({ creator });
  return { following: follow !== false, creator, followers, creatorName: account || creator };
}

async function sampleAccount(username) {
  try {
    return await (await getAccountCollection()).findOne(
      { username: String(username).toLowerCase() },
      { projection: { username: 1, displayName: 1 } }
    );
  } catch (error) {
    return null;
  }
}

async function sampleAccountName(username) {
  const account = await sampleAccount(username);
  return account ? (account.displayName || account.username) : '';
}

async function isFollowing(followerId, creatorValue) {
  if (!followerId) return false;
  const creator = clean(creatorValue, 40).toLowerCase().replace(/^@/, '');
  if (!creator) return false;
  return Boolean(await Follow.exists({ followerId: String(followerId), creator }));
}

async function listFollowing(followerId) {
  const rows = await Follow.find({ followerId: String(followerId) }).sort({ createdAt: -1 }).lean();
  return Promise.all(rows.map(async (row) => {
    const account = await sampleAccount(row.creator);
    const displayName = account ? (account.displayName || account.username) : row.creator;
    // Packs record the account's username as the uploader, so the pack lookup
    // uses the username while the page shows the display name.
    const packs = await Pack.find({ ...PUBLIC_PACK_FILTER, uploader: { $regex: `^${escapeRegex(row.creator)}$`, $options: 'i' } })
      .select('_id name downloads createdAt')
      .lean();
    return {
      creator: row.creator,
      displayName,
      followedAt: row.createdAt,
      packCount: packs.length,
      downloads: packs.reduce((total, pack) => total + (pack.downloads || 0), 0),
    };
  }));
}

async function creatorStats(creatorValue, viewerId) {
  const creator = clean(creatorValue, 40).toLowerCase().replace(/^@/, '');
  if (!creator) return { followers: 0, following: false, packCount: 0, downloads: 0 };
  const displayName = await sampleAccountName(creator);
  const packs = await Pack.find({ ...PUBLIC_PACK_FILTER, uploader: { $regex: `^${escapeRegex(creator)}$`, $options: 'i' } })
    .select('downloads')
    .lean();
  return {
    creator,
    displayName: displayName || creator,
    followers: await Follow.countDocuments({ creator }),
    following: await isFollowing(viewerId, creator),
    packCount: packs.length,
    downloads: packs.reduce((total, pack) => total + (pack.downloads || 0), 0),
  };
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// New packs from creators this account follows, newest first.
async function followingFeed(followerId, limit = 24) {
  const rows = await Follow.find({ followerId: String(followerId) }).lean();
  if (!rows.length) return { creators: [], packs: [] };
  // Packs store the account username in `uploader`; follow rows hold the same
  // lowercase username, so one case-insensitive match per creator is enough.
  const names = rows.map((row) => row.creator);
  const packs = await Pack.find({
    ...PUBLIC_PACK_FILTER,
    $or: names.map((name) => ({ uploader: { $regex: `^${escapeRegex(name)}$`, $options: 'i' } })),
  })
    .select('-ratings')
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  // The feed only needs the pack rows; the following page gets display names
  // from listFollowing().
  return { creators: names, packs };
}

// ---- Saved searches and alerts ----

function normalizeQuery(value) {
  const query = clean(value, 100).replace(/\s+/g, ' ');
  if (query.length < 2) throw httpError('Saved searches need at least 2 characters.');
  return query;
}

async function saveSearch(accountId, queryValue) {
  const query = normalizeQuery(queryValue);
  const existing = await SavedSearch.findOne({ accountId: String(accountId), query }).lean();
  if (existing) {
    const updated = await SavedSearch.findByIdAndUpdate(
      existing._id,
      { $set: { alertsOn: true } },
      { new: true }
    ).lean();
    return { search: updated, created: false };
  }
  const account = await getAccountById(String(accountId)).catch(() => null);
  const limit = limitsFor(planFor(account)).savedSearches;
  if (limit !== null && limit !== undefined) {
    const count = await SavedSearch.countDocuments({ accountId: String(accountId) });
    if (count >= limit) {
      throw httpError(`Your plan lets you keep ${limit} saved searches. Upgrade to save more.`, 403);
    }
  }
  const search = await SavedSearch.create({ accountId: String(accountId), query, lastSeenAt: new Date() });
  return { search: search.toObject(), created: true };
}

async function deleteSavedSearch(accountId, id) {
  if (!validId(id)) throw httpError('Saved search not found.', 404);
  const result = await SavedSearch.deleteOne({ _id: id, accountId: String(accountId) });
  if (!result.deletedCount) throw httpError('Saved search not found.', 404);
  return { deleted: true };
}

async function markSavedSearchSeen(accountId, id) {
  if (!validId(id)) throw httpError('Saved search not found.', 404);
  const updated = await SavedSearch.findOneAndUpdate(
    { _id: id, accountId: String(accountId) },
    { $set: { lastSeenAt: new Date() } },
    { new: true }
  ).lean();
  if (!updated) throw httpError('Saved search not found.', 404);
  return updated;
}

// One saved search with its total matches and the packs that went live since
// the account last opened the alert list.
async function savedSearchWithMatches(saved) {
  const [total, results] = await Promise.all([
    countSearchResults(saved.query).catch(() => 0),
    searchPacks(saved.query, { limit: 100 }).catch(() => []),
  ]);
  const seen = new Date(saved.lastSeenAt || 0).getTime();
  const fresh = results
    .filter((pack) => new Date(pack.createdAt || 0).getTime() > seen)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return {
    ...saved,
    total,
    newCount: saved.alertsOn ? fresh.length : 0,
    newPacks: saved.alertsOn ? fresh.slice(0, 6) : [],
  };
}

async function listSavedSearchAlerts(accountId) {
  const rows = await SavedSearch.find({ accountId: String(accountId) }).sort({ createdAt: -1 }).lean();
  return Promise.all(rows.map(savedSearchWithMatches));
}

// ---- Pack updates and changelog ----

async function addPackUpdate(pack, versionValue, notesValue, authorName) {
  const version = clean(versionValue, 30);
  const notes = clean(notesValue, 1000);
  if (!version) throw httpError('Add a version, such as 1.2.');
  if (!/^[a-z0-9._ -]+$/i.test(version)) throw httpError('Use letters, numbers, dots, dashes or spaces in the version.');
  if (notes.length < 2) throw httpError('Write a short note about what changed.');
  const update = await PackUpdate.create({
    packId: pack._id,
    version,
    notes,
    createdBy: clean(authorName, 40),
  });
  return update.toObject();
}

async function listPackUpdates(packId) {
  if (!validId(packId)) return [];
  return PackUpdate.find({ packId }).sort({ createdAt: -1 }).lean();
}

// ---- Issue reports ----

async function reportPack(pack, reporter, input = {}) {
  const category = REPORT_CATEGORIES.includes(input.category) ? input.category : 'other';
  const body = clean(input.body, 800);
  if (category === 'other' && body.length < 5) throw httpError('Describe the issue in a few words.');
  const report = await IssueReport.create({
    packId: pack._id,
    reporterId: reporter && reporter.accountId ? String(reporter.accountId) : '',
    reporterName: clean(reporter && reporter.username ? reporter.username : 'Guest', 40),
    category,
    body,
  });
  return { ...report.toObject(), categoryLabel: REPORT_LABELS[category] };
}

async function listPackReports(packId, options = {}) {
  if (!validId(packId)) return [];
  const query = { packId };
  if (!options.includeResolved) query.status = 'open';
  return IssueReport.find(query).sort({ createdAt: -1 }).limit(50).lean();
}

async function resolveReport(issueId, pack, actor) {
  if (!validId(issueId)) throw httpError('Report not found.', 404);
  const report = await IssueReport.findById(issueId);
  if (!report) throw httpError('Report not found.', 404);
  const isOwner = isPackOwner(pack, { accountId: actor.id, username: actor.username });
  if (!isOwner && !actor.isAdmin) throw httpError('Only the pack owner or a moderator can close this report.', 403);
  report.status = 'resolved';
  report.resolvedBy = clean(actor.username || 'moderator', 40);
  report.resolvedAt = new Date();
  await report.save();
  return report.toObject();
}

// ---- Request board ----

async function listRequests({ status = 'all', sort = 'votes' } = {}) {
  const query = {};
  if (['open', 'claimed', 'fulfilled'].includes(status)) query.status = status;
  const sortBy = sort === 'new' ? { createdAt: -1 } : { createdAt: -1 };
  const rows = await PackRequest.find(query).sort(sortBy).limit(100).lean();
  rows.sort((a, b) => {
    if (sort === 'new') return new Date(b.createdAt) - new Date(a.createdAt);
    const statusOrder = { open: 0, claimed: 1, fulfilled: 2 };
    return (statusOrder[a.status] - statusOrder[b.status]) || ((b.votes || []).length - (a.votes || []).length) || (new Date(b.createdAt) - new Date(a.createdAt));
  });
  return rows;
}

async function createRequest(account, input = {}) {
  const title = clean(input.title, 90);
  if (title.length < 4) throw httpError('Give the request a title of at least 4 characters.');
  const resolution = clean(input.resolution, 20);
  const tags = clean(input.tags, 80).split(/[,\s]+/).map((tag) => tag.trim().toLowerCase()).filter(Boolean).slice(0, 5);
  const request = await PackRequest.create({
    authorId: String(account.accountId),
    authorName: clean(account.username, 40),
    title,
    description: clean(input.description, 800),
    resolution,
    tags,
  });
  return request.toObject();
}

async function toggleRequestVote(accountId, requestId) {
  if (!validId(requestId)) throw httpError('Request not found.', 404);
  const request = await PackRequest.findById(requestId);
  if (!request) throw httpError('Request not found.', 404);
  if (request.status === 'fulfilled') throw httpError('This request is already fulfilled.');
  const voter = String(accountId);
  const has = (request.votes || []).map(String).includes(voter);
  request.votes = has ? request.votes.filter((id) => String(id) !== voter) : [...(request.votes || []), voter];
  await request.save();
  return { voted: !has, votes: request.votes.length, id: String(request._id) };
}

async function claimRequest(account, requestId) {
  if (!validId(requestId)) throw httpError('Request not found.', 404);
  const request = await PackRequest.findById(requestId);
  if (!request) throw httpError('Request not found.', 404);
  if (request.status === 'fulfilled') throw httpError('This request is already fulfilled.');
  if (request.claimedBy && request.claimedBy !== String(account.accountId)) {
    throw httpError('Another creator already claimed this request.', 409);
  }
  request.claimedBy = String(account.accountId);
  request.claimerName = clean(account.username, 40);
  request.status = 'claimed';
  await request.save();
  return request.toObject();
}

async function fulfillRequest(account, requestId, packId) {
  if (!validId(requestId)) throw httpError('Request not found.', 404);
  const request = await PackRequest.findById(requestId);
  if (!request) throw httpError('Request not found.', 404);
  if (request.claimedBy !== String(account.accountId)) {
    throw httpError('Claim this request before you mark it fulfilled.', 403);
  }
  let linkedPackId = '';
  if (packId) {
    const pack = validId(packId) ? await Pack.findOne({ _id: packId, ...PUBLIC_PACK_FILTER }).select('_id').lean() : null;
    if (!pack) throw httpError('Choose an approved pack to link.');
    linkedPackId = String(pack._id);
  }
  request.status = 'fulfilled';
  request.packId = linkedPackId;
  request.fulfilledAt = new Date();
  await request.save();
  return request.toObject();
}

// ---- Creator analytics ----

function startOfDay(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

// Day keys use local time for both the empty buckets and the events, so a
// server east or west of UTC never files today's event under another day.
function dayKey(date) {
  const value = new Date(date);
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${value.getFullYear()}-${month}-${day}`;
}

async function creatorAnalytics(accountId, username, days = 7) {
  const owner = String(accountId || '');
  const match = { $or: [{ uploaderId: owner }] };
  if (username) match.$or.push({ uploader: String(username) });
  const packs = await Pack.find(match)
    .select('-ratings')
    .sort({ createdAt: -1 })
    .lean();
  const ids = packs.map((pack) => pack._id);
  const favoriteCounts = new Map();
  if (ids.length) {
    try {
      const rows = await (await getAccountCollection()).aggregate([
        { $unwind: '$savedPacks' },
        { $match: { savedPacks: { $in: ids.map(String) } } },
        { $group: { _id: '$savedPacks', count: { $sum: 1 } } },
      ]).toArray();
      rows.forEach((row) => favoriteCounts.set(String(row._id), row.count));
    } catch (error) {
      // A missing account database must not hide the pack totals.
    }
  }

  const span = Math.max(1, Math.min(30, Number(days) || 7));
  const today = startOfDay(new Date());
  const firstDay = new Date(today.getTime() - (span - 1) * 24 * 60 * 60 * 1000);
  const dayKeys = [];
  for (let i = 0; i < span; i += 1) {
    const day = new Date(firstDay.getTime() + i * 24 * 60 * 60 * 1000);
    dayKeys.push(dayKey(day));
  }
  const daily = new Map(dayKeys.map((key) => [key, { date: key, views: 0, downloads: 0 }]));
  if (ids.length) {
    const events = await PackEvent.find({ ownerId: owner, createdAt: { $gte: firstDay } }).select('type createdAt').lean();
    events.forEach((event) => {
      const key = dayKey(event.createdAt);
      const row = daily.get(key);
      const field = event.type === 'view' ? 'views' : 'downloads';
      if (row) row[field] = (row[field] || 0) + 1;
    });
  }

  const rows = packs.map((pack) => ({
    id: String(pack._id),
    name: pack.name,
    thumbnail: pack.thumbnailStorageId ? `/packs/${pack._id}/thumbnail` : (pack.thumbnail || '/images/default-thumbnail.svg'),
    status: pack.status || 'approved',
    resolution: pack.resolution || '',
    downloads: pack.downloads || 0,
    views: pack.views || 0,
    likes: (pack.likedBy || []).length,
    favorites: favoriteCounts.get(String(pack._id)) || 0,
    ratingAverage: pack.ratingAverage || 0,
    ratingCount: pack.ratingCount || 0,
    createdAt: pack.createdAt,
    updatedAt: pack.updatedAt,
  }));

  const totals = rows.reduce((sum, row) => ({
    views: sum.views + row.views,
    downloads: sum.downloads + row.downloads,
    likes: sum.likes + row.likes,
    favorites: sum.favorites + row.favorites,
    ratings: sum.ratings + row.ratingCount,
  }), { views: 0, downloads: 0, likes: 0, favorites: 0, ratings: 0 });

  const weighted = rows.filter((row) => row.ratingCount > 0);
  const ratingVotes = weighted.reduce((total, row) => total + row.ratingCount, 0);
  const averageRating = ratingVotes
    ? Math.round((weighted.reduce((total, row) => total + row.ratingAverage * row.ratingCount, 0) / ratingVotes) * 10) / 10
    : 0;

  return {
    days: span,
    totals: { ...totals, averageRating },
    daily: [...daily.values()],
    packs: rows,
    topPack: rows.slice().sort((a, b) => b.downloads - a.downloads || b.views - a.views)[0] || null,
  };
}

async function logPackEvent(pack, type) {
  if (!pack || !validId(pack._id) || !['view', 'download'].includes(type)) return;
  try {
    await PackEvent.create({ packId: pack._id, ownerId: String(pack.uploaderId || ''), type });
  } catch (error) {
    // The event log only feeds a chart; the pack action must still succeed.
  }
}

module.exports = {
  REPORT_CATEGORIES,
  REPORT_LABELS,
  listCollections,
  createCollection,
  updateCollection,
  deleteCollection,
  addPackToCollection,
  removePackFromCollection,
  getCollectionBySlug,
  setFollow,
  isFollowing,
  listFollowing,
  creatorStats,
  followingFeed,
  saveSearch,
  deleteSavedSearch,
  markSavedSearchSeen,
  listSavedSearchAlerts,
  addPackUpdate,
  listPackUpdates,
  reportPack,
  listPackReports,
  resolveReport,
  listRequests,
  createRequest,
  toggleRequestVote,
  claimRequest,
  fulfillRequest,
  creatorAnalytics,
  logPackEvent,
};
