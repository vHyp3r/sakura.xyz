// Pack tools: read and rewrite the stored pack archive for the Studio tools
// (texture viewer, recolor, shrinker, mixer and PvP tweaks). The uploader's
// original file is never changed; each tool returns a new zip buffer.

const AdmZip = require('adm-zip');
const sharp = require('sharp');
const { readPackBuffer, safeName } = require('./packArchive');

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_LISTED_TEXTURES = 800;
const TEXTURE_GROUPS = ['items', 'armor', 'blocks', 'entity', 'gui', 'particles', 'other'];

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

// Read the entries and strip the pack's root folder, so every tool works on
// the same paths whether the upload put files at the zip root or in a folder.
function readArchive(buffer) {
  const zip = new AdmZip(buffer);
  const entries = zip.getEntries().filter((entry) => !entry.isDirectory);
  const names = entries.map((entry) => entry.entryName.replace(/\\/g, '/'));
  const markers = names
    .filter((name) => /(^|\/)(manifest\.json|pack\.mcmeta)$/i.test(name))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
  let root = '';
  if (markers.length) {
    const index = markers[0].lastIndexOf('/');
    if (index !== -1) root = markers[0].slice(0, index + 1);
  }
  const seen = new Set();
  const items = [];
  entries.forEach((entry, index) => {
    const raw = names[index];
    const normalized = root && raw.startsWith(root) ? raw.slice(root.length) : raw;
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    items.push({ entry, raw, name: normalized, lower: normalized.toLowerCase() });
  });
  return { items, root };
}

function textureGroup(name) {
  const lower = String(name || '').toLowerCase().replace(/\\/g, '/');
  if (!/\.png$/i.test(lower)) return null;
  if (!/^(textures\/|assets\/minecraft\/textures\/)/.test(lower)) return null;
  const rel = lower.replace(/^assets\/minecraft\//, '');
  if (/^textures\/(items?|models\/item)\//.test(rel)) return 'items';
  if (/armor|armour|equipment/.test(rel)) return 'armor';
  if (/^textures\/blocks?\//.test(rel)) return 'blocks';
  if (/^textures\/(entity|mob)\//.test(rel)) return 'entity';
  if (/^textures\/(gui|ui)\//.test(rel)) return 'gui';
  if (/^textures\/(particles?)\//.test(rel)) return 'particles';
  return 'other';
}

function pngInfo(data) {
  if (!data || data.length < 24) return null;
  if (data.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

async function readBufferFor(pack) {
  const buffer = await readPackBuffer(pack).catch(() => null);
  if (!buffer || !buffer.length) throw httpError('The pack file is not available.', 404);
  return buffer;
}

function archiveFor(pack) {
  return readBufferFor(pack).then((buffer) => {
    try {
      return { buffer, archive: readArchive(buffer) };
    } catch (error) {
      throw httpError('The pack file is not a valid zip archive.', 422);
    }
  });
}

// ---- Viewer ----

async function listTextures(pack) {
  const { archive } = await archiveFor(pack);
  const textures = [];
  const groups = Object.fromEntries(TEXTURE_GROUPS.map((name) => [name, 0]));
  for (const item of archive.items) {
    const group = textureGroup(item.name);
    if (!group) continue;
    groups[group] += 1;
    const data = item.entry.getData();
    const info = pngInfo(data);
    if (!info) continue;
    if (textures.length >= MAX_LISTED_TEXTURES) continue;
    textures.push({
      name: item.name,
      base: item.name.split('/').pop(),
      group,
      width: info.width,
      height: info.height,
      bytes: data.length,
    });
  }
  textures.sort((a, b) => a.name.localeCompare(b.name));
  return { total: textures.length, groups, textures };
}

async function readTexture(pack, name) {
  const wanted = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!wanted || wanted.includes('..') || !/\.png$/i.test(wanted) || !textureGroup(wanted)) {
    throw httpError('Choose a texture from the pack.', 400);
  }
  const { archive } = await archiveFor(pack);
  const item = archive.items.find((row) => row.name === wanted);
  if (!item) throw httpError('That texture is not in this pack.', 404);
  return item.entry.getData();
}

// ---- Pixel helpers ----

async function editPixels(buffer, transform) {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.from(data);
  transform(out, info.width, info.height);
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

// Copy the picture into its own canvas at a new size. Pixels are sampled
// nearest-neighbour so pixel art stays sharp.
async function scaleInCanvas(buffer, scaleX, scaleY, anchorX, anchorY) {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const nw = Math.max(1, Math.round(w * scaleX));
  const nh = Math.max(1, Math.round(h * scaleY));
  const out = Buffer.alloc(w * h * 4);
  const ox = anchorX === 'start' ? 0 : Math.floor((w - nw) / 2);
  const oy = anchorY === 'start' ? 0 : Math.floor((h - nh) / 2);
  for (let y = 0; y < nh; y += 1) {
    const sy = Math.min(h - 1, Math.floor(y / scaleY));
    for (let x = 0; x < nw; x += 1) {
      const sx = Math.min(w - 1, Math.floor(x / scaleX));
      const source = (sy * w + sx) * 4;
      const target = ((oy + y) * w + (ox + x)) * 4;
      out[target] = data[source];
      out[target + 1] = data[source + 1];
      out[target + 2] = data[source + 2];
      out[target + 3] = data[source + 3];
    }
  }
  return sharp(out, { raw: { width: w, height: h, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

function parseColour(value) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value || '').trim());
  if (!match) throw httpError('Choose a colour as a six-digit hex code, such as #ec4899.');
  const hex = match[1];
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

function zipEntries(items) {
  const zip = new AdmZip();
  items.forEach((item) => zip.addFile(item.name, item.data));
  return zip.toBuffer();
}

function result(buffer, pack, suffix) {
  return { buffer, filename: `${safeName(pack.name)}-${suffix}` };
}

// ---- Recolor ----

async function recolorPack(pack, input = {}) {
  const rgb = parseColour(input.color);
  const wantedGroups = Array.isArray(input.groups) && input.groups.length
    ? input.groups.filter((group) => TEXTURE_GROUPS.includes(group))
    : TEXTURE_GROUPS.slice();
  if (!wantedGroups.length) throw httpError('Pick at least one texture group to recolor.');
  const allowed = new Set(wantedGroups);
  const { archive } = await archiveFor(pack);
  const output = [];
  let changed = 0;
  let matched = 0;
  for (const item of archive.items) {
    const group = textureGroup(item.name);
    if (!group || !allowed.has(group)) {
      output.push({ name: item.name, data: item.entry.getData() });
      continue;
    }
    matched += 1;
    const original = item.entry.getData();
    if (original.length > MAX_IMAGE_BYTES) {
      output.push({ name: item.name, data: original });
      continue;
    }
    try {
      const recolored = await editPixels(original, (data) => {
        for (let i = 0; i < data.length; i += 4) {
          if (!data[i + 3]) continue;
          const lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
          const gain = Math.min(1, Math.pow(lum, 0.8) * 1.15);
          data[i] = Math.round(rgb[0] * gain);
          data[i + 1] = Math.round(rgb[1] * gain);
          data[i + 2] = Math.round(rgb[2] * gain);
        }
      });
      output.push({ name: item.name, data: recolored });
      changed += 1;
    } catch (error) {
      output.push({ name: item.name, data: original });
    }
  }
  if (!matched) throw httpError('This pack has no textures in the groups you picked.', 422);
  return { ...result(zipEntries(output), pack, 'recolor.mcpack'), changed, matched, groups: wantedGroups };
}

// ---- Pack shrinker ----

function junkName(name) {
  const lower = name.toLowerCase();
  return /(^|\/)(\.ds_store|thumbs\.db|desktop\.ini)$/.test(lower) || lower.includes('__macosx/');
}

async function shrinkPack(pack, input = {}) {
  const width = [0, 16, 32, 64, 128].includes(Number(input.width)) ? Number(input.width) : 0;
  const compactJson = input.compactJson !== false;
  const dropJunk = input.dropJunk !== false;
  const { buffer: originalZip, archive } = await archiveFor(pack);
  const output = [];
  let beforeBytes = 0;
  let afterBytes = 0;
  let dropped = 0;
  let resized = 0;
  let recompressed = 0;
  let skipped = 0;
  for (const item of archive.items) {
    const original = item.entry.getData();
    beforeBytes += original.length;
    if (dropJunk && junkName(item.name)) {
      dropped += 1;
      continue;
    }
    let data = original;
    if (textureGroup(item.name) && original.length <= MAX_IMAGE_BYTES) {
      const info = pngInfo(original);
      try {
        if (width && info && info.width > width) {
          data = await sharp(original).resize({ width, kernel: sharp.kernel.nearest }).png({ compressionLevel: 9 }).toBuffer();
          resized += 1;
        } else if (!width) {
          const squeezed = await sharp(original).png({ compressionLevel: 9, effort: 10, adaptiveFiltering: false }).toBuffer();
          if (squeezed.length < original.length) {
            data = squeezed;
            recompressed += 1;
          }
        }
      } catch (error) {
        data = original;
        skipped += 1;
      }
    } else if (compactJson && /\.json$/i.test(item.name)) {
      try {
        const parsed = JSON.parse(original.toString('utf8'));
        const minified = Buffer.from(JSON.stringify(parsed));
        if (minified.length < original.length) data = minified;
      } catch (error) {
        data = original;
      }
    }
    afterBytes += data.length;
    output.push({ name: item.name, data });
  }
  const buffer = zipEntries(output);
  return {
    ...result(buffer, pack, 'shrunk.mcpack'),
    // Compare the unzipped file bytes, so the number shows what changed in the
    // pack itself rather than zip header noise.
    beforeBytes,
    afterBytes,
    zipBeforeBytes: originalZip.length,
    zipAfterBytes: buffer.length,
    dropped,
    resized,
    recompressed,
    skipped,
    width,
  };
}

// ---- Pack mixer ----

async function mixPacks(packs, packName) {
  if (!Array.isArray(packs) || packs.length < 2) throw httpError('Choose at least two packs to mix.');
  const mixName = String(packName || '').trim().slice(0, 40) || `${packs[0].name} Mix`;
  const seen = new Set();
  const output = [];
  const stats = [];
  let skippedPacks = 0;
  for (const pack of packs) {
    let buffer;
    try {
      buffer = await readPackBuffer(pack);
    } catch (error) {
      buffer = null;
    }
    if (!buffer || !buffer.length) {
      skippedPacks += 1;
      stats.push({ id: String(pack._id), name: pack.name, contributed: 0, overridden: 0 });
      continue;
    }
    let archive;
    try {
      archive = readArchive(buffer);
    } catch (error) {
      skippedPacks += 1;
      stats.push({ id: String(pack._id), name: pack.name, contributed: 0, overridden: 0 });
      continue;
    }
    let contributed = 0;
    let overridden = 0;
    for (const item of archive.items) {
      if (seen.has(item.name)) {
        overridden += 1;
        continue;
      }
      seen.add(item.name);
      output.push({ name: item.name, data: item.entry.getData() });
      contributed += 1;
    }
    stats.push({ id: String(pack._id), name: pack.name, contributed, overridden });
  }
  if (!output.length) throw httpError('None of those pack files could be read.', 422);
  // Make sure the merged archive keeps a manifest, taken from the top pack.
  if (!seen.has('manifest.json')) {
    output.unshift({
      name: 'manifest.json',
      data: Buffer.from(JSON.stringify({
        format_version: 2,
        header: { name: mixName, description: 'Mixed with Sakura Studio', uuid: require('crypto').randomUUID(), version: [1, 0, 0] },
        modules: [{ type: 'resources', uuid: require('crypto').randomUUID(), version: [1, 0, 0] }],
      }, null, 2)),
    });
  } else {
    // Keep the top pack's manifest but give the mixed pack its own name.
    const manifestItem = output.find((item) => item.name === 'manifest.json');
    if (manifestItem) {
      try {
        const manifest = JSON.parse(manifestItem.data.toString('utf8'));
        if (manifest && manifest.header) {
          manifest.header.name = mixName;
          manifestItem.data = Buffer.from(JSON.stringify(manifest, null, 2));
        }
      } catch (error) { /* leave the original manifest text */ }
    }
  }
  const buffer = zipEntries(output);
  return { buffer, filename: `${safeName(mixName)}.mcpack`, files: output.length, skippedPacks, stats };
}

// ---- PvP tweaks ----

const T_EXPRESSIONS = {
  fire: /(^|\/)(fire|fire_0|fire_1|fire_layer_0|fire_layer_1)\.png$/i,
  totem: /(^|\/)totem(_of_undying)?\.png$/i,
  water: /(^|\/)(water|water_[a-z0-9_]+|flowing_water)\.png$/i,
  glass: /(^|\/)glass(_pane)?\.png$/i,
};

const TWEAKS = ['lowfire', 'nofire', 'smalltotem', 'clearwater', 'clearglass'];

async function pvpTweaks(pack, input = {}) {
  const wanted = (Array.isArray(input.tweaks) ? input.tweaks : []).filter((id) => TWEAKS.includes(id));
  if (!wanted.length) throw httpError('Pick at least one tweak.');
  const selected = new Set(wanted);
  const { archive } = await archiveFor(pack);
  const output = [];
  const counts = {};
  let changed = 0;

  for (const item of archive.items) {
    const original = item.entry.getData();
    let data = original;
    if (original.length <= MAX_IMAGE_BYTES) {
      try {
        if ((selected.has('lowfire') || selected.has('nofire')) && T_EXPRESSIONS.fire.test(item.name)) {
          if (selected.has('nofire')) {
            data = await sharp({ create: { width: 1, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
            counts.nofire = (counts.nofire || 0) + 1;
            changed += 1;
          } else if (selected.has('lowfire')) {
            data = await scaleInCanvas(original, 1, 0.6, 'center', 'end');
            counts.lowfire = (counts.lowfire || 0) + 1;
            changed += 1;
          }
        } else if (selected.has('smalltotem') && T_EXPRESSIONS.totem.test(item.name)) {
          data = await scaleInCanvas(original, 0.6, 0.6, 'center', 'center');
          counts.smalltotem = (counts.smalltotem || 0) + 1;
          changed += 1;
        } else if (selected.has('clearwater') && T_EXPRESSIONS.water.test(item.name)) {
          data = await editPixels(original, (pixels) => {
            for (let i = 3; i < pixels.length; i += 4) pixels[i] = Math.round(pixels[i] * 0.45);
          });
          counts.clearwater = (counts.clearwater || 0) + 1;
          changed += 1;
        } else if (selected.has('clearglass') && T_EXPRESSIONS.glass.test(item.name)) {
          data = await editPixels(original, (pixels, width, height) => {
            const border = Math.max(1, Math.floor(Math.min(width, height) / 16));
            for (let y = 0; y < height; y += 1) {
              for (let x = 0; x < width; x += 1) {
                if (x >= border && y >= border && x < width - border && y < height - border) {
                  const index = (y * width + x) * 4;
                  pixels[index + 3] = 0;
                }
              }
            }
          });
          counts.clearglass = (counts.clearglass || 0) + 1;
          changed += 1;
        }
      } catch (error) {
        data = original;
      }
    }
    output.push({ name: item.name, data });
  }

  if (!changed) throw httpError('This pack has no textures for the tweaks you picked.', 422);
  return { ...result(zipEntries(output), pack, 'pvp.mcpack'), changed, counts, tweaks: wanted };
}

module.exports = {
  TEXTURE_GROUPS,
  TWEAKS,
  textureGroup,
  listTextures,
  readTexture,
  recolorPack,
  shrinkPack,
  mixPacks,
  pvpTweaks,
  readArchive,
};
