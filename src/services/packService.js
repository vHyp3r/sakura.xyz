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

async function getPacks() {
  return Pack.find(PUBLIC_PACK_FILTER).sort({ createdAt: -1 }).lean();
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

async function storePackFile(filePath, filename, contentType = 'application/octet-stream') {
  if (mongoose.connection.readyState !== 1) throw new Error('MongoDB must be connected to store pack files.');
  const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'packFiles' });
  return new Promise((resolve, reject) => {
    const upload = bucket.openUploadStream(filename, { contentType });
    fs.createReadStream(filePath)
      .on('error', reject)
      .pipe(upload)
      .on('error', reject)
      .on('finish', () => resolve(upload.id));
  });
}

async function storePackBuffer(buffer, filename, contentType = 'application/octet-stream') {
  if (mongoose.connection.readyState !== 1) throw new Error('MongoDB must be connected to store pack files.');
  const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'packFiles' });
  return new Promise((resolve, reject) => {
    const upload = bucket.openUploadStream(filename, { contentType });
    upload.on('error', reject).on('finish', () => resolve(upload.id));
    upload.end(buffer);
  });
}

async function deletePackFile(fileStorageId) {
  if (!fileStorageId || mongoose.connection.readyState !== 1) return false;
  let id;
  try {
    id = fileStorageId instanceof mongoose.Types.ObjectId
      ? fileStorageId
      : new mongoose.Types.ObjectId(String(fileStorageId));
  } catch {
    return false;
  }
  const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'packFiles' });
  try {
    await bucket.delete(id);
    return true;
  } catch (error) {
    if (/not found|ENOENT|FileNotFound/i.test(String(error && error.message))) return false;
    throw error;
  }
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

async function getPackFileStream(fileStorageId) {
  if (!fileStorageId || mongoose.connection.readyState !== 1) return null;
  let id;
  try {
    // Handle both ObjectId instances and string representations
    if (fileStorageId instanceof mongoose.Types.ObjectId) {
      id = fileStorageId;
    } else if (mongoose.isValidObjectId(fileStorageId)) {
      id = new mongoose.Types.ObjectId(String(fileStorageId));
    } else {
      return null;
    }
  } catch {
    return null;
  }
  const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'packFiles' });
  const files = await bucket.find({ _id: id }).toArray();
  return files[0] ? { bucket, file: files[0] } : null;
}

async function getPopularPacks() {
  return Pack.find(PUBLIC_PACK_FILTER).sort({ downloads: -1, createdAt: -1 }).lean();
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
  const { limit = 50, skip = 0, sort = { score: { $meta: 'textScore' } } } = options;
  if (!query || !query.trim()) return [];

  const searchTerm = String(query).trim();

  return Pack.find(
    { ...PUBLIC_PACK_FILTER, $text: { $search: searchTerm } },
    { score: { $meta: 'textScore' } }
  )
    .sort(sort)
    .skip(skip)
    .limit(limit)
    .lean();
}

async function getSearchSuggestions(query, limit = 18) {
  if (!query || query.trim().length < 2) return [];
  const searchTerm = String(query).trim().toLowerCase();
  const escapedTerm = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escapedTerm, 'i');

  // Aggregate unique search terms from packs using text search
  const packs = await Pack.find(
    { ...PUBLIC_PACK_FILTER, $text: { $search: searchTerm } },
    { score: { $meta: 'textScore' } }
  ).select('category resolution tags').lean();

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
  isPackApproved,
  getPacks,
  getPopularPacks,
  getPendingPacks,
  getRecentlyReviewedPacks,
  getPackStatusCounts,
  setPackStatus,
  getPackById,
  getPacksByIds,
  storePackFile,
  storePackBuffer,
  deletePackFile,
  getPackFileStream,
  getUploadUsage,
  createPack,
  incrementDownloads,
  incrementViews,
  recordPackView,
  togglePackList,
  addPackComment,
  normalizeTags,
  searchPacks,
  getSearchSuggestions,
};