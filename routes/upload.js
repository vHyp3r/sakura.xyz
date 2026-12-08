const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const AdmZip = require('adm-zip');
const { createPack, storePackFile } = require('../src/services/packService');
const { getAccountSession } = require('../src/services/accountAuth');
const { MCPACK } = require('../src/config/limits');

// Zip bomb protection limits for .mcpack uploads
const { MAX_ENTRIES: MAX_MCPACK_ENTRIES, MAX_UNCOMPRESSED_BYTES: MAX_MCPACK_UNCOMPRESSED, MAX_COMPRESSION_RATIO: MAX_MCPACK_COMPRESSION_RATIO } = MCPACK;

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

// Only raster images are accepted as thumbnails. SVG is deliberately excluded:
// it can carry script and the uploads directory is served from this origin.
const THUMBNAIL_TYPES = new Map([
  ['image/png', /\.png$/i],
  ['image/jpeg', /\.jpe?g$/i],
  ['image/webp', /\.webp$/i],
  ['image/gif', /\.gif$/i],
]);

function uploadError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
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

function removeFiles(files) {
  Object.values(files || {})
    .flat()
    .forEach((file) => {
      if (file && file.path) fs.promises.unlink(file.path).catch(() => {});
    });
}

// Upload form page
router.get('/', (req, res) => {
  res.render('upload', { title: 'Upload Texture Pack', active: 'upload' });
});

// Handle file upload
router.post(
  '/',
  upload.fields([
    { name: 'packFile', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 },
  ]),
  async (req, res, next) => {
    const files = req.files || {};
    try {
      if (!files.packFile || !files.packFile.length) {
        removeFiles(files);
        throw uploadError('Choose a .mcpack file to upload.');
      }

      const packFile = files.packFile[0];
      const thumbnailFile = files.thumbnail ? files.thumbnail[0] : null;

      const validation = validateMcpack(packFile.path);
      if (!validation.valid) {
        removeFiles(files);
        throw uploadError(`Invalid pack file: ${validation.error}`);
      }

      if (thumbnailFile && thumbnailFile.size > MAX_THUMBNAIL_BYTES) {
        removeFiles(files);
        throw uploadError('That thumbnail is too large. The maximum size is 2 MB.');
      }

      const accountSession = getAccountSession(req);
      const thumbnailData = thumbnailFile
        ? `data:${thumbnailFile.mimetype};base64,${fs.readFileSync(thumbnailFile.path).toString('base64')}`
        : '';
      const fileStorageId = await storePackFile(packFile.path, packFile.originalname, packFile.mimetype);

      const pack = await createPack({
        name: req.body.packName,
        description: req.body.description,
        category: req.body.category,
        tags: req.body.tags,
        resolution: req.body.resolution,
        uploader: accountSession?.username || 'Anonymous',
        uploaderId: accountSession?.accountId || '',
        file: `/uploads/${packFile.filename}`,
        fileStorageId,
        originalFileName: packFile.originalname,
        thumbnail: thumbnailFile ? `/uploads/${thumbnailFile.filename}` : '/images/default-thumbnail.svg',
        thumbnailData,
      });

      res.render('upload-success', {
        title: 'Upload Successful',
        active: 'upload',
        packName: pack.name,
        fileName: packFile.filename,
        originalName: packFile.originalname,
        thumbnail: thumbnailFile ? thumbnailFile.filename : null,
        packId: pack._id,
      });
    } catch (error) {
      if (error.status) {
        removeFiles(files);
      }
      next(error);
    }
  }
);

// Multer and validation failures get a readable page instead of a 500.
router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    removeFiles(req.files);

    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message =
      error.code === 'LIMIT_FILE_SIZE'
        ? 'That file is too large. The maximum size is 50 MB.'
        : 'That upload could not be processed. Check the file fields and try again.';

    return res.status(status).render('error', {
      title: 'Upload failed',
      message,
      status,
    });
  }

  if (error.status && error.status < 500) {
    return res.status(error.status).render('error', {
      title: 'Upload failed',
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
