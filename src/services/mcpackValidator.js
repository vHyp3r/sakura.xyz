const AdmZip = require('adm-zip');
const { MCPACK } = require('../config/limits');

const { MAX_ENTRIES: MAX_MCPACK_ENTRIES, MAX_UNCOMPRESSED_BYTES: MAX_MCPACK_UNCOMPRESSED, MAX_COMPRESSION_RATIO: MAX_MCPACK_COMPRESSION_RATIO } = MCPACK;

// Validate a .mcpack file: it must be a zip with a valid Bedrock manifest.json
// and must not be a zip bomb. `input` may be a file path or a Buffer.
function validateMcpack(input) {
  try {
    const zip = Buffer.isBuffer(input) ? new AdmZip(input) : new AdmZip(input);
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

module.exports = { validateMcpack };