const mongoose = require('mongoose');
const fs = require('fs');
const Pack = require('../../models/Pack');
const PackView = require('../../models/PackView');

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

// A card shows the average and the count but never the votes. MongoDB works
// both out for the returned page and drops the array, so a page of cards is
// still one query and the voter list never travels to the view.
const CARD_RATING_STAGES = [
  {
    $addFields: {
      ratingAverage: { $avg: '$ratings.value' },
      ratingCount: { $size: { $ifNull: ['$ratings', []] } },
    },
  },
  { $project: { ratings: 0 } },
];

async function getPacks({ limit = PAGE_SIZE, skip = 0 } = {}) {
  return Pack.aggregate([
    { $match: PUBLIC_PACK_FILTER },
    { $sort: { createdAt: -1 } },
    { $skip: Math.max(0, Number(skip) || 0) },
    { $limit: Math.max(1, Number(limit) || PAGE_SIZE) },
    ...CARD_RATING_STAGES,
  ]);
}

async function countPacks() {
  return Pack.countDocuments(PUBLIC_PACK_FILTER);
}

async function getPackById(id) {
  if (!mongoose.isValidObjectId(id)) {
    return null;
  }

  return Pack.findById(id).lean();
}

async function getPacksByIds(ids) {
  const validIds = (Array.isArray(ids) ? ids : [])
    .filter((id) => mongoose.isValidObjectId(id));
  if (!validIds.length) return [];
  return Pack.find({ ...PUBLIC_PACK_FILTER, _id: { $in: validIds } }).sort({ createdAt: -1 }).lean();
}

async function createPack(packData) {
  return Pack.create({ ...packData, tags: normalizeTags(packData.tags) });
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

function hasStoredThumbnail(pack) {
  // thumbnailData is the pre-GridFS inline field; it is only read until
  // scripts/migrate-thumbnails.js has moved it into the thumbnail bucket.
  return Boolean(pack && (pack.thumbnailStorageId || pack.thumbnailData));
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
    { $sort: { downloads: -1, createdAt: -1 } },
    { $skip: Math.max(0, Number(skip) || 0) },
    { $limit: Math.max(1, Number(limit) || PAGE_SIZE) },
    ...CARD_RATING_STAGES,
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
    .skip(Math.floor(Math.random() * total))
    .limit(1)
    .lean();
  return pack || null;
}

async function getPendingPacks(limit = 100) {
  return Pack.find({ status: 'pending' }).sort({ createdAt: 1 }).limit(limit).lean();
}

async function getRecentlyReviewedPacks(limit = 10) {
  return Pack.find({ status: { $in: ['approved', 'rejected'] }, reviewedAt: { $ne: null } })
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

async function searchPacks(query, options = {}) {
  const { limit = 50, skip = 0, sort = { createdAt: -1 } } = options;
  if (!query || !query.trim()) return [];

  const searchTerm = String(query).trim();

  // The text index answers the match and the sort, so only the returned page
  // is extended with the rating summary.
  return Pack.aggregate([
    { $match: { ...PUBLIC_PACK_FILTER, $text: { $search: searchTerm } } },
    { $sort: sort },
    { $skip: Math.max(0, Number(skip) || 0) },
    { $limit: Math.max(1, Number(limit) || 50) },
    ...CARD_RATING_STAGES,
  ]);
}

// Same query as searchPacks, so the page count matches the rows it lists. The
// text index answers it; a regular expression over six fields could not use an
// index and read every pack on each search.
async function countSearchResults(query) {
  if (!query || !String(query).trim()) return 0;
  return Pack.countDocuments({ ...PUBLIC_PACK_FILTER, $text: { $search: String(query).trim() } });
}

async function getSearchSuggestions(query, limit = 18) {
  if (!query || query.trim().length < 2) return [];
  const searchTerm = String(query).trim().toLowerCase();
  const escapedTerm = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escapedTerm, 'i');

  // Aggregate unique search terms from packs using text search
  // Suggestions only need a sample of the matches; the cap keeps a very common
  // term from pulling the whole collection into memory.
  const packs = await Pack.find(
    { ...PUBLIC_PACK_FILTER, $text: { $search: searchTerm } },
    { score: { $meta: 'textScore' } }
  ).select('category resolution tags').limit(200).lean();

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
function summarizeRatings(pack, accountId) {
  const ratings = readRatings(pack);
  const count = ratings.length;
  const sum = ratings.reduce((total, rating) => total + Number(rating.value), 0);
  const mine = accountId
    ? ratings.find((rating) => String(rating.accountId) === String(accountId))
    : null;
  return {
    average: count ? Math.round((sum / count) * 10) / 10 : 0,
    count,
    value: mine ? Number(mine.value) : 0,
  };
}

// An account keeps one rating per pack: the old row leaves as the new one
// arrives, in one update. A pull and a push used to be two writes, so two taps
// at once could leave the account with two rows and count it twice.
async function setPackRating(id, accountId, value) {
  if (!mongoose.isValidObjectId(id) || !accountId) return null;
  const rating = Math.round(Number(value));
  if (!Number.isFinite(rating) || rating < RATING_MIN || rating > RATING_MAX) {
    throw new Error('Choose a rating from 1 to 5 stars.');
  }

  const voter = String(accountId);
  const pack = await Pack.findOneAndUpdate(
    { _id: id },
    [{
      $set: {
        ratings: {
          $concatArrays: [
            {
              $filter: {
                input: { $ifNull: ['$ratings', []] },
                as: 'rating',
                cond: { $ne: ['$$rating.accountId', voter] },
              },
            },
            [{ accountId: voter, value: rating, createdAt: new Date() }],
          ],
        },
      },
    }],
    { new: true, projection: { ratings: 1 } }
  ).lean();
  if (!pack) return null;
  return summarizeRatings(pack, accountId);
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
  getRandomPack,
  getPendingPacks,
  getRecentlyReviewedPacks,
  getPackStatusCounts,
  setPackStatus,
  getPackById,
  getPacksByIds,
  storePackFile,
  storePackBuffer,
  storeThumbnailBuffer,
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
  setPackRating,
  addPackComment,
  normalizeTags,
  searchPacks,
  countSearchResults,
  getSearchSuggestions,
};