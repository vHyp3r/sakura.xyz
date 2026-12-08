#!/usr/bin/env node
/**
 * Move thumbnails that were inlined on pack documents into the packThumbnails
 * GridFS bucket. Safe to run repeatedly: packs that already point at a blob only
 * have the leftover inline string removed, and an unparseable data URI is left
 * untouched so nothing is lost.
 *
 * Usage:
 *   npm run migrate-thumbnails -- --dry-run   # report what would move
 *   npm run migrate-thumbnails                # move thumbnails and unset the field
 */
require('dotenv').config();
const mongoose = require('mongoose');
const { getMongoUri } = require('../src/services/dataStore');
const { storeThumbnailBuffer } = require('../src/services/packService');

const DATA_URI = /^data:([^;,]+);base64,([a-z0-9+/=\s]+)$/i;
const EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function formatKb(bytes) {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function migrateThumbnails({ dryRun = false } = {}) {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('MongoDB must be connected before migrating thumbnails.');
  }

  const collection = mongoose.connection.db.collection('packs');
  const stats = { scanned: 0, moved: 0, alreadyStored: 0, cleared: 0, skipped: 0, failed: 0 };

  const cursor = collection.find({ thumbnailData: { $type: 'string', $ne: '' } });
  for await (const pack of cursor) {
    stats.scanned += 1;

    // A pack that already has a blob keeps it; only the stale inline copy goes.
    if (pack.thumbnailStorageId) {
      stats.alreadyStored += 1;
      if (!dryRun) {
        await collection.updateOne({ _id: pack._id }, { $unset: { thumbnailData: '' } });
      }
      continue;
    }

    const match = DATA_URI.exec(pack.thumbnailData);
    const buffer = match ? Buffer.from(match[2].replace(/\s+/g, ''), 'base64') : null;
    if (!match || !buffer || !buffer.length) {
      stats.skipped += 1;
      console.warn(`skip ${pack._id} "${pack.name || 'untitled'}": thumbnailData is not a readable image data URI`);
      continue;
    }

    const contentType = match[1].trim().toLowerCase();
    const extension = EXTENSIONS[contentType] || 'bin';

    if (dryRun) {
      stats.moved += 1;
      console.log(`would move ${formatKb(buffer.length)} ${contentType} for ${pack._id} "${pack.name || 'untitled'}"`);
      continue;
    }

    try {
      const thumbnailStorageId = await storeThumbnailBuffer(
        buffer,
        `thumbnail-${pack._id}.${extension}`,
        contentType
      );
      await collection.updateOne(
        { _id: pack._id },
        { $set: { thumbnailStorageId }, $unset: { thumbnailData: '' } }
      );
      stats.moved += 1;
      console.log(`moved ${formatKb(buffer.length)} ${contentType} for ${pack._id} "${pack.name || 'untitled'}"`);
    } catch (error) {
      stats.failed += 1;
      console.error(`failed ${pack._id}: ${error.message}`);
    }
  }

  // Older seeds wrote an empty string for packs with no thumbnail; drop those too.
  const cleared = await collection.updateMany(
    { thumbnailData: '' },
    { $unset: { thumbnailData: '' } }
  );
  stats.cleared = cleared.modifiedCount || 0;

  return stats;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const mongoUri = getMongoUri();
  if (!mongoUri) {
    console.error('MongoDB is not configured. Set MONGODB_URI in the environment.');
    process.exitCode = 1;
    return;
  }

  await mongoose.connect(mongoUri);
  console.log(`Connected to MongoDB${dryRun ? ' (dry run)' : ''}`);

  try {
    const stats = await migrateThumbnails({ dryRun });
    console.log(
      `${dryRun ? 'Would move' : 'Moved'} ${stats.moved} thumbnail(s); ` +
      `${stats.alreadyStored} already stored, ${stats.cleared} empty field(s) cleared, ` +
      `${stats.skipped} skipped, ${stats.failed} failed of ${stats.scanned} inline.`
    );
    if (stats.failed) process.exitCode = 1;
  } finally {
    await mongoose.connection.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Thumbnail migration failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { migrateThumbnails };
