const mongoose = require('mongoose');

// One small row for each public action on a pack: a view, a download, a like
// or a card shown in the library. The trending sort reads the rows of the last
// days and weighs fresh ones more. Rows expire after 30 days, so the table
// stays small and no long history piles up.
const packSignalSchema = new mongoose.Schema(
  {
    packId: { type: mongoose.Schema.Types.ObjectId, required: true },
    type: {
      type: String,
      enum: ['view', 'download', 'like', 'impression'],
      required: true,
    },
    value: { type: Number, default: 1 },
    createdAt: { type: Date, default: Date.now, expires: 30 * 24 * 60 * 60 },
  }
);

packSignalSchema.index({ packId: 1, type: 1, createdAt: -1 });
packSignalSchema.index({ type: 1, createdAt: -1 });

module.exports = mongoose.model('PackSignal', packSignalSchema);
