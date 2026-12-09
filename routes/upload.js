const express = require('express');
const router = express.Router();
const csrf = require('csurf');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const AdmZip = require('adm-zip');
const {
  createPack,
  storePackFile,
  storeThumbnailBuffer,
  deletePackFile,
  deleteThumbnail,
  getUploadUsage,
} = require('../src/services/packService');
const { getAccountSession } = require('../src/services/accountAuth');
const { MCPACK, UPLOAD } = require('../src/config/limits');
const { sendCsrfFailure } = require('../src/lib/csrfFailure');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Same cookie settings as server.js. The check sits inside this router because a
// multipart body is only readable after multer has parsed it; a check at the
// mount point sees no _csrf field and rejects every real upload.
const csrfProtection = csrf({ cookie: { httpOnly: true, sameSite: 'lax', secure: IS_PRODUCTION } });

// Zip bomb protection limits for .mcpack uploads
const { MAX_ENTRIES: MAX_MCPACK_ENTRIES, MAX_UNCOMPRESSED_BYTES: MAX_MCPACK_UNCOMPRESSED, MAX_COMPRESSION_RATIO: MAX_MCPACK_COMPRESSION_RATIO } = MCPACK;

// Keep in sync with the upload page copy and the README.
const MAX_FILE_SIZE = 100 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

// Only raster images are accepted as thumbnails. SVG is deliberately excluded:
// it can carry script and the uploads directory is served from this origin.
const THUMBNAIL_TYPES = new Map([
  ['image/png', /\.png$/i],
  ['image/jpeg', /\.jpe?g$/i],
  ['image/webp', /\.webp$/i],
  ['image/gif', /\.gif$/i],
]);

function uploadError(message, status = 400, title = 'Upload failed') {
  const error = new Error(message);
  error.status = status;
  error.title = title;
  return error;
}

// Validate .mcpack file structure (must be a valid Bedrock pack with manifest.json)
function validateMcpack(input) {
  try {
    const zip = new AdmZip(input);
    const entries = zip.getEntries();

    if (entries.length > MAX_MCPACK_ENTRIES) {
      return { valid: false, error: `Pack contains too many files (max ${MAX_MCPACK_ENTRIES}).` };
    }

    let totalUncompressed = 0;
    let totalCompressed = 0;
    let hasManifest = false;

    for (const entry of entries) {
      if (!entry.isDirectory) {
        totalUncompressed += entry.header.size || 0;
        totalCompressed += entry.header.compressedSize || 0;
        if (entry.entryName === 'manifest.json') hasManifest = true;
      }
    }

    if (totalUncompressed > MAX_MCPACK_UNCOMPRESSED) {
      return { valid: false, error: `Pack uncompressed size exceeds ${MAX_MCPACK_UNCOMPRESSED / 1024 / 1024} MB limit.` };
    }
    if (totalCompressed > 0 && totalUncompressed / totalCompressed > MAX_MCPACK_COMPRESSION_RATIO) {
      return { valid: false, error: `Pack compression ratio exceeds ${MAX_MCPACK_COMPRESSION_RATIO}:1 limit (possible zip bomb).` };
    }

    if (!hasManifest) {
      return { valid: false, error: 'Invalid .mcpack: missing manifest.json.' };
    }

    const manifestEntry = zip.getEntry('manifest.json');
    if (manifestEntry) {
      const manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
      if (!manifest.header || !manifest.modules) {
        return { valid: false, error: 'Invalid manifest.json structure.' };
      }
      if (!manifest.modules.some((m) => m.type === 'resources')) {
        return { valid: false, error: 'Pack must contain a resources module.' };
      }
    }

    return { valid: true };
  } catch (error) {
    return { valid: false, error: 'Invalid .mcpack file: not a valid zip archive.' };
  }
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadDir = path.join(__dirname, '../public/uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname).toLowerCase());
  },
});

const upload = multer({
  storage: storage,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 2,
  },
  fileFilter: function (req, file, cb) {
    if (file.fieldname === 'packFile') {
      if (path.extname(file.originalname).toLowerCase() !== '.mcpack') {
        return cb(uploadError('The pack file must be a .mcpack file.'));
      }
      return cb(null, true);
    }

    if (file.fieldname === 'thumbnail') {
      const allowedName = THUMBNAIL_TYPES.get(file.mimetype);

      if (!allowedName) {
        return cb(uploadError('Thumbnails must be a PNG, JPEG, WebP or GIF image.'));
      }
      if (!allowedName.test(file.originalname)) {
        return cb(uploadError('The thumbnail file extension does not match its image type.'));
      }
      return cb(null, true);
    }

    return cb(uploadError(`Unexpected file field "${file.fieldname}".`));
  },
});

// Multer writes uploads to a temporary file on the container disk. That disk is
// wiped on every deploy, so the pack itself lives in MongoDB GridFS and these
// temp files are removed as soon as they have been copied (or rejected).
async function removeFiles(files) {
  await Promise.all(
    Object.values(files || {})
      .flat()
      .map((file) => (file && file.path ? fs.promises.unlink(file.path).catch(() => {}) : null))
  );
}

function formatMb(bytes) {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

async function loadUploadUsage(accountId) {
  return getUploadUsage(accountId, new Date(Date.now() - UPLOAD.WINDOW_MS));
}

function quotaView(usage) {
  return {
    usedCount: usage.count,
    maxCount: UPLOAD.DAILY_COUNT,
    remainingCount: Math.max(0, UPLOAD.DAILY_COUNT - usage.count),
    usedMb: Math.round((usage.bytes / (1024 * 1024)) * 10) / 10,
    maxMb: Math.round(UPLOAD.DAILY_BYTES / (1024 * 1024)),
  };
}

// Uploading needs an account: it gives every pack an owner to talk to and stops
// anonymous drive-by uploads from filling storage.
function requireUploadAccount(req, res, next) {
  const session = getAccountSession(req);
  if (session && session.accountId) {
    req.uploadAccount = session;
    return next();
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return res.redirect('/login?returnTo=/upload');
  }

  return res.status(401).render('error', {
    title: 'Sign in to upload',
    message: 'You need a Sakura account to upload texture packs. Sign in, then come back to this page.',
    status: 401,
  });
}

// Rejects an over-quota upload before multer copies up to 100 MB to disk.
async function enforceUploadAllowance(req, res, next) {
  try {
    const usage = await loadUploadUsage(req.uploadAccount.accountId);

    if (usage.count >= UPLOAD.DAILY_COUNT) {
      return res.status(403).render('error', {
        title: 'Upload limit reached',
        message: `You have used all ${UPLOAD.DAILY_COUNT} uploads in your 24-hour allowance. Try again later today.`,
        status: 403,
      });
    }

    const declaredLength = Number(req.headers['content-length']);
    const remainingBytes = Math.max(0, UPLOAD.DAILY_BYTES - usage.bytes);
    if (Number.isFinite(declaredLength) && declaredLength > remainingBytes + 64 * 1024) {
      return res.status(403).render('error', {
        title: 'Upload limit reached',
        message: `That file is larger than the ${formatMb(remainingBytes)} of upload allowance you have left today.`,
        status: 403,
      });
    }

    req.uploadUsage = usage;
    return next();
  } catch (error) {
    return next(error);
  }
}

// Upload form page
router.get('/', requireUploadAccount, csrfProtection, async (req, res, next) => {
  try {
    const usage = await loadUploadUsage(req.uploadAccount.accountId);
    res.render('upload', {
      title: 'Upload Texture Pack',
      active: 'upload',
      account: req.uploadAccount,
      quota: quotaView(usage),
      // This router is mounted behind csrfProtection, so the form needs the
      // token here; res.locals does not carry it for /upload.
      csrfToken: req.csrfToken(),
    });
  } catch (error) {
    next(error);
  }
});

// Cheap token check for the upload page script. The browser sends nothing but
// the token here, so a form left open across a restart is caught before up to
// 100 MB of pack data goes over the network. The route ignores GET, so the
// client must POST; a bad token falls through to the error handler below and
// shows the same expired-form page as a real upload would.
router.post('/token', requireUploadAccount, csrfProtection, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true });
});

// Handle file upload
router.post(
  '/',
  requireUploadAccount,
  enforceUploadAllowance,
  upload.fields([
    { name: 'packFile', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 },
  ]),
  csrfProtection,
  async (req, res, next) => {
    const files = req.files || {};
    try {
      if (!files.packFile || !files.packFile.length) {
        removeFiles(files);
        throw uploadError('Choose a .mcpack file to upload.');
      }

      const packFile = files.packFile[0];
      const thumbnailFile = files.thumbnail ? files.thumbnail[0] : null;
      const packName = String(req.body.packName || '').trim();

      if (!packName) {
        throw uploadError('Choose a name for your pack.');
      }
      if (packName.length > 80) {
        throw uploadError('Pack names must be 80 characters or fewer.');
      }

      const validation = validateMcpack(packFile.path);
      if (!validation.valid) {
        removeFiles(files);
        throw uploadError(`Invalid pack file: ${validation.error}`);
      }

      if (thumbnailFile && thumbnailFile.size > MAX_THUMBNAIL_BYTES) {
        removeFiles(files);
        throw uploadError('That thumbnail is too large. The maximum size is 2 MB.');
      }

      // Re-check with the real file size; the pre-multer check only knows Content-Length.
      const usage = await loadUploadUsage(req.uploadAccount.accountId);
      if (usage.count >= UPLOAD.DAILY_COUNT || usage.bytes + packFile.size > UPLOAD.DAILY_BYTES) {
        throw uploadError(
          `That upload would exceed your 24-hour allowance of ${UPLOAD.DAILY_COUNT} packs and ${formatMb(UPLOAD.DAILY_BYTES)}.`,
          403,
          'Upload limit reached'
        );
      }

      const accountSession = req.uploadAccount;
      const thumbnailBuffer = thumbnailFile ? await fs.promises.readFile(thumbnailFile.path) : null;
      const fileStorageId = await storePackFile(packFile.path, packFile.originalname, packFile.mimetype);
      let thumbnailStorageId = null;

      try {
        // The image goes to its own GridFS bucket; the pack document keeps only
        // the blob id, so library and search queries stay small.
        if (thumbnailBuffer && thumbnailBuffer.length) {
          thumbnailStorageId = await storeThumbnailBuffer(
            thumbnailBuffer,
            thumbnailFile.originalname,
            thumbnailFile.mimetype
          );
        }

        const pack = await createPack({
          name: packName,
          description: req.body.description,
          category: req.body.category,
          tags: req.body.tags,
          resolution: req.body.resolution,
          uploader: accountSession?.username || 'Anonymous',
          uploaderId: accountSession?.accountId || '',
          // New uploads wait in the moderation queue; the upload page promises
          // that packs are reviewed before they appear in the library.
          status: 'pending',
          // The pack body is durably stored in GridFS; this marker keeps the
          // field truthful instead of pointing at a temp file that no longer exists.
          file: `gridfs:${fileStorageId}`,
          fileStorageId,
          fileSize: packFile.size,
          originalFileName: packFile.originalname,
          // Served from /packs/:id/thumbnail, which streams the GridFS blob above.
          thumbnail: thumbnailFile ? thumbnailFile.originalname : '/images/default-thumbnail.svg',
          thumbnailStorageId,
        });

        res.render('upload-success', {
          title: 'Upload Successful',
          active: 'upload',
          packName: pack.name,
          fileName: packFile.originalname,
          originalName: packFile.originalname,
          thumbnail: thumbnailFile ? thumbnailFile.originalname : null,
          packId: pack._id,
        });
      } catch (error) {
        // Do not leave unreferenced blobs behind when the pack row fails to save.
        await deletePackFile(fileStorageId).catch(() => {});
        if (thumbnailStorageId) await deleteThumbnail(thumbnailStorageId).catch(() => {});
        throw error;
      } finally {
        await removeFiles(files);
      }
    } catch (error) {
      await removeFiles(files);
      next(error);
    }
  }
);

// Multer and validation failures get a readable page instead of a 500.
router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    removeFiles(req.files).catch(() => {});

    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message =
      error.code === 'LIMIT_FILE_SIZE'
        ? 'That file is too large. The maximum size is 100 MB.'
        : 'That upload could not be processed. Check the file fields and try again.';

    return res.status(status).render('error', {
      title: 'Upload failed',
      message,
      status,
    });
  }

  // The upload form posts a token, so a page left open across a restart turns
  // this check into an error after multer has already written the temp files.
  // The /token route reaches this branch too, but without any files.
  if (error.code === 'EBADCSRFTOKEN') {
    removeFiles(req.files).catch(() => {});
    return sendCsrfFailure(req, res);
  }

  if (error.status && error.status < 500) {
    // A CSRF or validation failure can arrive after multer wrote temp files.
    removeFiles(req.files).catch(() => {});
    return res.status(error.status).render('error', {
      title: error.title || 'Upload failed',
      message: error.message,
      status: error.status,
    });
  }

  console.error('Upload failed:', error);
  return res.status(500).render('error', {
    title: 'Upload failed',
    message: 'The pack could not be saved. Please try again in a moment.',
    status: 500,
  });
});

module.exports = router;
