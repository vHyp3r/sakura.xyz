const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const Pack = require('../../models/Pack');
const PackView = require('../../models/PackView');
const { rowWeight, voteWeight } = require('../lib/ratingWeight');
const { getAccountCollection } = require('./accountStore');

function normalizeTags(tags) {
  const values = Array.isArray(tags) ? tags : String(tags || '').split(',');
  return [...new Set(values
    .map((tag) => String(tag).trim().toLowerCase().replace(/\s+/g, '-'))
    .filter((tag) => /^[a-z0-9][a-z0-9-]{0,23}$/.test(tag)))]
    .slice(0, 10);
}

// Moderation: only approved packs are public. Packs predating the queue have no
// status field at all, and a missing field compares equal to null, so they keep
// showing up in the library instead of vanishing on deploy.
const PUBLIC_PACK_FILTER = { status: { $in: ['approved', null] } };

function isPackApproved(pack) {
  return !pack || !pack.status || pack.status === 'approved';
}

// The gallery is paged: every caller asks for the page it renders, so a large
// library never travels in one response and the home page does not load
// thousands of documents to show six.
const PAGE_SIZE = 24;

// A card needs only a small set of fields. The query returns exactly these, so
// large fields stay in the database: the votes, the comments, the like lists,
// and the old inline `thumbnailData` images that predate GridFS. Pulling those
// into the app for a list made the home page and the library very slow.
const CARD_FIELDS = Object.freeze({
  name: 1,
  description: 1,
  resolution: 1,
  category: 1,
  tags: 1,
  uploader: 1,
  uploaderId: 1,
  thumbnail: 1,
  thumbnailStorageId: 1,
  file: 1,
  fileStorageId: 1,
  javaFile: 1,
  javaFileStorageId: 1,
  originalFileName: 1,
  originalJavaFileName: 1,
  bedrockVersion: 1,
  javaVersion: 1,
  downloads: 1,
  views: 1,
  fileSize: 1,
  ratingAverage: 1,
  ratingCount: 1,
  isPort: 1,
  isRecolor: 1,
  status: 1,
  reviewedBy: 1,
  reviewedAt: 1,
  createdAt: 1,
  updatedAt: 1,
});

// The fields a find query projects for a list row. It leaves out the same
// large fields as CARD_FIELDS.
const CARD_SELECT = Object.keys(CARD_FIELDS).join(' ');

// An old pack can still have its thumbnail inline in `thumbnailData`. The list
// query does not send that string, only a true/false flag, so the card still
// asks the thumbnail route for the image.
const LEGACY_THUMBNAIL_FIELD = {
  hasLegacyThumbnail: {
    $cond: [
      { $eq: [{ $type: '$thumbnailData' }, 'string'] },
      { $gt: [{ $strLenCP: '$thumbnailData' }, 0] },
      false,
    ],
  },
};

const UPLOADER_PACK_FIELDS = Object.freeze({
  name: 1,
  uploader: 1,
  uploaderId: 1,
  thumbnail: 1,
  thumbnailStorageId: 1,
  status: 1,
  ratingAverage: 1,
  ratingCount: 1,
  downloads: 1,
  views: 1,
  likedBy: 1,
  createdAt: 1,
});

function cardProjectionStage() {
  return { $project: { ...CARD_FIELDS, ...LEGACY_THUMBNAIL_FIELD } };
}

async function getPacks({ limit = PAGE_SIZE, skip = 0 } = {}) {
  return Pack.aggregate([
    { $match: PUBLIC_PACK_FILTER },
    { $sort: { createdAt: -1, _id: -1 } },
    { $skip: Math.max(0, Number(skip) || 0) },
    { $limit: Math.max(1, Number(limit) || PAGE_SIZE) },
    cardProjectionStage(),
  ]);
}

// The "Top rated" list: a pack needs a few votes before it can lead, so one
// 5-star vote does not sit above a pack with two hundred votes.
const TOP_RATED_MIN_VOTES = 3;

async function getTopRatedPacks({ limit = PAGE_SIZE, skip = 0, minVotes = TOP_RATED_MIN_VOTES } = {}) {
  return Pack.aggregate([
    { $match: { ...PUBLIC_PACK_FILTER, ratingCount: { $gte: Math.max(1, Number(minVotes) || 1) } } },
    { $sort: { ratingAverage: -1, ratingCount: -1, createdAt: -1, _id: -1 } },
    { $skip: Math.max(0, Number(skip) || 0) },
    { $limit: Math.max(1, Number(limit) || PAGE_SIZE) },
    cardProjectionStage(),
  ]);
}

async function countTopRatedPacks(minVotes = TOP_RATED_MIN_VOTES) {
  return Pack.countDocuments({
    ...PUBLIC_PACK_FILTER,
    ratingCount: { $gte: Math.max(1, Number(minVotes) || 1) },
  });
}

async function countPacks() {
  return Pack.countDocuments(PUBLIC_PACK_FILTER);
}

async function getPackById(id) {
  if (!mongoose.isValidObjectId(id)) {
    return null;
  }

  // The detail page never shows the old inline thumbnail string: the image is
  // served by /packs/:id/thumbnail. Leaving it out keeps a pack with a large
  // old thumbnail from loading slowly.
  const [pack] = await Pack.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(String(id)) } },
    { $set: LEGACY_THUMBNAIL_FIELD },
    { $unset: 'thumbnailData' },
  ]);
  return pack || null;
}

// The thumbnail route is the one caller that needs the old inline image bytes.
async function getPackThumbnailSource(id) {
  if (!mongoose.isValidObjectId(id)) {
    return null;
  }

  const [pack] = await Pack.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(String(id)) } },
    {
      $project: {
        status: 1,
        uploaderId: 1,
        thumbnail: 1,
        thumbnailStorageId: 1,
        thumbnailData: 1,
      },
    },
  ]);
  return pack || null;
}

async function getPacksByIds(ids) {
  const validIds = (Array.isArray(ids) ? ids : [])
    .filter((id) => mongoose.isValidObjectId(id));
  if (!validIds.length) return [];
  return Pack.aggregate([
    {
      $match: {
        ...PUBLIC_PACK_FILTER,
        _id: { $in: validIds.map((id) => new mongoose.Types.ObjectId(String(id))) },
      },
    },
    { $sort: { createdAt: -1, _id: -1 } },
    cardProjectionStage(),
  ]);
}

// The uploader's own packs, in any state, newest first. The account is matched
// by id and by username so packs uploaded before accounts were linked to
// uploads still show up. A limit of 0 returns every pack.
async function getPacksByUploader(accountId, username, { limit = 0 } = {}) {
  const owner = String(accountId || '');
  const name = String(username || '');
  const matches = [];
  if (owner) matches.push({ uploaderId: owner });
  if (name) matches.push({ uploader: name });
  if (!matches.length) return [];
  const max = Math.max(0, Number(limit) || 0);
  const pipeline = [
    { $match: matches.length === 1 ? matches[0] : { $or: matches } },
    { $sort: { createdAt: -1, _id: -1 } },
  ];
  if (max) pipeline.push({ $limit: max });
  pipeline.push({ $project: { ...UPLOADER_PACK_FIELDS, ...LEGACY_THUMBNAIL_FIELD } });
  return Pack.aggregate(pipeline);
}

async function createPack(packData) {
  return Pack.create({ ...packData, tags: normalizeTags(packData.tags) });
}

// The Discord message and attachment pairs that already have a pack, so a
// channel import run skips them and can be run again to import the next older
// batch. One message can hold several pack files.
async function getImportedDiscordAttachments(messageIds) {
  const list = (Array.isArray(messageIds) ? messageIds : []).map((id) => String(id || '').trim()).filter(Boolean);
  if (!list.length) return new Set();
  const rows = await Pack.find({ discordMessageId: { $in: list } })
    .select('discordMessageId discordAttachmentId')
    .lean();
  return new Set(rows.map((row) => `${row.discordMessageId}:${row.discordAttachmentId || ''}`));
}

// Pack archives and thumbnails live in separate GridFS buckets so a thumbnail
// can be migrated, replaced or inspected without touching the archive it belongs to.
const PACK_FILE_BUCKET = 'packFiles';
const PACK_THUMBNAIL_BUCKET = 'packThumbnails';
const DEFAULT_THUMBNAIL = '/images/default-thumbnail.svg';

function gridFsBucket(bucketName) {
  if (mongoose.connection.readyState !== 1) throw new Error('MongoDB must be connected to store files.');
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName });
}

function toObjectId(value) {
  if (!value) return null;
  if (value instanceof mongoose.Types.ObjectId) return value;
  if (!mongoose.isValidObjectId(value)) return null;
  try {
    return new mongoose.Types.ObjectId(String(value));
  } catch {
    return null;
  }
}

async function storeFileStream(bucketName, filePath, filename, contentType) {
  const bucket = gridFsBucket(bucketName);
  return new Promise((resolve, reject) => {
    const upload = bucket.openUploadStream(filename, { contentType });
    fs.createReadStream(filePath)
      .on('error', reject)
      .pipe(upload)
      .on('error', reject)
      .on('finish', () => resolve(upload.id));
  });
}

async function storeBuffer(bucketName, buffer, filename, contentType) {
  const bucket = gridFsBucket(bucketName);
  return new Promise((resolve, reject) => {
    const upload = bucket.openUploadStream(filename, { contentType });
    upload.on('error', reject).on('finish', () => resolve(upload.id));
    upload.end(buffer);
  });
}

async function storePackFile(filePath, filename, contentType = 'application/octet-stream') {
  return storeFileStream(PACK_FILE_BUCKET, filePath, filename, contentType);
}

async function storePackBuffer(buffer, filename, contentType = 'application/octet-stream') {
  return storeBuffer(PACK_FILE_BUCKET, buffer, filename, contentType);
}

// Thumbnails are stored as raw image bytes, so list and search queries never
// carry a base64 copy of the image on every pack.
async function storeThumbnailBuffer(buffer, filename, contentType = 'image/png') {
  return storeBuffer(PACK_THUMBNAIL_BUCKET, buffer, filename, contentType);
}

async function deleteStoredFile(bucketName, storageId) {
  if (!storageId || mongoose.connection.readyState !== 1) return false;
  const id = toObjectId(storageId);
  if (!id) return false;
  const bucket = gridFsBucket(bucketName);
  try {
    await bucket.delete(id);
    return true;
  } catch (error) {
    if (/not found|ENOENT|FileNotFound/i.test(String(error && error.message))) return false;
    throw error;
  }
}

async function deletePackFile(fileStorageId) {
  return deleteStoredFile(PACK_FILE_BUCKET, fileStorageId);
}

async function deleteThumbnail(thumbnailStorageId) {
  return deleteStoredFile(PACK_THUMBNAIL_BUCKET, thumbnailStorageId);
}

async function deleteLocalPackUpload(filePath) {
  const value = String(filePath || '').replace(/^\/+/, '');
  if (!value || value.startsWith('gridfs:')) return;

  const publicRoot = path.resolve(__dirname, '../../public');
  const uploadRoot = path.join(publicRoot, 'uploads');
  const resolved = path.resolve(publicRoot, value);
  if (!resolved.startsWith(`${uploadRoot}${path.sep}`)) return;

  try {
    await fs.promises.unlink(resolved);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function deletePack(id, ownerId) {
  if (!mongoose.isValidObjectId(id) || !ownerId) return null;

  const pack = await Pack.findOneAndDelete({
    _id: new mongoose.Types.ObjectId(String(id)),
    uploaderId: String(ownerId),
  }).lean();
  if (!pack) return null;

  const packId = String(pack._id);
  const cleanupWarnings = [];
  try {
    const { Collection, PackEvent, PackRequest, PackUpdate, IssueReport } = require('../../models/Studio');
    const cleanup = [
      ['pack views', () => PackView.deleteMany({ packId: pack._id })],
      ['creator events', () => PackEvent.deleteMany({ packId: pack._id })],
      ['pack updates', () => PackUpdate.deleteMany({ packId: pack._id })],
      ['issue reports', () => IssueReport.deleteMany({ packId: pack._id })],
      ['collections', () => Collection.updateMany({ packIds: packId }, { $pull: { packIds: packId } })],
      ['pack requests', () => PackRequest.updateMany({ packId }, { $set: { packId: '' } })],
      ['Bedrock file', () => deletePackFile(pack.fileStorageId)],
      ['Java file', () => deletePackFile(pack.javaFileStorageId)],
      ['thumbnail', () => deleteThumbnail(pack.thumbnailStorageId)],
      ['local Bedrock file', () => deleteLocalPackUpload(pack.file)],
      ['local Java file', () => deleteLocalPackUpload(pack.javaFile)],
      ['local thumbnail', () => deleteLocalPackUpload(pack.thumbnail)],
      ['saved and liked packs', async () => {
        const accountCollection = await getAccountCollection();
        await accountCollection.updateMany(
          { $or: [{ savedPacks: packId }, { likedPacks: packId }] },
          { $pull: { savedPacks: packId, likedPacks: packId } },
        );
      }],
    ];
    const results = await Promise.allSettled(cleanup.map(([, action]) => Promise.resolve().then(action)));
    results.forEach((result, index) => {
      if (result.status !== 'rejected') return;
      const [label] = cleanup[index];
      console.error(`Pack ${packId} was deleted, but ${label} cleanup failed:`, result.reason);
      cleanupWarnings.push(label);
    });
  } catch (error) {
    console.error(`Pack ${packId} was deleted, but cleanup could not be completed:`, error);
    cleanupWarnings.push('associated data and files');
  }

  return { id: packId, cleanupWarnings };
}

function hasStoredThumbnail(pack) {
  // thumbnailData is the pre-GridFS inline field; it is only read until
  // scripts/migrate-thumbnails.js has moved it into the thumbnail bucket. List
  // queries do not send that string, so they carry the hasLegacyThumbnail flag.
  return Boolean(pack && (pack.thumbnailStorageId || pack.thumbnailData || pack.hasLegacyThumbnail));
}

function thumbnailFallback(pack) {
  const value = pack && typeof pack.thumbnail === 'string' ? pack.thumbnail.trim() : '';
  // Only site paths and remote URLs work as an <img> src; a bare upload filename
  // would resolve against the current page instead of the image itself.
  return /^(?:\/|https?:\/\/)/i.test(value) ? value : DEFAULT_THUMBNAIL;
}

// One place decides which image a pack card, detail page or share preview asks
// for, so every view uses the GridFS thumbnail route whenever one exists.
function thumbnailUrl(pack) {
  if (!pack) return DEFAULT_THUMBNAIL;
  return hasStoredThumbnail(pack) ? `/packs/${pack._id}/thumbnail` : thumbnailFallback(pack);
}

async function getUploadUsage(accountId, since) {
  if (!accountId) return { count: 0, bytes: 0 };
  const [summary] = await Pack.aggregate([
    { $match: { uploaderId: String(accountId), createdAt: { $gte: since } } },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        bytes: { $sum: { $ifNull: ['$fileSize', 0] } },
      },
    },
  ]);
  return {
    count: summary ? summary.count : 0,
    bytes: summary ? summary.bytes : 0,
  };
}

async function findStoredFile(bucketName, storageId) {
  if (!storageId || mongoose.connection.readyState !== 1) return null;
  const id = toObjectId(storageId);
  if (!id) return null;
  const bucket = gridFsBucket(bucketName);
  const files = await bucket.find({ _id: id }).toArray();
  return files[0] ? { bucket, file: files[0] } : null;
}

async function getPackFileStream(fileStorageId) {
  return findStoredFile(PACK_FILE_BUCKET, fileStorageId);
}

async function getThumbnailStream(thumbnailStorageId) {
  return findStoredFile(PACK_THUMBNAIL_BUCKET, thumbnailStorageId);
}

async function getPopularPacks({ limit = PAGE_SIZE, skip = 0 } = {}) {
  return Pack.aggregate([
    { $match: PUBLIC_PACK_FILTER },
    { $sort: { downloads: -1, createdAt: -1, _id: -1 } },
    { $skip: Math.max(0, Number(skip) || 0) },
    { $limit: Math.max(1, Number(limit) || PAGE_SIZE) },
    cardProjectionStage(),
  ]);
}

// Random discovery used to load every pack just to pick one. $sample only
// picks from the whole collection when it runs first, and it cannot look inside
// a filter, so it still read every public pack on each visit. A count, then a
// skip to a random offset, reads one row and walks the index only.
async function getRandomPack() {
  const total = await countPacks();
  if (!total) return null;
  const [pack] = await Pack.find(PUBLIC_PACK_FILTER)
    .select('_id')
    .skip(Math.floor(Math.random() * total))
    .limit(1)
    .lean();
  return pack || null;
}

async function getPendingPacks(limit = 100) {
  return Pack.find({ status: 'pending' }).select(CARD_SELECT).sort({ createdAt: 1 }).limit(limit).lean();
}

async function getRecentlyReviewedPacks(limit = 10) {
  return Pack.find({ status: { $in: ['approved', 'rejected'] }, reviewedAt: { $ne: null } })
    .select(CARD_SELECT)
    .sort({ reviewedAt: -1 })
    .limit(limit)
    .lean();
}

async function getPackStatusCounts() {
  const rows = await Pack.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
  const counts = { pending: 0, approved: 0, rejected: 0, legacy: 0 };
  rows.forEach((row) => {
    if (row._id === null || row._id === undefined || !(row._id in counts)) counts.legacy += row.count;
    else counts[row._id] = row.count;
  });
  counts.public = counts.approved + counts.legacy;
  return counts;
}

async function setPackStatus(id, status, reviewedBy) {
  if (!mongoose.isValidObjectId(id) || !['approved', 'rejected'].includes(status)) return null;
  return Pack.findByIdAndUpdate(
    id,
    { $set: { status, reviewedBy: String(reviewedBy || 'admin'), reviewedAt: new Date() } },
    { new: true }
  ).lean();
}

// A tag is stored as lower case with spaces turned into hyphens. A query that
// is a tag must match that tag as written, because the text index splits
// punctuation and stems words. The text query stays for names, descriptions
// and categories; a hyphenated query is quoted so MongoDB does not read the
// hyphen as negation.
//
// MongoDB does not allow $text inside $or, so the two queries run apart: the
// text search first, then a $unionWith of the exact tag match. The result is
// grouped by _id, so a pack that matches both ways appears once.
function searchParts(query) {
  const searchTerm = String(query || '').trim();
  if (!searchTerm) return null;

  const lower = searchTerm.toLowerCase();
  const tagValues = [...new Set([
    lower,
    lower.replace(/\s+/g, '-'),
    lower.replace(/-/g, ' '),
  ])].filter(Boolean);

  // Quote any term with punctuation, such as a hyphen or the dots of a version
  // number, so MongoDB reads it as one phrase.
  const textQuery = /[^a-z0-9\s]/i.test(searchTerm)
    ? `"${searchTerm.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    : searchTerm;

  return {
    textFilter: { ...PUBLIC_PACK_FILTER, $text: { $search: textQuery } },
    tagFilter: { ...PUBLIC_PACK_FILTER, tags: { $in: tagValues } },
  };
}

function unionPipeline(parts, rest = []) {
  return [
    { $match: parts.textFilter },
    {
      $unionWith: {
        coll: Pack.collection.name,
        pipeline: [{ $match: parts.tagFilter }],
      },
    },
    { $group: { _id: '$_id', doc: { $first: '$$ROOT' } } },
    { $replaceRoot: { newRoot: '$doc' } },
    ...rest,
  ];
}

async function searchPacks(query, options = {}) {
  const { limit = 50, skip = 0, sort = { createdAt: -1 } } = options;
  const parts = searchParts(query);
  if (!parts) return [];

  // A second sort key makes the page order stable when two packs have the same
  // date, so page two never repeats a row from page one.
  const order = { ...sort };
  if (order._id === undefined) order._id = -1;

  return Pack.aggregate(unionPipeline(parts, [
    { $sort: order },
    { $skip: Math.max(0, Number(skip) || 0) },
    { $limit: Math.max(1, Number(limit) || 50) },
    cardProjectionStage(),
  ]));
}

// Same match as searchPacks, grouped by _id, so a pack that matches both the
// text search and the tag match counts once.
async function countSearchResults(query) {
  const parts = searchParts(query);
  if (!parts) return 0;
  const [row] = await Pack.aggregate(unionPipeline(parts, [{ $count: 'total' }]));
  return row ? row.total : 0;
}

async function getSearchSuggestions(query, limit = 18) {
  if (!query || query.trim().length < 2) return [];
  const searchTerm = String(query).trim().toLowerCase();
  const parts = searchParts(searchTerm);
  if (!parts) return [];
  const escapedTerm = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escapedTerm, 'i');

  // Suggestions only need a sample of the matches; the cap keeps a very common
  // term from pulling the whole collection into memory.
  const packs = await Pack.aggregate(unionPipeline(parts, [
    { $project: { category: 1, resolution: 1, tags: 1 } },
    { $limit: 200 },
  ]));

  const terms = new Set();
  packs.forEach(pack => {
    if (pack.category && regex.test(pack.category)) terms.add(pack.category);
    if (pack.resolution && regex.test(pack.resolution)) terms.add(pack.resolution);
    (pack.tags || []).forEach(tag => {
      if (regex.test(tag)) terms.add(tag);
    });
  });

  return [...terms].sort().slice(0, limit);
}

async function incrementDownloads(id) {
  if (!mongoose.isValidObjectId(id)) {
    return null;
  }

  return Pack.findByIdAndUpdate(id, { $inc: { downloads: 1 } }, { new: true }).lean();
}

async function incrementViews(id) {
  if (!mongoose.isValidObjectId(id)) {
    return null;
  }

  return Pack.findByIdAndUpdate(id, { $inc: { views: 1 } }, { new: true }).lean();
}

async function recordPackView(id, visitorKey) {
  if (!mongoose.isValidObjectId(id) || !visitorKey) return null;
  const pack = await Pack.findById(id).select('_id views').lean();
  if (!pack) return null;

  try {
    await PackView.create({
      packId: id,
      visitorKey: String(visitorKey),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
  } catch (error) {
    if (error?.code === 11000) return { ...pack, counted: false };
    throw error;
  }

  const updated = await Pack.findByIdAndUpdate(id, { $inc: { views: 1 } }, { new: true }).lean();
  return updated ? { ...updated, counted: true } : null;
}

async function togglePackList(id, field, accountId) {
  if (!mongoose.isValidObjectId(id) || !['likedBy', 'superReactedBy'].includes(field)) return null;
  const pack = await Pack.findById(id).select(field).lean();
  if (!pack) return null;
  const values = Array.isArray(pack[field]) ? pack[field].map(String) : [];
  const value = String(accountId);
  const included = values.includes(value);
  const update = included ? { $pull: { [field]: value } } : { $addToSet: { [field]: value } };
  const updated = await Pack.findByIdAndUpdate(id, update, { new: true }).lean();
  return { active: !included, count: updated[field].length };
}

const RATING_MIN = 1;
const RATING_MAX = 5;

// The list is the only record of a rating, so a bad value that slipped into the
// database is ignored here instead of skewing the average.
function readRatings(pack) {
  if (!pack || !Array.isArray(pack.ratings)) return [];
  return pack.ratings.filter((rating) => {
    const value = Number(rating && rating.value);
    return Number.isFinite(value) && value >= RATING_MIN && value <= RATING_MAX;
  });
}

// What the detail page needs for the stars: the average to one decimal, how
// many people voted, and the value this viewer gave (0 when they have not).
// The average weighs each vote by the age of the account behind it, so a
// brand-new account cannot move a pack as much as an old one. The count stays
// a plain count of the votes.
function summarizeRatings(pack, accountId) {
  const ratings = readRatings(pack);
  const count = ratings.length;
  const totalWeight = ratings.reduce((total, rating) => total + rowWeight(rating), 0);
  const weightedSum = ratings.reduce((total, rating) => total + Number(rating.value) * rowWeight(rating), 0);
  const mine = accountId
    ? ratings.find((rating) => String(rating.accountId) === String(accountId))
    : null;
  return {
    average: totalWeight ? Math.round((weightedSum / totalWeight) * 10) / 10 : 0,
    count,
    value: mine ? Number(mine.value) : 0,
  };
}

// The numbers a card and a sort use. The list is still the record; this is a
// copy that one function writes together with the list.
function ratingSummary(ratings) {
  const list = Array.isArray(ratings) ? ratings : [];
  const count = list.length;
  const sum = list.reduce((total, row) => total + Number(row.value || 0), 0);
  const totalWeight = list.reduce((total, row) => total + rowWeight(row), 0);
  const weightedSum = list.reduce((total, row) => total + Number(row.value || 0) * rowWeight(row), 0);
  return {
    sum,
    count,
    average: totalWeight ? Math.round((weightedSum / totalWeight) * 10) / 10 : 0,
  };
}

// A pack can hold one account twice: the old write made two steps. The newest
// row of each account is the one that counts.
function collapseRatings(ratings) {
  const kept = new Map();
  (Array.isArray(ratings) ? ratings : []).forEach((row) => {
    if (!row || !row.accountId) return;
    const key = String(row.accountId);
    const previous = kept.get(key);
    if (!previous || new Date(row.createdAt || 0) >= new Date(previous.createdAt || 0)) {
      kept.set(key, row);
    }
  });
  return [...kept.values()];
}

// An account keeps one rating per pack: the old row leaves as the new one
// arrives, in one update. The same update writes the summary numbers, so a
// card never has to read the votes. A value of 0 takes the vote back.
//
// The row keeps the weight of the vote, from the age of the account that gives
// it, so the average and the model guard agree on the same numbers.
async function setPackRating(id, accountId, value, { voterCreatedAt = null } = {}) {
  if (!mongoose.isValidObjectId(id) || !accountId) return null;
  const rating = Math.round(Number(value));
  if (!Number.isFinite(rating) || rating < 0 || rating > RATING_MAX) {
    throw new Error('Choose a rating from 1 to 5 stars.');
  }

  const voter = String(accountId);
  const weight = voteWeight(voterCreatedAt);
  const others = {
    $filter: {
      input: { $ifNull: ['$ratings', []] },
      as: 'rating',
      cond: { $ne: ['$$rating.accountId', voter] },
    },
  };

  const pack = await Pack.findOneAndUpdate(
    { _id: id },
    [
      {
        $set: {
          ratings: rating === 0
            ? others
            : { $concatArrays: [others, [{ accountId: voter, value: rating, weight, createdAt: new Date() }]] },
        },
      },
      {
        $set: {
          ratingSum: { $sum: '$ratings.value' },
          ratingCount: { $size: '$ratings' },
          ratingAverage: {
            $cond: [
              { $eq: [{ $size: '$ratings' }, 0] },
              0,
              {
                $round: [
                  {
                    $divide: [
                      {
                        $sum: {
                          $map: {
                            input: '$ratings',
                            as: 'row',
                            in: { $multiply: ['$$row.value', { $ifNull: ['$$row.weight', 1] }] },
                          },
                        },
                      },
                      {
                        $sum: {
                          $map: {
                            input: '$ratings',
                            as: 'row',
                            in: { $ifNull: ['$$row.weight', 1] },
                          },
                        },
                      },
                    ],
                  },
                  1,
                ],
              },
            ],
          },
        },
      },
    ],
    { new: true, projection: { ratings: 1 } }
  ).lean();
  if (!pack) return null;
  return summarizeRatings(pack, accountId);
}

// The value this viewer gave each pack on the page. One query answers the whole
// page: the array is cut to the viewer's own row before it leaves MongoDB.
async function getMyRatings(packIds, accountId) {
  const ids = (Array.isArray(packIds) ? packIds : []).filter((id) => mongoose.isValidObjectId(id));
  const mine = new Map();
  if (!ids.length || !accountId) return mine;

  const rows = await Pack.find({ _id: { $in: ids } })
    .select({ ratings: { $elemMatch: { accountId: String(accountId) } } })
    .lean();

  rows.forEach((row) => {
    const own = Array.isArray(row.ratings) ? row.ratings[0] : null;
    if (own) mine.set(String(row._id), Number(own.value));
  });
  return mine;
}

// How the uploader's own packs rate. Each vote carries the day it was given, so
// one read of the owner's packs answers both questions: how many votes each
// pack got in the last days, and how many votes each star got.
const RATING_SUMMARY_DAYS = 30;

async function getUploaderRatingSummary({ accountId, username, days = RATING_SUMMARY_DAYS, now = new Date() } = {}) {
  const owner = String(accountId || '');
  const histogramFor = () => [1, 2, 3, 4, 5].map((value) => ({ value, count: 0 }));
  if (!owner) {
    return { days, totalVotes: 0, recentVotes: 0, histogram: histogramFor(), packs: [] };
  }

  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const match = { $or: [{ uploaderId: owner }] };
  if (username) match.$or.push({ uploader: String(username) });

  const packs = await Pack.find(match).select('name ratings').lean();
  const histogram = histogramFor();
  let totalVotes = 0;
  let recentVotes = 0;

  const rows = packs.map((pack) => {
    const ratings = readRatings(pack);
    let packRecent = 0;
    let weightedSum = 0;
    let totalWeight = 0;

    ratings.forEach((rating) => {
      const value = Number(rating.value);
      const weight = rowWeight(rating);
      weightedSum += value * weight;
      totalWeight += weight;
      totalVotes += 1;
      const bucket = histogram[value - 1];
      if (bucket) bucket.count += 1;
      // A vote with no date counts as old, so it never shows up as recent.
      if (new Date(rating.createdAt || 0) >= since) {
        packRecent += 1;
        recentVotes += 1;
      }
    });

    return {
      id: String(pack._id),
      name: pack.name,
      votes: ratings.length,
      recentVotes: packRecent,
      average: totalWeight ? Math.round((weightedSum / totalWeight) * 10) / 10 : 0,
    };
  }).sort((a, b) => b.recentVotes - a.recentVotes || b.votes - a.votes || String(a.name).localeCompare(String(b.name)));

  return { days, totalVotes, recentVotes, histogram, packs: rows };
}

// A one-time pass over every pack: drop a second row for one account (the old
// write could leave one) and rebuild the summary numbers. Run without apply to
// see the count first.
//
// The pass reads a small batch of packs, writes that batch, then reads the
// next one. A large library never sits in memory at once, which matters on
// boot, where the pass runs in the same process that serves traffic.
const REBUILD_BATCH_SIZE = 200;

async function rebuildPackRatings({ apply = false, batchSize = REBUILD_BATCH_SIZE } = {}) {
  const limit = Math.max(1, Number(batchSize) || REBUILD_BATCH_SIZE);
  const report = { packs: 0, duplicates: 0, changed: 0 };
  let lastId = null;

  for (;;) {
    // Each batch starts after the last _id of the batch before it. The index
    // answers this order, and the pass never changes an _id, so no pack is
    // skipped and none is read twice. A skip offset would slow down as it
    // walked a large collection.
    const batch = await Pack.find(lastId ? { _id: { $gt: lastId } } : {})
      .select('ratings ratingSum ratingCount ratingAverage')
      .sort({ _id: 1 })
      .limit(limit)
      .lean();
    if (!batch.length) break;

    const changes = [];
    batch.forEach((pack) => {
      report.packs += 1;
      const original = Array.isArray(pack.ratings) ? pack.ratings : [];
      const kept = collapseRatings(original);
      const summary = ratingSummary(kept);
      const sameNumbers = Number(pack.ratingSum) === summary.sum
        && Number(pack.ratingCount) === summary.count
        && Number(pack.ratingAverage) === summary.average;

      if (kept.length !== original.length) report.duplicates += 1;
      if (kept.length !== original.length || !sameNumbers) {
        report.changed += 1;
        changes.push({ id: pack._id, ratings: kept, ...summary });
      }
    });

    if (apply) {
      for (const change of changes) {
        await Pack.updateOne(
          { _id: change.id },
          {
            $set: {
              ratings: change.ratings,
              ratingSum: change.sum,
              ratingCount: change.count,
              ratingAverage: change.average,
            },
          }
        );
      }
    }

    lastId = batch[batch.length - 1]._id;
    if (batch.length < limit) break;
  }

  return report;
}

async function addPackComment(id, accountId, username, body) {
  if (!mongoose.isValidObjectId(id)) return null;
  const text = String(body || '').trim();
  if (!text || text.length > 500) throw new Error('Comments must be between 1 and 500 characters.');
  const comment = { accountId: String(accountId), username: String(username), body: text, createdAt: new Date() };
  // Limit comments array to last 100 entries to prevent unbounded growth
  const updated = await Pack.findByIdAndUpdate(
    id,
    { $push: { comments: { $each: [comment], $slice: -100, $sort: { createdAt: 1 } } } },
    { new: true }
  ).lean();
  return updated ? comment : null;
}

module.exports = {
  PUBLIC_PACK_FILTER,
  PAGE_SIZE,
  isPackApproved,
  getPacks,
  countPacks,
  getPopularPacks,
  getTopRatedPacks,
  countTopRatedPacks,
  TOP_RATED_MIN_VOTES,
  getRandomPack,
  getPendingPacks,
  getRecentlyReviewedPacks,
  getPackStatusCounts,
  setPackStatus,
  getPackById,
  getImportedDiscordAttachments,
  getPackThumbnailSource,
  getPacksByIds,
  getPacksByUploader,
  storePackFile,
  storePackBuffer,
  storeThumbnailBuffer,
  deletePack,
  deletePackFile,
  deleteThumbnail,
  getPackFileStream,
  getThumbnailStream,
  hasStoredThumbnail,
  thumbnailFallback,
  thumbnailUrl,
  getUploadUsage,
  createPack,
  incrementDownloads,
  incrementViews,
  recordPackView,
  togglePackList,
  summarizeRatings,
  ratingSummary,
  collapseRatings,
  getMyRatings,
  getUploaderRatingSummary,
  rebuildPackRatings,
  setPackRating,
  addPackComment,
  normalizeTags,
  searchPacks,
  countSearchResults,
  getSearchSuggestions,
};