const mongoose = require('mongoose');
const fs = require('fs');
const Pack = require('../../models/Pack');
const PackView = require('../../models/PackView');
const PackSignal = require('../../models/PackSignal');
const { rowWeight, weightExpression } = require('../lib/ratingWeight');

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
// Packs that show up in the public library, search, hubs and feeds. Members'
// packs are left out: they only appear in the Members' vault and by direct link.
const PUBLIC_PACK_FILTER = { status: { $in: ['approved', null] }, access: { $ne: 'members' } };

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
  access: 1,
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

// The library sorts on two fields that the query works out: likeCount and
// trendingScore. A caller that needs one of those values reads it from the row,
// so the projection keeps both when the query made them.
function cardProjectionStage() {
  return { $project: { ...CARD_FIELDS, likeCount: 1, trendingScore: 1, ...LEGACY_THUMBNAIL_FIELD } };
}

// ---- Library filters, sorts, hubs and the trending score ----

// The category list matches the upload form. Hubs also show any other category
// that exists on a pack, so an old upload never disappears from the filters.
const CATEGORIES = [
  { value: 'pvp', label: 'PvP' },
  { value: 'bedwars', label: 'Bedwars' },
  { value: 'skywars', label: 'Skywars' },
  { value: 'vanilla', label: 'Vanilla' },
  { value: 'ui', label: 'UI' },
];

// Play styles follow the PacksMC filter row. A pack matches a play style when
// its category or one of its tags carries that name.
const PLAY_STYLES = [
  { value: 'pvp', label: 'PvP' },
  { value: 'bedwars', label: 'Bedwars' },
  { value: 'skywars', label: 'Skywars' },
  { value: 'uhc', label: 'UHC' },
  { value: 'crystal', label: 'Crystal PvP' },
  { value: 'sword', label: 'Sword PvP' },
  { value: 'mace', label: 'Mace' },
  { value: 'spear', label: 'Spear' },
  { value: 'smp', label: 'SMP' },
  { value: 'pot', label: 'Pot PvP' },
  { value: 'nethpot', label: 'Nether Pot' },
  { value: 'diapot', label: 'Diamond Pot' },
  { value: 'axe', label: 'Axe' },
  { value: 'bow', label: 'Bow' },
  { value: 'bridge', label: 'Bridge' },
  { value: 'duels', label: 'Duels' },
  { value: 'sumo', label: 'Sumo' },
  { value: 'boxing', label: 'Boxing' },
  { value: 'ffa', label: 'FFA' },
  { value: 'lifesteal', label: 'Lifesteal' },
  { value: 'fireball', label: 'Fireball' },
  { value: 'manhunt', label: 'Manhunt' },
  { value: 'debuff', label: 'Debuff' },
  { value: 'soup', label: 'Soup' },
];

const RESOLUTIONS = ['16x', '32x', '64x', '128x'];

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest' },
  { value: 'trending', label: 'Trending' },
  { value: 'downloads', label: 'Most downloaded' },
  { value: 'views', label: 'Most viewed' },
  { value: 'likes', label: 'Most liked' },
  { value: 'rated', label: 'Top rated' },
];
const SORT_VALUES = SORT_OPTIONS.map((option) => option.value);

// Trending looks at real actions from the last 7 days. Actions from the last
// 48 hours count one extra time per fresh multiplier, so a pack that people use
// right now can pass a pack that only had a busy day five days ago. An
// impression is worth little: a card shown often but opened rarely must not
// lead the list.
const TRENDING = Object.freeze({
  windowHours: 7 * 24,
  freshHours: 48,
  freshMultiplier: 2,
  weights: Object.freeze({ impression: 0.05, view: 1, download: 3, like: 6 }),
});
const SIGNAL_TYPES = ['view', 'download', 'like', 'impression'];

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanSlug(value) {
  const slug = String(value || '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,29}$/.test(slug) ? slug : '';
}

function cleanResolution(value) {
  const resolution = String(value || '').trim().toLowerCase();
  return /^[0-9]{1,4}x$/.test(resolution) ? resolution : '';
}

function cleanVersion(value) {
  const version = String(value || '').trim();
  return /^[a-z0-9][a-z0-9._-]{0,19}$/i.test(version) ? version : '';
}

function normalizeSort(value) {
  const sort = String(value || '').trim().toLowerCase();
  return SORT_VALUES.includes(sort) ? sort : 'newest';
}

function categoryLabel(value) {
  const slug = cleanSlug(value);
  const known = CATEGORIES.find((item) => item.value === slug);
  return known ? known.label : slug.replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function playLabel(value) {
  const slug = cleanSlug(value);
  const known = PLAY_STYLES.find((item) => item.value === slug);
  return known ? known.label : categoryLabel(slug);
}

// Only the known query names are read, and a bad value is dropped instead of
// reaching the database query.
function readLibraryFilters(query = {}) {
  return {
    play: cleanSlug(query.play),
    category: cleanSlug(query.category),
    resolution: cleanResolution(query.resolution),
    version: cleanVersion(query.version),
  };
}

function buildPackFilter(options = {}) {
  const filter = { ...PUBLIC_PACK_FILTER };
  const and = [];

  const category = cleanSlug(options.category);
  if (category) {
    and.push({ category: { $regex: `^${escapeRegex(category)}$`, $options: 'i' } });
  }

  const play = cleanSlug(options.play);
  if (play) {
    and.push({
      $or: [
        { category: { $regex: `^${escapeRegex(play)}$`, $options: 'i' } },
        { tags: play },
      ],
    });
  }

  const resolution = cleanResolution(options.resolution);
  if (resolution) {
    and.push({ resolution: { $regex: `^${escapeRegex(resolution)}$`, $options: 'i' } });
  }

  const version = cleanVersion(options.version);
  if (version) {
    const pattern = `^${escapeRegex(version)}$`;
    and.push({
      $or: [
        { bedrockVersion: { $regex: pattern, $options: 'i' } },
        { javaVersion: { $regex: pattern, $options: 'i' } },
        { tags: version.toLowerCase() },
      ],
    });
  }

  const tag = cleanSlug(options.tag);
  if (tag) and.push({ tags: tag });

  if (and.length) filter.$and = and;
  return filter;
}

function versionParts(value) {
  return String(value || '').replace(/^v/i, '').split(/[^0-9]+/).filter(Boolean).map(Number);
}

function compareVersionText(a, b) {
  const left = versionParts(a);
  const right = versionParts(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] || 0) - (right[index] || 0);
    if (diff) return diff;
  }
  return String(a).localeCompare(String(b));
}

// Every choice the library form and the hub pages offer, with real counts from
// the public library only. One call answers the whole form.
async function getLibraryFilterOptions() {
  const [categoryRows, playRows, resolutionRows, versionRows, tagRows] = await Promise.all([
    Pack.aggregate([
      { $match: PUBLIC_PACK_FILTER },
      { $group: { _id: { $toLower: { $ifNull: ['$category', ''] } }, count: { $sum: 1 } } },
    ]),
    Pack.aggregate([
      { $match: PUBLIC_PACK_FILTER },
      {
        $project: {
          values: {
            $setUnion: [
              [{ $toLower: { $ifNull: ['$category', ''] } }],
              { $ifNull: ['$tags', []] },
            ],
          },
        },
      },
      { $unwind: '$values' },
      { $group: { _id: '$values', count: { $sum: 1 } } },
    ]),
    Pack.aggregate([
      { $match: PUBLIC_PACK_FILTER },
      { $group: { _id: { $toLower: { $ifNull: ['$resolution', ''] } }, count: { $sum: 1 } } },
    ]),
    Pack.aggregate([
      { $match: PUBLIC_PACK_FILTER },
      {
        $project: {
          versions: {
            $concatArrays: [
              [{ $ifNull: ['$bedrockVersion', ''] }],
              [{ $ifNull: ['$javaVersion', ''] }],
            ],
          },
        },
      },
      { $unwind: '$versions' },
      { $match: { versions: { $ne: '' } } },
      { $group: { _id: '$versions', count: { $sum: 1 } } },
    ]),
    Pack.aggregate([
      { $match: PUBLIC_PACK_FILTER },
      { $unwind: '$tags' },
      { $group: { _id: '$tags', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 60 },
    ]),
  ]);

  const categoryCounts = new Map(categoryRows.map((row) => [row._id, row.count]));
  const categoryValues = new Set([
    ...CATEGORIES.map((item) => item.value),
    ...[...categoryCounts.keys()].filter(Boolean),
  ]);
  const categories = [...categoryValues]
    .map((value) => ({ value, label: categoryLabel(value), count: categoryCounts.get(value) || 0 }))
    .sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label));

  const playCounts = new Map(playRows.map((row) => [row._id, row.count]));
  const playStyles = PLAY_STYLES.map((item) => ({ ...item, count: playCounts.get(item.value) || 0 }));

  const resolutionCounts = new Map(resolutionRows.map((row) => [row._id, row.count]));
  const resolutionValues = new Set([
    ...RESOLUTIONS,
    ...[...resolutionCounts.keys()].filter(Boolean),
  ]);
  const resolutions = [...resolutionValues]
    .map((value) => ({ value, label: value.toUpperCase(), count: resolutionCounts.get(value) || 0 }))
    .sort((a, b) => Number.parseInt(a.value, 10) - Number.parseInt(b.value, 10));

  const versionMap = new Map();
  versionRows.forEach((row) => {
    const value = String(row._id || '').trim();
    if (!value) return;
    const key = value.toLowerCase();
    const current = versionMap.get(key);
    if (current) current.count += row.count;
    else versionMap.set(key, { value, count: row.count });
  });
  const versions = [...versionMap.values()].sort((a, b) => compareVersionText(b.value, a.value));

  const tags = tagRows
    .filter((row) => row && row._id)
    .map((row) => ({ value: row._id, count: row.count }));

  return { categories, playStyles, resolutions, versions, tags };
}

// The weight of one signal row, as an aggregation expression.
function signalWeightExpression() {
  const weights = TRENDING.weights;
  return {
    $switch: {
      branches: [
        { case: { $eq: ['$type', 'download'] }, then: weights.download },
        { case: { $eq: ['$type', 'like'] }, then: weights.like },
        { case: { $eq: ['$type', 'view'] }, then: weights.view },
        { case: { $eq: ['$type', 'impression'] }, then: weights.impression },
      ],
      default: 0,
    },
  };
}

async function logPackSignal(packId, type, value = 1) {
  if (!mongoose.isValidObjectId(packId) || !SIGNAL_TYPES.includes(type)) return false;
  try {
    await PackSignal.create({ packId, type, value: Number(value) || 1 });
    return true;
  } catch (error) {
    // A signal only feeds the trending order; the pack action must still work.
    return false;
  }
}

// Cards shown on a library or hub page count as impressions. One insert for
// the whole page, and a database hiccup never blocks the page.
async function recordImpressions(packIds) {
  const ids = [...new Set((Array.isArray(packIds) ? packIds : []).filter((id) => mongoose.isValidObjectId(id)))];
  if (!ids.length) return 0;
  try {
    await PackSignal.insertMany(ids.map((packId) => ({ packId, type: 'impression', value: 1 })), { ordered: false });
    return ids.length;
  } catch (error) {
    return 0;
  }
}

// The library query. One function answers every sort and filter, and the same
// filter drives the count so the page numbers match the cards.
async function browsePacks({ filter = PUBLIC_PACK_FILTER, sort = 'newest', limit = PAGE_SIZE, skip = 0, now = new Date() } = {}) {
  const sortKey = normalizeSort(sort);
  const match = { ...filter };
  if (sortKey === 'rated') {
    match.$and = [
      ...(Array.isArray(match.$and) ? match.$and : []),
      { ratingCount: { $gte: TOP_RATED_MIN_VOTES } },
    ];
  }

  const pipeline = [{ $match: match }];

  if (sortKey === 'likes') {
    pipeline.push({ $addFields: { likeCount: { $size: { $ifNull: ['$likedBy', []] } } } });
  }

  if (sortKey === 'trending') {
    const sinceWindow = new Date(now.getTime() - TRENDING.windowHours * 60 * 60 * 1000);
    const sinceFresh = new Date(now.getTime() - TRENDING.freshHours * 60 * 60 * 1000);
    const weight = signalWeightExpression();
    const weighted = { $multiply: [{ $ifNull: ['$value', 1] }, weight] };
    pipeline.push(
      {
        $lookup: {
          from: PackSignal.collection.name,
          let: { packId: '$_id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$packId', '$$packId'] },
                    { $gte: ['$createdAt', sinceWindow] },
                  ],
                },
              },
            },
            {
              $group: {
                _id: null,
                windowScore: { $sum: weighted },
                freshScore: {
                  $sum: { $cond: [{ $gte: ['$createdAt', sinceFresh] }, weighted, 0] },
                },
              },
            },
          ],
          as: 'trendSignals',
        },
      },
      {
        $addFields: {
          trendingScore: {
            $add: [
              { $ifNull: [{ $arrayElemAt: [{ $ifNull: ['$trendSignals.windowScore', []] }, 0] }, 0] },
              {
                $multiply: [
                  TRENDING.freshMultiplier,
                  { $ifNull: [{ $arrayElemAt: [{ $ifNull: ['$trendSignals.freshScore', []] }, 0] }, 0] },
                ],
              },
            ],
          },
        },
      }
    );
  }

  const sortStage = {
    newest: { createdAt: -1, _id: -1 },
    downloads: { downloads: -1, createdAt: -1, _id: -1 },
    views: { views: -1, createdAt: -1, _id: -1 },
    likes: { likeCount: -1, createdAt: -1, _id: -1 },
    rated: { ratingAverage: -1, ratingCount: -1, createdAt: -1, _id: -1 },
    trending: { trendingScore: -1, createdAt: -1, _id: -1 },
  }[sortKey];

  pipeline.push(
    { $sort: sortStage },
    { $skip: Math.max(0, Number(skip) || 0) },
    { $limit: Math.max(1, Number(limit) || PAGE_SIZE) },
    cardProjectionStage()
  );

  return Pack.aggregate(pipeline);
}

async function countBrowsePacks(filter = PUBLIC_PACK_FILTER, options = {}) {
  const match = { ...filter };
  if (normalizeSort(options.sort) === 'rated') {
    match.$and = [
      ...(Array.isArray(match.$and) ? match.$and : []),
      { ratingCount: { $gte: TOP_RATED_MIN_VOTES } },
    ];
  }
  return Pack.countDocuments(match);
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
  // Includes members' packs by id: bundle and library callers check access with
  // canDownload, so a claimed members' pack still appears in a bundle or list.
  return Pack.aggregate([
    {
      $match: {
        status: { $in: ['approved', null] },
        _id: { $in: validIds.map((id) => new mongoose.Types.ObjectId(String(id))) },
      },
    },
    { $sort: { createdAt: -1, _id: -1 } },
    cardProjectionStage(),
  ]);
}

async function createPack(packData) {
  return Pack.create({ ...packData, tags: normalizeTags(packData.tags) });
}

// Pack archives and thumbnails live in separate GridFS buckets so a thumbnail
// can be migrated, replaced or inspected without touching the archive it belongs to.
const PACK_FILE_BUCKET = 'packFiles';
const PACK_THUMBNAIL_BUCKET = 'packThumbnails';
const PACK_VIDEO_BUCKET = 'packVideos';
const DEFAULT_THUMBNAIL = '/images/default-thumbnail.svg';

// A pack can have an account id (new uploads) or only an uploader name (packs
// made before accounts were linked). The owner check accepts both, so every
// pack a creator made can be managed from Studio. When a pack has an account
// id, only that account is the owner: a matching user name must not let
// another account take over the pack.
function isPackOwner(pack, session) {
  if (!pack || !session) return false;
  const uploaderId = pack.uploaderId ? String(pack.uploaderId) : '';
  if (uploaderId) return uploaderId === String(session.accountId || '');
  const uploader = String(pack.uploader || '').trim();
  const username = String(session.username || '').trim();
  return Boolean(uploader && username && uploader === username);
}

// The query form of isPackOwner: the packs this session owns, as new uploads
// (by account id) and as packs from before accounts were linked (by name only).
function ownedPackFilter(session) {
  if (!session) return { _id: null };
  const clauses = [];
  if (session.accountId) clauses.push({ uploaderId: String(session.accountId) });
  const username = String(session.username || '').trim();
  if (username) clauses.push({ uploader: username, uploaderId: { $in: ['', null] } });
  if (!clauses.length) return { _id: null };
  return clauses.length === 1 ? clauses[0] : { $or: clauses };
}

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

// Replace the thumbnail of a pack, then remove the old blob. The pack document
// is saved before the old blob is deleted, so a failed save keeps the image.
// If the save fails, the newly stored blob is removed so no image is left over.
async function replacePackThumbnail(pack, buffer, filename, contentType = 'image/jpeg') {
  const storageId = await storeThumbnailBuffer(buffer, filename, contentType);
  const oldThumbnail = pack.thumbnailStorageId;
  const previousThumbnail = pack.thumbnail;
  pack.thumbnailStorageId = storageId;
  pack.thumbnail = filename;
  try {
    await pack.save();
  } catch (error) {
    pack.thumbnailStorageId = oldThumbnail;
    pack.thumbnail = previousThumbnail;
    await deleteThumbnail(storageId).catch(() => {});
    throw error;
  }
  if (oldThumbnail) await deleteThumbnail(oldThumbnail).catch(() => {});
  return storageId;
}

// ---- Pack showcase videos ----

const MAX_GALLERY_VIDEOS = 4;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

// Read the first bytes of a file to tell if it is really an MP4 or a WebM.
// A file name and a MIME type come from the client, so they cannot be trusted.
// MP4 files carry an "ftyp" box at byte 4; WebM files start with the EBML
// header and name the "webm" document type near the start.
function detectVideoType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return '';
  if (buffer.slice(4, 8).toString('latin1') === 'ftyp') return 'video/mp4';
  const isEbml = buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
  if (isEbml && buffer.slice(4, Math.min(buffer.length, 256)).includes(Buffer.from('webm', 'latin1'))) {
    return 'video/webm';
  }
  return '';
}

async function storeVideoBuffer(buffer, filename, contentType = 'video/mp4') {
  return storeBuffer(PACK_VIDEO_BUCKET, buffer, filename, contentType);
}

async function deleteVideo(videoStorageId) {
  return deleteStoredFile(PACK_VIDEO_BUCKET, videoStorageId);
}

async function getVideoStream(videoStorageId) {
  return findStoredFile(PACK_VIDEO_BUCKET, videoStorageId);
}

function packVideos(pack) {
  const list = Array.isArray(pack && pack.galleryVideos) ? pack.galleryVideos : [];
  return list
    .filter((video) => video && video.storageId)
    .map((video) => ({
      id: String(video.storageId),
      url: `/packs/${pack._id}/video/${video.storageId}`,
      filename: video.filename || '',
      contentType: video.contentType || 'video/mp4',
      size: video.size || 0,
    }));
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
  if (!hasStoredThumbnail(pack)) return thumbnailFallback(pack);
  // The version key makes a browser fetch the new picture after the owner
  // updates the thumbnail, instead of showing the cached old one for a day.
  const version = pack.updatedAt ? new Date(pack.updatedAt).getTime() : '';
  return `/packs/${pack._id}/thumbnail${version ? `?v=${version}` : ''}`;
}

// The pack page gallery shows the main image first, then the thumbnail and
// these pictures.
const MAX_GALLERY_IMAGES = 8;

function galleryImageUrl(pack, image) {
  const id = image && (image.storageId || image);
  if (!pack || !pack._id || !id) return '';
  return `/packs/${pack._id}/gallery/${id}`;
}

// The gallery entries a view can render, with a ready URL for each picture.
function packGallery(pack) {
  const list = Array.isArray(pack && pack.galleryImages) ? pack.galleryImages : [];
  return list
    .filter((image) => image && image.storageId)
    .map((image) => ({
      id: String(image.storageId),
      url: galleryImageUrl(pack, image),
      filename: image.filename || '',
      contentType: image.contentType || '',
    }));
}

// The chosen main picture, or '' when the thumbnail is the main image. An id
// that is no longer in the gallery list counts as not chosen.
function packMainImageId(pack) {
  const id = pack && pack.mainImageStorageId ? String(pack.mainImageStorageId) : '';
  if (!id) return '';
  const list = Array.isArray(pack.galleryImages) ? pack.galleryImages : [];
  return list.some((image) => image && String(image.storageId) === id) ? id : '';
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

  const updated = await Pack.findByIdAndUpdate(id, { $inc: { downloads: 1 } }, { new: true }).lean();
  if (updated) await logPackSignal(id, 'download');
  return updated;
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
  if (!updated) return null;
  await logPackSignal(id, 'view');
  return { ...updated, counted: true };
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
  if (field === 'likedBy' && updated) {
    if (!included) await logPackSignal(id, 'like');
    else await PackSignal.findOneAndDelete({ packId: pack._id, type: 'like' }).catch(() => {});
  }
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
// The average weighs each vote by the age of the account behind it, worked out
// on each read, so a voter who stays counts more than on the day of the vote.
// The count stays a plain count of the votes.
function summarizeRatings(pack, accountId, at = new Date()) {
  const ratings = readRatings(pack);
  const count = ratings.length;
  const totalWeight = ratings.reduce((total, rating) => total + rowWeight(rating, at), 0);
  const weightedSum = ratings.reduce((total, rating) => total + Number(rating.value) * rowWeight(rating, at), 0);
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
function ratingSummary(ratings, at = new Date()) {
  const list = Array.isArray(ratings) ? ratings : [];
  const count = list.length;
  const sum = list.reduce((total, row) => total + Number(row.value || 0), 0);
  const totalWeight = list.reduce((total, row) => total + rowWeight(row, at), 0);
  const weightedSum = list.reduce((total, row) => total + Number(row.value || 0) * rowWeight(row, at), 0);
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
// The row keeps the day the voter joined, not a weight. The weight is worked
// out from that date on each read, so the vote counts more as the voter stays.
async function setPackRating(id, accountId, value, { voterCreatedAt = null } = {}) {
  if (!mongoose.isValidObjectId(id) || !accountId) return null;
  const rating = Math.round(Number(value));
  if (!Number.isFinite(rating) || rating < 0 || rating > RATING_MAX) {
    throw new Error('Choose a rating from 1 to 5 stars.');
  }

  const voter = String(accountId);
  const now = new Date();
  const joinedAt = voterCreatedAt ? new Date(voterCreatedAt) : null;
  const validJoinedAt = joinedAt && Number.isFinite(joinedAt.getTime()) ? joinedAt : null;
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
            : { $concatArrays: [others, [{ accountId: voter, value: rating, voterCreatedAt: validJoinedAt, createdAt: now }]] },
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
                            in: { $multiply: ['$$row.value', weightExpression('$$row.voterCreatedAt', now)] },
                          },
                        },
                      },
                      {
                        $sum: {
                          $map: {
                            input: '$ratings',
                            as: 'row',
                            in: weightExpression('$$row.voterCreatedAt', now),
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
      const weight = rowWeight(rating, now);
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

// The day each voter joined, read once for a batch of packs. The vote rows only
// hold the account id, so the repair needs the account records to give an old
// vote the date it was written before rows kept one. A voter whose account is
// gone gets no date and keeps a full vote.
async function voterCreatedAtMap(accountIds) {
  const ids = [...new Set((Array.isArray(accountIds) ? accountIds : [])
    .map((id) => String(id || ''))
    .filter((id) => mongoose.isValidObjectId(id)))];
  const map = new Map();
  if (!ids.length) return map;

  const { getAccountCollection } = require('./accountStore');
  const accounts = await (await getAccountCollection())
    .find({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } })
    .project({ createdAt: 1 })
    .toArray();
  accounts.forEach((account) => {
    if (account.createdAt) map.set(String(account._id), account.createdAt);
  });
  return map;
}

async function rebuildPackRatings({ apply = false, batchSize = REBUILD_BATCH_SIZE } = {}) {
  const limit = Math.max(1, Number(batchSize) || REBUILD_BATCH_SIZE);
  const report = { packs: 0, duplicates: 0, dated: 0, changed: 0 };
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

    // One account read for the whole batch: the voter dates for every row that
    // has none yet.
    const joinedAt = await voterCreatedAtMap(
      batch.flatMap((pack) => (Array.isArray(pack.ratings) ? pack.ratings : []).map((row) => row && row.accountId))
    );
    const now = new Date();

    const changes = [];
    batch.forEach((pack) => {
      report.packs += 1;
      const original = Array.isArray(pack.ratings) ? pack.ratings : [];
      let filled = 0;
      const rows = original.map((row) => {
        const next = { ...row };
        // The old field held a weight from the day of the vote. The date
        // replaces it, so the same vote can grow with its voter.
        delete next.weight;
        if (!next.voterCreatedAt) {
          const joined = joinedAt.get(String(next.accountId));
          if (joined) {
            next.voterCreatedAt = joined;
            filled += 1;
          }
        }
        return next;
      });
      const droppedWeight = original.some((row) => row && row.weight !== undefined);
      const kept = collapseRatings(rows);
      const summary = ratingSummary(kept, now);
      const sameNumbers = Number(pack.ratingSum) === summary.sum
        && Number(pack.ratingCount) === summary.count
        && Number(pack.ratingAverage) === summary.average;

      if (kept.length !== original.length) report.duplicates += 1;
      report.dated += filled;
      if (kept.length !== original.length || filled || droppedWeight || !sameNumbers) {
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
  getPackThumbnailSource,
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
  MAX_GALLERY_IMAGES,
  packGallery,
  packMainImageId,
  isPackOwner,
  ownedPackFilter,
  replacePackThumbnail,
  MAX_GALLERY_VIDEOS,
  MAX_VIDEO_BYTES,
  detectVideoType,
  storeVideoBuffer,
  deleteVideo,
  getVideoStream,
  packVideos,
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
  CATEGORIES,
  PLAY_STYLES,
  RESOLUTIONS,
  SORT_OPTIONS,
  SORT_VALUES,
  TRENDING,
  SIGNAL_TYPES,
  cleanSlug,
  cleanResolution,
  cleanVersion,
  normalizeSort,
  categoryLabel,
  playLabel,
  readLibraryFilters,
  buildPackFilter,
  getLibraryFilterOptions,
  logPackSignal,
  recordImpressions,
  browsePacks,
  countBrowsePacks,
};