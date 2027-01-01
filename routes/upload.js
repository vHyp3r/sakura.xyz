const express = require('express');
const router = express.Router();
const csrf = require('csurf');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const {
  createPack,
  storePackFile,
  storeThumbnailBuffer,
  deletePackFile,
  deleteThumbnail,
  getUploadUsage,
} = require('../src/services/packService');
const { getAccountSession } = require('../src/services/accountAuth');
const { getAccountById } = require('../src/services/accountService');
const { limitsFor, planFor } = require('../src/services/entitlements');
const { validateMcpack } = require('../src/services/mcpackValidator');
const { UPLOAD } = require('../src/config/limits');
const { sendCsrfFailure } = require('../src/lib/csrfFailure');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Same cookie settings as server.js. The check sits inside this router because a
// multipart body is only readable after multer has parsed it; a check at the
// mount point sees no _csrf field and rejects every real upload.
const csrfProtection = csrf({ cookie: { httpOnly: true, sameSite: 'lax', secure: IS_PRODUCTION } });


// The pack file limit comes from the account plan (see entitlements.js). This
// fallback covers a request with no plan loaded, and matches the member limit.
const DEFAULT_MAX_FILE_SIZE = 100 * 1024 * 1024;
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

// Multer is built per request so the pack file limit follows the plan.
function createUpload(maxBytes) {
  return multer({
    storage: storage,
    limits: {
      fileSize: maxBytes || DEFAULT_MAX_FILE_SIZE,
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
}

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

function quotaView(usage, maxFileMb = 100) {
  return {
    usedCount: usage.count,
    maxCount: UPLOAD.DAILY_COUNT,
    remainingCount: Math.max(0, UPLOAD.DAILY_COUNT - usage.count),
    usedMb: Math.round((usage.bytes / (1024 * 1024)) * 10) / 10,
    maxMb: Math.round(UPLOAD.DAILY_BYTES / (1024 * 1024)),
    maxFileMb,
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
    const [usage, account] = await Promise.all([
      loadUploadUsage(req.uploadAccount.accountId),
      getAccountById(req.uploadAccount.accountId).catch(() => null),
    ]);
    const plan = planFor(account);
    const limits = limitsFor(plan);
    req.uploadPlan = plan;
    req.uploadMaxMb = limits.uploadMaxMb;
    req.uploadMaxBytes = limits.uploadMaxMb * 1024 * 1024;

    const declaredLength = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > req.uploadMaxBytes + MAX_THUMBNAIL_BYTES + 64 * 1024) {
      return res.status(413).render('error', {
        title: 'Upload failed',
        message: `That file is larger than your ${req.uploadMaxMb} MB upload limit for your plan.`,
        status: 413,
      });
    }

    if (usage.count >= UPLOAD.DAILY_COUNT) {
      return res.status(403).render('error', {
        title: 'Upload limit reached',
        message: `You have used all ${UPLOAD.DAILY_COUNT} uploads in your 24-hour allowance. Try again later today.`,
        status: 403,
      });
    }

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
    const [usage, account] = await Promise.all([
      loadUploadUsage(req.uploadAccount.accountId),
      getAccountById(req.uploadAccount.accountId).catch(() => null),
    ]);
    const limits = limitsFor(planFor(account));
    res.render('upload', {
      title: 'Upload Texture Pack',
      active: 'upload',
      account: account || req.uploadAccount,
      quota: quotaView(usage, limits.uploadMaxMb),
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

// Multer middleware that uses the plan limit loaded by enforceUploadAllowance.
function planUploadFields(req, res, next) {
  return createUpload(req.uploadMaxBytes).fields([
    { name: 'packFile', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 },
  ])(req, res, next);
}

// Handle file upload
router.post(
  '/',
  requireUploadAccount,
  enforceUploadAllowance,
  planUploadFields,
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
      if (packFile.size > (req.uploadMaxBytes || DEFAULT_MAX_FILE_SIZE)) {
        throw uploadError(`That pack is larger than your ${req.uploadMaxMb || 100} MB upload limit for your plan.`, 413);
      }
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
        ? `That file is too large. Your plan allows pack files up to ${req.uploadMaxMb || 100} MB.`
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
