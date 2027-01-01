const mongoose = require('mongoose');
const { rowWeight } = require('../src/lib/ratingWeight');

const packSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    resolution: { type: String, default: '' },
    category: { type: String, default: '' },
    tags: { type: [String], default: [] },
    uploader: { type: String, default: 'Anonymous' },
    uploaderId: { type: String, default: '' },
    // Where the upload came from. A Discord upload records the Discord user id
    // so staff can trace it, while uploaderId points at the linked Sakura account.
    source: { type: String, default: '' },
    discordUserId: { type: String, default: '' },
    thumbnail: { type: String, default: '/images/default-thumbnail.svg' },
    // Thumbnail bytes live in the packThumbnails GridFS bucket; the document
    // only records which blob belongs to the pack. Documents written before
    // that change still carry an inline `thumbnailData` string, which the
    // thumbnail route reads until scripts/migrate-thumbnails.js runs.
    thumbnailStorageId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // Extra pictures for the pack page gallery. Each blob lives in the same
    // packThumbnails GridFS bucket as the thumbnail. Only ids and names are
    // stored here, so list queries stay small; the document whitelist in
    // packService keeps this list out of pack cards.
    galleryImages: {
      type: [{
        storageId: { type: mongoose.Schema.Types.ObjectId, required: true },
        filename: { type: String, default: '' },
        contentType: { type: String, default: 'image/jpeg' },
        uploadedAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
    // Short showcase videos for the pack preview. Each blob lives in the
    // packVideos GridFS bucket; only ids and names are stored here.
    galleryVideos: {
      type: [{
        storageId: { type: mongoose.Schema.Types.ObjectId, required: true },
        filename: { type: String, default: '' },
        contentType: { type: String, default: 'video/mp4' },
        size: { type: Number, default: 0 },
        uploadedAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
    // The gallery picture the owner picked as the main image on the pack page.
    // Empty means the thumbnail is the main image, as before.
    mainImageStorageId: { type: mongoose.Schema.Types.ObjectId, default: null },
    file: { type: String, required: true },
    fileStorageId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // Size of the stored archive, used for the per-account upload allowance.
    fileSize: { type: Number, default: 0 },
    originalFileName: { type: String, default: '' },
    javaFile: { type: String, default: '' },
    javaFileStorageId: { type: mongoose.Schema.Types.ObjectId, default: null },
    originalJavaFileName: { type: String, default: '' },
    bedrockVersion: { type: String, default: '' },
    javaVersion: { type: String, default: '' },
    downloads: { type: Number, default: 0 },
    views: { type: Number, default: 0 },
    likedBy: { type: [String], default: [] },
    superReactedBy: { type: [String], default: [] },
    // One rating per account, 1 to 5. This list is the record of the votes.
    ratings: {
      type: [{
        accountId: String,
        value: Number,
        // The day the voter's account was made. The weight of the vote comes
        // from this date at read time, so a voter who stays counts more. A row
        // with no date counts as a full vote.
        voterCreatedAt: { type: Date, default: null },
        createdAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
    // A copy of the list for the pack cards and the sort by rating. The guards
    // at the end of this file write the three numbers whenever a write changes
    // the list, so they cannot drift away from the votes.
    ratingSum: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
    ratingAverage: { type: Number, default: 0 },
    comments: {
      type: [{
        accountId: String,
        username: String,
        body: String,
        createdAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
    isPort: { type: Boolean, default: false },
    isRecolor: { type: Boolean, default: false },
    // Who can download the pack: free for everyone, or members only through a
    // weekly claim in the Members' vault. Paid packs are reserved for a later step.
    access: {
      type: String,
      enum: ['free', 'members', 'paid'],
      default: 'free',
    },
    // Uploads start as pending and are hidden from the public library until a
    // moderator approves them. Packs created before moderation existed have no
    // status field and stay visible.
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'approved',
    },
    reviewedBy: { type: String, default: '' },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Text index for full-text search
packSchema.index({
  name: 'text',
  description: 'text',
  tags: 'text',
  category: 'text',
  resolution: 'text',
  uploader: 'text',
});

// Exact tag lookup: a text search tokenizes punctuation and stems words, so a
// tag like "low-fire" or "1.21" needs its own index to match as written.
packSchema.index({ tags: 1 });

// Every public query filters on status first, so the status prefix lets MongoDB
// serve the sort from the index instead of sorting the collection in memory.
packSchema.index({ status: 1, createdAt: -1 });
packSchema.index({ status: 1, downloads: -1, createdAt: -1 });
// Moderation queue: pending oldest-first and the recently-reviewed list.
packSchema.index({ status: 1, reviewedAt: -1 });
// Upload allowance and the profile's "my packs" list.
packSchema.index({ uploaderId: 1, createdAt: -1 });
// The account summary looks for a pack with "uploaderId = me OR uploader = my
// name". The first branch uses the index above; without this one the second
// branch read every pack on each profile view.
packSchema.index({ uploader: 1, createdAt: -1 });
// The profile's authored-comments lookup reaches into the array field.
packSchema.index({ 'comments.accountId': 1 });
// The "Top rated" list sorts on the stored summary, so the index answers it
// without reading the votes of every pack.
packSchema.index({ status: 1, ratingAverage: -1, ratingCount: -1 });

// ---- Rating summary guards ----
//
// The votes are the record and the three numbers are a copy. A write that
// changes the votes must write the numbers in the same write, or a card shows
// an old average. These guards cover:
//   - a document write (create, insertMany, save);
//   - a query update with $set, $push, $addToSet or $pull on the list;
//   - a query update with $set, $unset or $inc on "ratings.<index>".<field>.
// A list change outside that set is refused with an error, and an aggregation
// pipeline writes its own numbers, so nothing reaches MongoDB with an old
// average next to a new list.

const RATING_MIN = 1;
const RATING_MAX = 5;

// A value outside 1 to 5 is ignored, as the read side ignores it, so bad data in
// the list cannot skew a card.
//
// The sum and the count stay plain, so a card can say "3 ratings". The average
// weighs each row by the age of its voter at the moment of this write, so a new
// account moves it less than an old one. The detail page works the same average
// out again on each read, so the stored copy only lags until the next vote or
// repair.
function summarizeRatings(ratings, at = new Date()) {
  const list = (Array.isArray(ratings) ? ratings : []).filter((rating) => {
    const value = Number(rating && rating.value);
    return Number.isFinite(value) && value >= RATING_MIN && value <= RATING_MAX;
  });
  const count = list.length;
  const sum = list.reduce((total, rating) => total + Number(rating.value), 0);
  const totalWeight = list.reduce((total, rating) => total + rowWeight(rating, at), 0);
  const weightedSum = list.reduce((total, rating) => total + Number(rating.value) * rowWeight(rating, at), 0);
  return {
    ratingSum: sum,
    ratingCount: count,
    ratingAverage: totalWeight ? Math.round((weightedSum / totalWeight) * 10) / 10 : 0,
  };
}

function writeRatingSummary(doc, at = new Date()) {
  const summary = summarizeRatings(doc.ratings, at);
  doc.ratingSum = summary.ratingSum;
  doc.ratingCount = summary.ratingCount;
  doc.ratingAverage = summary.ratingAverage;
}

// Pack.create, insertMany and doc.save() all pass through validation, so a new
// document or a changed list always carries numbers that match the list.
packSchema.pre('validate', function () {
  if (this.isNew || this.isModified('ratings')) writeRatingSummary(this);
});

// The operators this guard can work out from the stored list:
//   - a change to the whole list: $set, $push, $addToSet, $pull
//   - a change to one row: $set, $unset, $inc on "ratings.<index>".<field>
// Any other change to the list is refused, so an old number cannot be written
// by a path nobody thought about.
const LIST_OPERATORS = ['$set', '$push', '$addToSet', '$pull'];
const ROW_OPERATORS = ['$set', '$unset', '$inc'];

function touchedRatingFields(update) {
  const fields = [];
  Object.keys(update).forEach((operator) => {
    const group = update[operator];
    if (!group || typeof group !== 'object' || Array.isArray(group)) return;
    Object.keys(group).forEach((field) => {
      if (field === 'ratings' || field.startsWith('ratings.')) fields.push({ operator, field });
    });
  });
  return fields;
}

function canWorkOut({ operator, field }) {
  if (field === 'ratings') return LIST_OPERATORS.includes(operator);
  return ROW_OPERATORS.includes(operator);
}

// One row of the list, such as "0.value", changed by $set, $unset or $inc. An
// index outside the list changes nothing, as MongoDB would change nothing.
function changeRatingRow(ratings, path, operator, value) {
  const [indexText, field] = path.split('.');
  const index = Number(indexText);
  if (!Number.isInteger(index) || index < 0 || index >= ratings.length) return ratings;

  const next = ratings.slice();
  if (!field) {
    if (operator === '$set') next[index] = value;
    else next.splice(index, 1);
    return next;
  }

  const row = { ...(next[index] || {}) };
  if (operator === '$set') row[field] = value;
  else if (operator === '$unset') delete row[field];
  else row[field] = Number(row[field] || 0) + Number(value);
  next[index] = row;
  return next;
}

// What the list becomes after an update. Only the list operators are read; any
// other field in the same update goes to MongoDB as it is.
function listAfterUpdate(current, update) {
  let list = Array.isArray(current) ? current.slice() : [];

  if (Array.isArray(update.$set && update.$set.ratings)) {
    list = update.$set.ratings.slice();
  }

  if (update.$pull && update.$pull.ratings !== undefined) {
    const match = update.$pull.ratings;
    list = list.filter((rating) => {
      if (match && typeof match === 'object' && !Array.isArray(match)) {
        // $pull with fields removes each row that matches all of them.
        return !Object.entries(match).every(([key, value]) => String(rating && rating[key]) === String(value));
      }
      // $pull with a plain value removes a row by account id or by value.
      return String(rating && rating.accountId) !== String(match)
        && String(rating && rating.value) !== String(match);
    });
  }

  if (update.$push && update.$push.ratings !== undefined) {
    const pushed = update.$push.ratings;
    if (pushed && Array.isArray(pushed.$each)) list = list.concat(pushed.$each);
    else if (pushed !== null && pushed !== undefined) list = list.concat([pushed]);
  }

  if (update.$addToSet && update.$addToSet.ratings !== undefined) {
    const added = update.$addToSet.ratings;
    const rows = added && Array.isArray(added.$each) ? added.$each : [added];
    rows.forEach((row) => {
      const key = String(row && row.accountId);
      if (!list.some((rating) => String(rating && rating.accountId) === key)) list.push(row);
    });
  }

  return list;
}

// A query update cannot work out the new list on its own, so this guard reads
// the stored list, computes the new one, and turns the change into a $set of
// the list and the numbers. That covers the whole-list operators and a row by
// index, as listed above. An aggregation pipeline (the vote route) writes its
// own numbers and is left alone; a list change this guard cannot work out is
// refused rather than written with an old number next to it.
packSchema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], async function () {
  let update = this.getUpdate();
  if (!update || Array.isArray(update)) return;

  // A plain object replaces the whole document in MongoDB terms; keep the
  // intent explicit so the numbers are written next to the list.
  if (Array.isArray(update.ratings) && !update.$set) {
    const { ratings, ...rest } = update;
    update = { ...rest, $set: { ratings } };
  }

  const fields = touchedRatingFields(update);
  if (!fields.length) return;
  if (fields.some((entry) => !canWorkOut(entry))) {
    throw new Error('Pack: this update changes ratings in a way the summary guard does not handle. Change the whole ratings list together with ratingSum, ratingCount and ratingAverage.');
  }

  const pack = await this.model.findOne(this.getQuery()).select('ratings').lean();
  if (!pack) return;

  let ratings = listAfterUpdate(pack.ratings, update);
  fields.forEach(({ operator, field }) => {
    if (field === 'ratings') return;
    ratings = changeRatingRow(ratings, field.slice('ratings.'.length), operator, update[operator][field]);
  });

  // Every ratings change now travels in $set, so drop the ratings keys from
  // the operators that carried them and write the list and the numbers there.
  const nextUpdate = {};
  Object.keys(update).forEach((operator) => {
    if (!operator.startsWith('$')) return;
    const group = update[operator];
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      nextUpdate[operator] = group;
      return;
    }
    const rest = {};
    Object.keys(group).forEach((field) => {
      if (field === 'ratings' || field.startsWith('ratings.')) return;
      rest[field] = group[field];
    });
    if (Object.keys(rest).length) nextUpdate[operator] = rest;
  });
  nextUpdate.$set = { ...(nextUpdate.$set || {}), ratings, ...summarizeRatings(ratings) };

  this.setUpdate(nextUpdate);
});

module.exports = mongoose.model('Pack', packSchema);