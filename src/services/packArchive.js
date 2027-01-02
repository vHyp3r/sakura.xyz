// Reads the real .mcpack archive of a pack. The preview, pack check and bundle
// all use this file, so they read the same stored bytes that a download serves.

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const mongoose = require('mongoose');
const { getPackFileStream } = require('./packService');

const CURRENT_BEDROCK = '1.21.11';
const MAX_PREVIEW_TEXTURE_BYTES = 700 * 1024;
const MAX_TEXTURES = 96;

// Column and row of the item texture on a Minecraft item sheet. A pack often
// stores one sheet instead of one file per item, so the preview cuts the item
// out of the sheet when the single file is not there.
const ITEM_SPRITES = {
  diamond_sword: [32, 20], diamond_pickaxe: [28, 20], diamond_axe: [16, 20],
  diamond_shovel: [28, 12], diamond_hoe: [16, 12], diamond_helmet: [16, 28],
  golden_apple: [28, 0], apple: [40, 0], ender_pearl: [32, 12],
  bow: [0, 0], arrow: [20, 0], golden_carrot: [44, 12],
};

// Bedrock uses different item file names from Java for the same item. Map
// them to one preview role so packs in either format show real textures.
const ITEM_ALIASES = {
  apple_golden: 'golden_apple',
  carrot_golden: 'golden_carrot',
  bow_standby: 'bow',
  bucket_empty: 'bucket',
  bucket_water: 'water_bucket',
  bucket_lava: 'lava_bucket',
  bucket_milk: 'milk_bucket',
  fishing_rod_uncast: 'fishing_rod',
  beef_cooked: 'cooked_beef',
  // Old Java names and Bedrock names for the same tool or item.
  sword_wood: 'wood_sword', sword_stone: 'stone_sword', sword_iron: 'iron_sword',
  sword_gold: 'gold_sword', sword_diamond: 'diamond_sword', sword_netherite: 'netherite_sword',
  pickaxe_wood: 'wood_pickaxe', pickaxe_stone: 'stone_pickaxe', pickaxe_iron: 'iron_pickaxe',
  pickaxe_gold: 'gold_pickaxe', pickaxe_diamond: 'diamond_pickaxe', pickaxe_netherite: 'netherite_pickaxe',
  axe_wood: 'wood_axe', axe_stone: 'stone_axe', axe_iron: 'iron_axe',
  axe_gold: 'gold_axe', axe_diamond: 'diamond_axe', axe_netherite: 'netherite_axe',
  shovel_wood: 'wood_shovel', shovel_stone: 'stone_shovel', shovel_iron: 'iron_shovel',
  shovel_gold: 'gold_shovel', shovel_diamond: 'diamond_shovel', shovel_netherite: 'netherite_shovel',
  hoe_wood: 'wood_hoe', hoe_stone: 'stone_hoe', hoe_iron: 'iron_hoe',
  hoe_gold: 'gold_hoe', hoe_diamond: 'diamond_hoe', hoe_netherite: 'netherite_hoe',
  helmet_diamond: 'diamond_helmet', helmet_iron: 'iron_helmet', helmet_gold: 'gold_helmet',
  apple: 'apple',
};

// Block names differ between pack versions. Map the common ones to the block
// role names the 3D viewer knows, so the blocks scene uses real textures.
const BLOCK_ALIASES = {
  grass_block_top: 'grass_top',
  grass_block_side: 'grass_side',
  grass_side_carried: 'grass_side',
  grass_top_carried: 'grass_top',
  planks_oak: 'oak_planks',
  log_oak: 'oak_log',
  log_oak_top: 'oak_log',
  cobblestone: 'cobblestone',
  cobble: 'cobblestone',
  stone: 'stone',
};

function itemRoleName(base) {
  let name = ITEM_ALIASES[base] || base;
  // Java item files use wooden_* and golden_* tool names.
  name = name.replace(/^wooden_/, 'wood_');
  name = name.replace(/^golden_(sword|pickaxe|axe|shovel|hoe)$/, 'gold_$1');
  return `item_${name}`;
}

function compareVersions(a, b) {
  const left = String(a || '').split('.').map((value) => Number.parseInt(value, 10) || 0);
  const right = String(b || '').split('.').map((value) => Number.parseInt(value, 10) || 0);
  for (let i = 0; i < Math.max(left.length, right.length, 3); i += 1) {
    if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) - (right[i] || 0);
  }
  return 0;
}

async function readStoredBuffer(storageId) {
  if (!storageId || mongoose.connection.readyState !== 1) return null;
  const stored = await getPackFileStream(storageId);
  if (!stored) return null;
  const { bucket, file } = stored;
  return new Promise((resolve, reject) => {
    const chunks = [];
    bucket.openDownloadStream(file._id)
      .on('data', (chunk) => chunks.push(chunk))
      .on('error', reject)
      .on('end', () => resolve(Buffer.concat(chunks)));
  });
}

// The archive of a pack as bytes. GridFS is the normal home; local files are
// still read for packs uploaded before GridFS.
async function readPackBuffer(pack) {
  if (!pack) return null;
  const stored = await readStoredBuffer(pack.fileStorageId).catch(() => null);
  if (stored) return stored;
  const storedPath = String(pack.file || '');
  if (!storedPath || storedPath.startsWith('gridfs:')) return null;
  const filePath = path.join(__dirname, '..', '..', 'public', storedPath.replace(/^\/+/, ''));
  if (!fs.existsSync(filePath)) return null;
  return fs.promises.readFile(filePath);
}

function normalizedEntries(zip) {
  const entries = zip.getEntries().filter((entry) => !entry.isDirectory);
  const manifests = entries
    .map((entry) => entry.entryName.replace(/\\/g, '/'))
    .filter((name) => /(^|\/)manifest\.json$/i.test(name))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
  const folder = manifests.length && manifests[0].includes('/')
    ? `${manifests[0].slice(0, manifests[0].lastIndexOf('/'))}/`
    : '';
  const map = new Map();
  entries.forEach((entry) => {
    const name = entry.entryName.replace(/\\/g, '/');
    const normalized = folder && name.startsWith(folder) ? name.slice(folder.length) : name;
    if (!map.has(normalized)) map.set(normalized, entry);
  });
  return { map, entries, rootFolder: folder.replace(/\/$/, '') };
}

function parseManifest(map) {
  const entry = map.get('manifest.json');
  if (!entry) return { manifest: null, error: 'manifest.json is missing.' };
  try {
    const manifest = JSON.parse(entry.getData().toString('utf8'));
    if (!manifest || typeof manifest !== 'object' || !manifest.header) {
      return { manifest: null, error: 'manifest.json has no header.' };
    }
    return { manifest, error: null };
  } catch (error) {
    return { manifest: null, error: 'manifest.json is not valid JSON.' };
  }
}

function pngSize(entry) {
  try {
    const data = entry.getData();
    if (!data || data.length < 24) return null;
    if (data.readUInt32BE(0) !== 0x89504e47) return null;
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), bytes: data.length };
  } catch (error) {
    return null;
  }
}

function resolutionLabel(width) {
  if (!width) return '';
  if (width >= 256) return '256x';
  if (width >= 128) return '128x';
  if (width >= 64) return '64x';
  if (width >= 32) return '32x';
  if (width >= 16) return '16x';
  return `${width}px`;
}

function dataUrlFor(entry, mime = 'image/png') {
  try {
    const data = entry.getData();
    if (!data || data.length > MAX_PREVIEW_TEXTURE_BYTES) return null;
    return `data:${mime};base64,${data.toString('base64')}`;
  } catch (error) {
    return null;
  }
}

function roleForTexture(name) {
  const lower = name.toLowerCase()
    .replace(/^\/+/, '')
    .replace(/^assets\/minecraft\/textures\//, 'textures/')
    .replace(/^assets\/minecraft\//, '')
    .replace(/^minecraft\/textures\//, 'textures/');
  const base = lower.split('/').pop().replace(/\.(png|tga|jpg|jpeg)$/i, '');
  if (lower.startsWith('textures/items/')
    || lower.startsWith('textures/items_new/')
    || lower.startsWith('textures/item/')
    || lower.startsWith('textures/models/item/')) {
    // A legacy item sheet holds many sprites. The client cuts a sprite when
    // there is no single-file texture.
    if (base === 'items' || base === 'items.png') return 'items_sheet';
    return itemRoleName(base);
  }
  const armorMaterial = (value) => {
    const found = (value.match(/(netherite|diamond|iron|golden|gold|chainmail|chain|leather|cloth|turtle)/) || [])[1];
    if (!found) return '';
    // Bedrock calls leather "cloth"; Java uses "chainmail" and "golden".
    return found.replace('golden', 'gold').replace('chainmail', 'chain').replace('cloth', 'leather');
  };
  // Java 1.21.2+ equipment format: humanoid is layer 1, humanoid_leggings is layer 2.
  if (/\/equipment\/humanoid(_leggings)?\//.test(lower) && !/_overlay$/i.test(base)) {
    const material = armorMaterial(base);
    if (material) return `armor_${material}_${/\/equipment\/humanoid_leggings\//.test(lower) ? 2 : 1}`;
  }
  if (lower.includes('armor') || lower.includes('armour')) {
    const material = armorMaterial(base);
    // Accept diamond_layer_1, diamond_layer1, diamond_1 and chain_1 (Bedrock 32x packs).
    const layer = (base.match(/(?:layer[_\s]?|_)([12])$/) || [])[1];
    if (material && layer) return `armor_${material}_${layer}`;
    return 'armor_other';
  }
  if (lower.startsWith('textures/blocks/') || lower.startsWith('textures/block/')) {
    // Java 1.20+ uses grass_block_top / grass_block_side where Bedrock uses
    // grass_top / grass_side. Map both to the same block role.
    const blockBase = BLOCK_ALIASES[base] || base;
    return `block_${blockBase}`;
  }
  if (lower.startsWith('textures/entity/')) return `entity_${base}`;
  if (lower.startsWith('textures/ui/')) return `ui_${base}`;
  return null;
}

function manifestSummary(manifest) {
  const header = (manifest && manifest.header) || {};
  const modules = Array.isArray(manifest && manifest.modules) ? manifest.modules : [];
  const resource = modules.find((item) => item && item.type === 'resources') || null;
  const minEngine = Array.isArray(header.min_engine_version) ? header.min_engine_version.join('.') : '';
  return {
    name: header.name || '',
    description: header.description || '',
    uuid: header.uuid || '',
    version: Array.isArray(header.version) ? header.version.join('.') : String(header.version || ''),
    minEngine,
    formatVersion: manifest && manifest.format_version !== undefined ? String(manifest.format_version) : '',
    packType: resource ? 'Resource pack' : 'Unknown',
    hasResources: Boolean(resource),
    modules: modules.map((item) => ({ type: item.type || '', version: Array.isArray(item.version) ? item.version.join('.') : String(item.version || '') })),
  };
}

// Read everything the preview and the check need in one pass over the zip.
async function inspectPack(pack) {
  const result = {
    ok: false,
    error: '',
    archive: { bytes: 0, entries: 0, pngCount: 0, jsonCount: 0, rootFolder: '' },
    manifest: manifestSummary(null),
    resolutions: [],
    textures: [],
    textureCount: 0,
    checks: [],
    suggestions: [],
  };

  let buffer;
  try {
    buffer = await readPackBuffer(pack);
  } catch (error) {
    result.error = 'The pack file could not be read.';
    result.checks = [{ label: 'Pack file', ok: false, detail: result.error }];
    return result;
  }
  if (!buffer || !buffer.length) {
    result.error = 'The pack file is not available.';
    result.checks = [{ label: 'Pack file', ok: false, detail: result.error }];
    return result;
  }

  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch (error) {
    result.error = 'The pack file is not a valid zip archive.';
    result.checks = [{ label: 'Zip archive', ok: false, detail: result.error }];
    return result;
  }

  const { map, entries, rootFolder } = normalizedEntries(zip);
  const { manifest, error: manifestError } = parseManifest(map);
  const summary = manifestSummary(manifest);
  const files = [...map.keys()];
  const textures = files.filter((name) => /\.(png|tga)$/i.test(name)
    && (/^textures\//i.test(name) || /^assets\/minecraft\/textures\//i.test(name)));
  const pngs = textures.filter((name) => /\.png$/i.test(name));
  const widthCounts = new Map();

  pngs.slice(0, 300).forEach((name) => {
    const size = pngSize(map.get(name));
    if (size && size.width) widthCounts.set(size.width, (widthCounts.get(size.width) || 0) + 1);
  });
  const resolutions = [...widthCounts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0] - a[0])
    .slice(0, 4)
    .map(([width]) => resolutionLabel(width))
    .filter(Boolean);

  result.ok = !manifestError;
  result.error = manifestError || '';
  result.archive = {
    bytes: buffer.length,
    entries: entries.length,
    pngCount: pngs.length,
    jsonCount: files.filter((name) => /\.json$/i.test(name)).length,
    rootFolder,
  };
  result.manifest = summary;
  result.resolutions = resolutions;
  result.textureCount = textures.length;

  const engineOk = !summary.minEngine || compareVersions(summary.minEngine, CURRENT_BEDROCK) <= 0;
  result.checks = [
    { key: 'archive', label: 'Zip archive', ok: true, detail: `${entries.length} files` },
    { key: 'manifest', label: 'manifest.json', ok: !manifestError, detail: manifestError || `format ${summary.formatVersion || '?'}` },
    { key: 'resources', label: 'Resources module', ok: summary.hasResources, detail: summary.hasResources ? 'Found' : 'Missing a resources module' },
    { key: 'engine', label: 'Game version', ok: engineOk, detail: !summary.minEngine ? 'No minimum version set' : (engineOk ? `Works on ${summary.minEngine}+` : `Needs ${summary.minEngine}; this site targets ${CURRENT_BEDROCK}`) },
    { key: 'textures', label: 'Textures', ok: textures.length > 0, detail: textures.length ? `${textures.length} textures found` : 'No textures folder found' },
  ];

  const suggestions = [];
  if (summary.minEngine) suggestions.push(summary.minEngine);
  resolutions.slice(0, 2).forEach((item) => suggestions.push(item));
  if (summary.packType && summary.packType !== 'Unknown') suggestions.push(summary.packType.toLowerCase().replace(/\s+/g, '-'));
  result.suggestions = [...new Set(suggestions)];

  // Texture roles the 3D viewer maps onto models. The first match per role
  // wins, and the total stays capped so the page payload stays small.
  const roleList = [
    'armor_netherite_1', 'armor_netherite_2', 'armor_diamond_1', 'armor_diamond_2',
    'armor_iron_1', 'armor_iron_2', 'armor_gold_1', 'armor_gold_2',
    'armor_chain_1', 'armor_chain_2', 'armor_leather_1', 'armor_leather_2',
    'armor_turtle_1',
    'items_sheet', 'item_diamond_sword', 'item_diamond_pickaxe', 'item_diamond_axe',
    'item_diamond_shovel', 'item_diamond_helmet', 'item_golden_apple', 'item_apple',
    'item_ender_pearl', 'item_bow', 'item_arrow', 'item_golden_carrot',
    'item_bread', 'item_cooked_beef', 'item_bucket', 'item_water_bucket',
    'item_lava_bucket', 'item_fishing_rod', 'item_shears', 'item_flint_and_steel',
    'block_grass_top', 'block_grass_side', 'block_stone', 'block_dirt', 'block_oak_planks', 'block_planks',
    'block_cobblestone', 'block_sand', 'block_glass', 'block_oak_log', 'block_gravel', 'block_bedrock',
    'entity_zombie', 'entity_creeper', 'entity_skeleton', 'entity_steve', 'entity_alex', 'entity_enderman',
  ];
  // Every sword and tool tier is useful on the model scene. Large packs have
  // hundreds of short item paths, so the search must not stop before it has
  // reached the longer armour paths.
  const weaponTiers = ['wood', 'stone', 'iron', 'gold', 'diamond', 'netherite'];
  const weaponKinds = ['sword', 'pickaxe', 'axe', 'shovel', 'hoe'];
  weaponTiers.forEach((tier) => weaponKinds.forEach((kind) => roleList.push(`item_${tier}_${kind}`)));
  const wanted = new Set(roleList);
  const found = new Map();
  const candidates = textures
    .filter((name) => /\.png$/i.test(name))
    .filter((name) => /(^|\/)((textures\/(items|blocks|models|entity|item|block))|.*(armor|armour|equipment).*)/i.test(name))
    .sort((a, b) => a.length - b.length);
  for (const name of candidates) {
    if (found.size >= MAX_TEXTURES) break;
    const role = roleForTexture(name);
    if (!role || !wanted.has(role) || found.has(role)) continue;
    const url = dataUrlFor(map.get(name));
    if (url) found.set(role, { role, name, url });
  }
  // If the role list found nothing, still return a few real textures so the
  // viewer can show the pack's art on a block.
  if (!found.size) {
    for (const name of candidates.slice(0, 8)) {
      const url = dataUrlFor(map.get(name));
      if (url) found.set(`extra_${found.size}`, { role: `extra_${found.size}`, name, url });
    }
  }
  result.textures = [...found.values()];
  return result;
}

function expiryFromNow(entries) {
  const now = Date.now();
  return new Map([...entries.entries()].map(([key, value]) => [key, { at: now + 60 * 1000, value }]));
}

const cache = new Map();

// Parsing a large archive takes work, so a pack's result is held for a minute.
async function inspectPackCached(pack) {
  if (!pack) return inspectPack(null);
  const key = String(pack._id || '');
  const stamp = new Date(pack.updatedAt || pack.createdAt || 0).getTime();
  const hit = cache.get(key);
  if (hit && hit.stamp === stamp && hit.expires > Date.now()) return hit.value;
  const value = await inspectPack(pack);
  cache.set(key, { stamp, expires: Date.now() + 60 * 1000, value });
  if (cache.size > 200) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
  return value;
}

// Checks only. Used by the pack page card so it does not carry texture bytes.
function checkOnly(inspection) {
  return {
    ok: Boolean(inspection.ok),
    error: inspection.error || '',
    archive: inspection.archive,
    manifest: inspection.manifest,
    resolutions: inspection.resolutions,
    textureCount: inspection.textureCount,
    checks: inspection.checks,
    suggestions: inspection.suggestions,
    currentBedrock: CURRENT_BEDROCK,
  };
}

// Preview data: the check plus the handful of texture data URLs the viewer
// needs. The client builds the 3D scene from these bytes.
function previewOnly(inspection) {
  return {
    ...checkOnly(inspection),
    textures: inspection.textures,
  };
}

function safeName(value) {
  return String(value || 'pack').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'pack';
}

// One zip with several .mcpack files inside. Entry names are made unique, so
// two packs with the same file name do not overwrite each other.
async function buildPackBundle(packs) {
  const zip = new AdmZip();
  const used = new Set();
  const added = [];
  for (const pack of packs) {
    const buffer = await readPackBuffer(pack).catch(() => null);
    if (!buffer || !buffer.length) continue;
    const ext = path.extname(pack.originalFileName || '') || '.mcpack';
    const base = safeName(pack.name);
    let name = `${base}${ext}`;
    let counter = 2;
    while (used.has(name.toLowerCase())) {
      name = `${base}-${counter}${ext}`;
      counter += 1;
    }
    used.add(name.toLowerCase());
    zip.addFile(name, buffer);
    added.push({ id: String(pack._id), name, entry: name });
  }
  if (!added.length) return null;
  return { buffer: zip.toBuffer(), files: added };
}

module.exports = {
  CURRENT_BEDROCK,
  ITEM_SPRITES,
  roleForTexture,
  compareVersions,
  readPackBuffer,
  inspectPack,
  inspectPackCached,
  checkOnly,
  previewOnly,
  buildPackBundle,
  safeName,
  resolutionLabel,
};
