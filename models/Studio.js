const mongoose = require('mongoose');

// Data for the community and creator features. Each model lives in its own
// collection, and every list is keyed by the account that owns it.

const collectionSchema = new mongoose.Schema(
  {
    ownerId: { type: String, required: true, index: true },
    ownerName: { type: String, default: '' },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, default: '', maxlength: 240 },
    slug: { type: String, required: true, unique: true },
    isPublic: { type: Boolean, default: false },
    packIds: { type: [String], default: [] },
  },
  { timestamps: true }
);
collectionSchema.index({ ownerId: 1, createdAt: -1 });

const followSchema = new mongoose.Schema(
  {
    followerId: { type: String, required: true },
    creator: { type: String, required: true, lowercase: true, trim: true },
  },
  { timestamps: true }
);
followSchema.index({ followerId: 1, creator: 1 }, { unique: true });
followSchema.index({ creator: 1 });

const savedSearchSchema = new mongoose.Schema(
  {
    accountId: { type: String, required: true },
    query: { type: String, required: true, trim: true, maxlength: 100 },
    alertsOn: { type: Boolean, default: true },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
savedSearchSchema.index({ accountId: 1, query: 1 }, { unique: true });
savedSearchSchema.index({ accountId: 1, createdAt: -1 });

const packUpdateSchema = new mongoose.Schema(
  {
    packId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    version: { type: String, required: true, trim: true, maxlength: 30 },
    notes: { type: String, required: true, trim: true, maxlength: 1000 },
    createdBy: { type: String, default: '' },
  },
  { timestamps: true }
);
packUpdateSchema.index({ packId: 1, createdAt: -1 });

const issueReportSchema = new mongoose.Schema(
  {
    packId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    reporterId: { type: String, default: '' },
    reporterName: { type: String, default: 'Guest' },
    category: {
      type: String,
      enum: ['broken-texture', 'wrong-version', 'stolen-work', 'broken-file', 'other'],
      default: 'other',
    },
    body: { type: String, default: '', maxlength: 800 },
    status: { type: String, enum: ['open', 'resolved'], default: 'open' },
    resolvedBy: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
issueReportSchema.index({ packId: 1, createdAt: -1 });

const packRequestSchema = new mongoose.Schema(
  {
    authorId: { type: String, default: '' },
    authorName: { type: String, default: 'Guest' },
    title: { type: String, required: true, trim: true, maxlength: 90 },
    description: { type: String, default: '', maxlength: 800 },
    resolution: { type: String, default: '', maxlength: 20 },
    tags: { type: [String], default: [] },
    status: { type: String, enum: ['open', 'claimed', 'fulfilled'], default: 'open' },
    claimedBy: { type: String, default: '' },
    claimerName: { type: String, default: '' },
    packId: { type: String, default: '' },
    fulfilledAt: { type: Date, default: null },
    votes: { type: [String], default: [] },
  },
  { timestamps: true }
);
packRequestSchema.index({ status: 1, createdAt: -1 });

// A small event log for the creator chart. Lifetime totals stay on the pack;
// this log only answers "what happened on each of the last days".
const packEventSchema = new mongoose.Schema(
  {
    packId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    ownerId: { type: String, default: '', index: true },
    type: { type: String, enum: ['view', 'download'], required: true },
    createdAt: { type: Date, default: Date.now, expires: 90 * 24 * 60 * 60 },
  }
);
packEventSchema.index({ ownerId: 1, createdAt: -1 });

module.exports = {
  Collection: mongoose.model('Collection', collectionSchema),
  PackEvent: mongoose.model('PackEvent', packEventSchema),
  Follow: mongoose.model('Follow', followSchema),
  SavedSearch: mongoose.model('SavedSearch', savedSearchSchema),
  PackUpdate: mongoose.model('PackUpdate', packUpdateSchema),
  IssueReport: mongoose.model('IssueReport', issueReportSchema),
  PackRequest: mongoose.model('PackRequest', packRequestSchema),
};
