// Profile banners live in their own GridFS bucket, separate from pack
// thumbnails and profile backgrounds, and are streamed by URL.

const mongoose = require('mongoose');

const BANNER_BUCKET = 'profileBanners';

function gridFsBucket() {
  if (mongoose.connection.readyState !== 1) throw new Error('MongoDB must be connected to store files.');
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BANNER_BUCKET });
}

async function storeBannerBuffer(buffer, filename, contentType = 'image/jpeg') {
  const bucket = gridFsBucket();
  return new Promise((resolve, reject) => {
    const upload = bucket.openUploadStream(filename, { contentType });
    upload.on('error', reject).on('finish', () => resolve(upload.id));
    upload.end(buffer);
  });
}

async function getBannerStream(storageId) {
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

module.exports = { storeBannerBuffer, getBannerStream };
