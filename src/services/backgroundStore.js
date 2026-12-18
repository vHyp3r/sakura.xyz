// Profile background images live in their own GridFS bucket, so they stay
// separate from pack thumbnails and can be streamed by URL.
const mongoose = require('mongoose');

const BACKGROUND_BUCKET = 'profileBackgrounds';

function gridFsBucket() {
  if (mongoose.connection.readyState !== 1) throw new Error('MongoDB must be connected to store files.');
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BACKGROUND_BUCKET });
}

async function storeBackgroundBuffer(buffer, filename, contentType = 'image/png') {
  const bucket = gridFsBucket();
  return new Promise((resolve, reject) => {
    const upload = bucket.openUploadStream(filename, { contentType });
    upload.on('error', reject).on('finish', () => resolve(upload.id));
    upload.end(buffer);
  });
}

async function getBackgroundStream(storageId) {
  if (!storageId || mongoose.connection.readyState !== 1) return null;
  if (!mongoose.isValidObjectId(storageId)) return null;
  let id;
  try {
    id = new mongoose.Types.ObjectId(String(storageId));
  } catch (_) {
    return null;
  }
  const bucket = gridFsBucket();
  const files = await bucket.find({ _id: id }).toArray();
  return files[0] ? { bucket, file: files[0] } : null;
}

module.exports = { storeBackgroundBuffer, getBackgroundStream };
