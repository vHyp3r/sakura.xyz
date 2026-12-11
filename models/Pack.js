const mongoose = require('mongoose');

const packSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    resolution: { type: String, default: '' },
    category: { type: String, default: '' },
    tags: { type: [String], default: [] },
    uploader: { type: String, default: 'Anonymous' },
    uploaderId: { type: String, default: '' },
    thumbnail: { type: String, default: '/images/default-thumbnail.svg' },
    // Thumbnail bytes live in the packThumbnails GridFS bucket; the document
    // only records which blob belongs to the pack. Documents written before
    // that change still carry an inline `thumbnailData` string, which the
    // thumbnail route reads until scripts/migrate-thumbnails.js runs.
    thumbnailStorageId: { type: mongoose.Schema.Types.ObjectId, default: null },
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
    // One rating per account, 1 to 5. The average and the count are worked out
    // from this list each time they are shown, so no stored number can drift
    // away from the votes.
    ratings: {
      type: [{
        accountId: String,
        value: Number,
        createdAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
    // The same numbers as the list above, kept for the pack cards and for a
    // sort by rating. One function writes all four together, and
    // scripts/rebuild-pack-ratings.js can rebuild them from the list.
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

module.exports = mongoose.model('Pack', packSchema);