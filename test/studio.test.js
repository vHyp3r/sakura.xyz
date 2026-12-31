// Studio tests against a real MongoDB.
//
// The preview and pack check read a real zip made here, stored in GridFS the
// same way an uploaded pack is. The collections, follows, saved searches,
// updates, reports, request board and analytics run on real collections.
//
// The database name must contain "test": the suite drops it before and after.

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const AdmZip = require('adm-zip');
const sharp = require('sharp');

function resolveTestUri() {
  const parsed = new URL(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/sakura_studio_test');
  let database = decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'sakura_studio_test';
  if (!/test/i.test(database)) throw new Error(`The test database name must contain "test", got "${database}".`);
  database = `${database}_studio`;
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

const TEST_URI = resolveTestUri();
process.env.MONGODB_URI = TEST_URI;
process.env.ACCOUNTINFO_DB_NAME = 'sakura_studio_test_accounts';

const { getDataStoreStatus } = require('../src/services/dataStore');
const { getAccountCollection, getAccountConnection } = require('../src/services/accountStore');
const { createPack, storePackBuffer, storeThumbnailBuffer } = require('../src/services/packService');
const { inspectPack, previewOnly, checkOnly, buildPackBundle } = require('../src/services/packArchive');
const studio = require('../src/services/studioService');
const Pack = require('../models/Pack');
const { Collection, SavedSearch } = require('../models/Studio');

let owner;
let other;
let pack;
let packTwo;

async function solidPng(width, height, color) {
  return sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();
}

async function samplePackZip() {
  const zip = new AdmZip();
  const folder = 'Ashen/';
  zip.addFile(`${folder}manifest.json`, Buffer.from(JSON.stringify({
    format_version: 2,
    header: { name: 'Ashen', description: 'Dark red pack', uuid: '11111111-2222-3333-4444-555555555555', version: [1, 2, 0], min_engine_version: [1, 20, 0] },
    modules: [{ type: 'resources', uuid: '66666666-7777-8888-9999-000000000000', version: [1, 0, 0] }],
  })));
  zip.addFile(`${folder}textures/blocks/stone.png`, await solidPng(16, 16, '#555555ff'));
  zip.addFile(`${folder}textures/blocks/grass_top.png`, await solidPng(16, 16, '#33aa33ff'));
  zip.addFile(`${folder}textures/items/diamond_sword.png`, await solidPng(16, 16, '#55ddddff'));
  zip.addFile(`${folder}textures/models/armor/diamond_layer_1.png`, await solidPng(64, 32, '#66ccddaa'));
  zip.addFile(`${folder}textures/models/armor/diamond_layer_2.png`, await solidPng(64, 32, '#338899aa'));
  zip.addFile(`${folder}textures/ui/icon.png`, await solidPng(32, 32, '#ff66aaff'));
  return zip.toBuffer();
}

test.before(async () => {
  const status = await getDataStoreStatus();
  assert.equal(status.connected, true, `MongoDB is required for these tests: ${status.message}`);
  await mongoose.connection.db.dropDatabase();
  const accounts = await getAccountCollection();
  await accounts.deleteMany({});
  await Pack.init();

  owner = (await accounts.insertOne({ username: 'creatorone', displayName: 'Creator One', email: 'creatorone@example.com', createdAt: new Date(), savedPacks: [], likedPacks: [] })).insertedId;
  other = (await accounts.insertOne({ username: 'playerone', displayName: 'Player One', email: 'playerone@example.com', createdAt: new Date(), savedPacks: [], likedPacks: [] })).insertedId;

  const zip = await samplePackZip();
  const fileStorageId = await storePackBuffer(zip, 'ashen.mcpack', 'application/octet-stream');
  const thumbnailStorageId = await storeThumbnailBuffer(await solidPng(64, 36, '#221111ff'), 'ashen.png', 'image/png');
  pack = await createPack({
    name: 'Ashen', description: 'Dark red pack', category: 'PvP', tags: ['low-fire', '1.21'], resolution: '16x',
    uploader: 'creatorone', uploaderId: String(owner), status: 'approved', file: `gridfs:${fileStorageId}`,
    fileStorageId, fileSize: zip.length, originalFileName: 'ashen.mcpack', thumbnailStorageId,
    bedrockVersion: '1.20.0', downloads: 10, views: 40,
  });
  packTwo = await createPack({
    name: 'Sakura UI', description: 'Clean interface', category: 'GUI', tags: ['low-fire', 'clean'], resolution: '32x',
    uploader: 'creatorone', uploaderId: String(owner), status: 'approved', file: 'gridfs:missing',
    fileSize: 2048, originalFileName: 'sakura-ui.mcpack', downloads: 4, views: 8,
  });
});

test.after(async () => {
  if (mongoose.connection.readyState === 1) await mongoose.connection.db.dropDatabase();
  try {
    const accounts = await getAccountCollection();
    await accounts.deleteMany({});
    const connection = await getAccountConnection();
    await connection.db.dropDatabase();
    await connection.close();
  } catch (error) { /* ignore cleanup errors */ }
  await mongoose.disconnect();
});

test('the pack check reads the nested manifest and texture files from the real zip', async () => {
  const result = await inspectPack(pack);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.archive.rootFolder, 'Ashen');
  assert.equal(result.manifest.version, '1.2.0');
  assert.equal(result.manifest.minEngine, '1.20.0');
  assert.equal(result.manifest.hasResources, true);
  assert.equal(result.textureCount, 6);
  assert.ok(result.resolutions.includes('16x'), `resolutions: ${result.resolutions.join(',')}`);
  assert.equal(result.checks.every((check) => check.ok), true, JSON.stringify(result.checks));
  assert.ok(result.suggestions.includes('1.20.0'));
});

test('the preview data carries real pack textures by role, and the check has no texture bytes', async () => {
  const result = await inspectPack(pack);
  const preview = previewOnly(result);
  const check = checkOnly(result);
  const roles = Object.fromEntries(preview.textures.map((item) => [item.role, item]));
  assert.match(roles.armor_diamond_1.url, /^data:image\/png;base64,/);
  assert.match(roles.armor_diamond_2.url, /^data:image\/png;base64,/);
  assert.ok(roles.item_diamond_sword, 'the sword item is mapped');
  assert.ok(roles.block_stone, 'the stone block is mapped');
  assert.ok(roles.block_grass_top, 'the grass block is mapped');
  assert.equal(check.textures, undefined, 'the check response must stay small');
});

test('a pack with a missing file fails the check without throwing', async () => {
  const result = await inspectPack(packTwo);
  assert.equal(result.ok, false);
  assert.match(result.error, /not available/i);
  assert.equal(result.checks[0].ok, false);
});

test('collections stay private, accept packs, and open by slug when public', async () => {
  const created = await studio.createCollection(String(owner), 'creatorone', { name: 'PvP Essentials', description: 'Low fire set' });
  assert.match(created.slug, /^pvp-essentials-[a-f0-9]{6}$/);
  await studio.addPackToCollection(String(owner), String(created._id), String(pack._id));
  await studio.addPackToCollection(String(owner), String(created._id), String(pack._id));
  const mine = await studio.listCollections(String(owner));
  assert.equal(mine.length, 1);
  assert.equal(mine[0].packIds.length, 1, 'adding the same pack twice keeps one copy');
  assert.equal(await studio.getCollectionBySlug(created.slug, String(other)), null, 'a private collection is hidden from other accounts');
  assert.ok(await studio.getCollectionBySlug(created.slug, String(owner)), 'the owner can open a private collection');
  await studio.updateCollection(String(owner), String(created._id), { isPublic: true });
  const open = await studio.getCollectionBySlug(created.slug, String(other));
  assert.equal(open.name, 'PvP Essentials');
  await assert.rejects(() => studio.removePackFromCollection(String(other), String(created._id), String(pack._id)), /not found/i);
  await studio.removePackFromCollection(String(owner), String(created._id), String(pack._id));
  await studio.deleteCollection(String(owner), String(created._id));
  assert.equal(await Collection.countDocuments({ ownerId: String(owner) }), 0);
});

test('following a creator puts their new approved packs in the feed', async () => {
  const followed = await studio.setFollow(String(other), 'creatorone', true);
  assert.equal(followed.following, true);
  assert.equal(followed.creator, 'creatorone');
  assert.equal(followed.followers, 1);
  const stats = await studio.creatorStats('creatorone', String(other));
  assert.equal(stats.following, true);
  assert.equal(stats.packCount, 2);
  const feed = await studio.followingFeed(String(other));
  assert.deepEqual(feed.packs.map((item) => item.name).sort(), ['Ashen', 'Sakura UI']);
  const following = await studio.listFollowing(String(other));
  assert.equal(following[0].creator, 'creatorone');
  await assert.rejects(() => studio.setFollow('creatorone', 'creatorone', true), /cannot follow yourself/i);
  await studio.setFollow(String(other), 'creatorone', false);
  assert.equal((await studio.followingFeed(String(other))).packs.length, 0);
});

test('a saved search reports packs that went live after the last visit', async () => {
  const saved = await studio.saveSearch(String(other), 'low-fire');
  assert.equal(saved.created, true);
  let alerts = await studio.listSavedSearchAlerts(String(other));
  assert.equal(alerts[0].total, 2);
  assert.equal(alerts[0].newCount, 0, 'packs that already existed are not alerts');

  // Move the last visit into the past, then publish a new matching pack.
  const past = new Date(Date.now() - 60 * 1000);
  await SavedSearch.updateOne({ _id: saved.search._id }, { $set: { lastSeenAt: past } });
  // A pack from before the test is older than the cutoff; make a new matching
  // pack with a later createdAt and a tag the search finds.
  const fresh = await Pack.create({
    name: 'Fresh Low Fire', description: 'New low fire release', tags: ['low-fire'], status: 'approved',
    file: 'gridfs:test', uploader: 'creatorone', uploaderId: String(owner), createdAt: new Date(),
  });
  alerts = await studio.listSavedSearchAlerts(String(other));
  assert.ok(alerts[0].newCount >= 1, 'the new tag match is an alert');
  assert.ok(alerts[0].newPacks.some((item) => String(item._id) === String(fresh._id)));
  await studio.markSavedSearchSeen(String(other), String(saved.search._id));
  alerts = await studio.listSavedSearchAlerts(String(other));
  assert.equal(alerts[0].newCount, 0, 'marking seen clears the alert');
  await studio.deleteSavedSearch(String(other), String(saved.search._id));
  await fresh.deleteOne();
});

test('pack updates and issue reports follow ownership and resolve rules', async () => {
  const first = await studio.addPackUpdate(pack, '2.0', 'Full rewrite with new sword textures.', 'creatorone');
  const second = await studio.addPackUpdate(pack, '2.1', 'Fixed armor glow.', 'creatorone');
  const updates = await studio.listPackUpdates(pack._id);
  assert.equal(updates.length, 2);
  assert.equal(String(updates[0]._id), String(second._id), 'the newest update comes first');
  assert.equal(String(updates[1]._id), String(first._id));
  await assert.rejects(() => studio.addPackUpdate(pack, '', 'notes', 'creatorone'), /version/i);

  const report = await studio.reportPack(pack, { accountId: String(other), username: 'playerone' }, { category: 'broken-texture', body: 'Sword texture is blank.' });
  assert.equal(report.categoryLabel, 'Broken texture');
  const open = await studio.listPackReports(pack._id);
  assert.equal(open.length, 1);
  await assert.rejects(() => studio.resolveReport(String(report._id), pack, { id: String(other), username: 'playerone', isAdmin: false }), /owner or a moderator/i);
  const resolved = await studio.resolveReport(String(report._id), pack, { id: String(owner), username: 'creatorone', isAdmin: false });
  assert.equal(resolved.status, 'resolved');
  assert.equal((await studio.listPackReports(pack._id)).length, 0);
});

test('request board votes, claims and fulfils with a linked pack', async () => {
  const request = await studio.createRequest({ accountId: String(other), username: 'playerone' }, {
    title: 'Low-fire modern sword pack', description: 'Red dark swords', resolution: '32x', tags: 'pvp, swords',
  });
  let vote = await studio.toggleRequestVote(String(owner), String(request._id));
  assert.equal(vote.votes, 1);
  assert.equal(vote.voted, true);
  vote = await studio.toggleRequestVote(String(owner), String(request._id));
  assert.equal(vote.votes, 0);
  vote = await studio.toggleRequestVote(String(owner), String(request._id));
  const claimed = await studio.claimRequest({ accountId: String(owner), username: 'creatorone' }, String(request._id));
  assert.equal(claimed.status, 'claimed');
  await assert.rejects(() => studio.claimRequest({ accountId: String(other), username: 'playerone' }, String(request._id)), /already claimed/i);
  await assert.rejects(() => studio.fulfillRequest({ accountId: String(other), username: 'playerone' }, String(request._id), String(pack._id)), /claim this request/i);
  const fulfilled = await studio.fulfillRequest({ accountId: String(owner), username: 'creatorone' }, String(request._id), String(pack._id));
  assert.equal(fulfilled.status, 'fulfilled');
  assert.equal(fulfilled.packId, String(pack._id));
  const rows = await studio.listRequests({ status: 'fulfilled' });
  assert.ok(rows.some((row) => String(row._id) === String(request._id)));
});

test('creator analytics counts lifetime numbers, favorites, ratings and the event log', async () => {
  await Pack.collection.updateOne(
    { _id: packTwo._id },
    { $set: { thumbnail: 'legacy-cover.png', thumbnailData: 'data:image/png;base64,AA==' } }
  );
  // Save the pack from the second account so the favorites count has a row.
  const saved = await studio.addPackToCollection(String(other), String((await studio.createCollection(String(other), 'playerone', { name: 'Saved set' }))._id), String(pack._id));
  assert.ok(saved);
  const accounts = await getAccountCollection();
  await accounts.updateOne({ _id: other }, { $addToSet: { savedPacks: String(pack._id) } });
  await Pack.updateOne({ _id: pack._id }, { $set: { ratingCount: 1, ratingAverage: 5 } });
  await studio.logPackEvent(pack, 'view');
  await studio.logPackEvent(pack, 'download');

  const data = await studio.creatorAnalytics(String(owner), 'creatorone', 7);
  assert.equal(data.packs.length, 2);
  assert.equal(data.totals.downloads, 14, '10 + 4 lifetime downloads');
  assert.equal(data.totals.views, 48);
  assert.equal(data.totals.favorites, 1);
  assert.equal(data.totals.averageRating, 5);
  assert.equal(data.topPack.name, 'Ashen');
  assert.equal(
    data.packs.find((row) => row.id === String(packTwo._id)).thumbnail,
    `/packs/${packTwo._id}/thumbnail`,
    'legacy inline images use the thumbnail endpoint on analytics'
  );
  assert.equal(data.daily.length, 7);
  const today = data.daily[data.daily.length - 1];
  assert.ok(today.views >= 1, 'the view event lands on today');
  assert.ok(today.downloads >= 1, 'the download event lands on today');
});

test('the preview finds armour and weapon roles even when a pack has many short item paths', async () => {
  const zip = new AdmZip();
  const dot = await solidPng(16, 16, '#8844ccff');
  zip.addFile('Many/manifest.json', Buffer.from(JSON.stringify({
    format_version: 2,
    header: { name: 'Many Items', description: 'Big item list', uuid: '77777777-2222-3333-4444-555555555555', version: [1, 0, 0] },
    modules: [{ type: 'resources', uuid: '88888888-7777-8888-9999-000000000000', version: [1, 0, 0] }],
  })));
  // Short item names come before the longer armour paths when sorted by length.
  for (let i = 0; i < 90; i += 1) {
    zip.addFile(`Many/textures/items/a${String(i).padStart(2, '0')}.png`, dot);
  }
  zip.addFile('Many/textures/items/netherite_sword.png', dot);
  zip.addFile('Many/textures/items/wood_sword.png', dot);
  zip.addFile('Many/textures/models/armor/diamond_layer_1.png', await solidPng(64, 32, '#66ccddaa'));
  zip.addFile('Many/textures/models/armor/diamond_layer_2.png', await solidPng(64, 32, '#338899aa'));
  const fileStorageId = await storePackBuffer(zip.toBuffer(), 'many.mcpack', 'application/octet-stream');
  const preview = previewOnly(await inspectPack({ file: `gridfs:${fileStorageId}`, fileStorageId }));
  const roles = new Set(preview.textures.map((item) => item.role));
  assert.ok(roles.has('armor_diamond_1'), 'armour layer 1 is mapped');
  assert.ok(roles.has('armor_diamond_2'), 'armour layer 2 is mapped');
  assert.ok(roles.has('item_netherite_sword'), 'netherite sword is mapped');
  assert.ok(roles.has('item_wood_sword'), 'wood sword is mapped');
});

test('the preview maps compact Bedrock and Java equipment armour names', async () => {
  const zip = new AdmZip();
  zip.addFile('Names/manifest.json', Buffer.from(JSON.stringify({
    format_version: 2,
    header: { name: 'Armour Names', description: 'Name variants', uuid: '99999999-2222-3333-4444-555555555555', version: [1, 0, 0] },
    modules: [{ type: 'resources', uuid: 'aaaaaaa1-7777-8888-9999-000000000000', version: [1, 0, 0] }],
  })));
  // Bedrock 32x packs drop the word "layer" and call leather "cloth".
  zip.addFile('Names/textures/models/armor/diamond_1.png', await solidPng(128, 64, '#66ccddaa'));
  zip.addFile('Names/textures/models/armor/diamond_2.png', await solidPng(128, 64, '#338899aa'));
  zip.addFile('Names/textures/models/armor/chain_1.png', await solidPng(128, 64, '#aaaaaaff'));
  zip.addFile('Names/textures/models/armor/chain_2.png', await solidPng(128, 64, '#888888ff'));
  zip.addFile('Names/textures/models/armor/cloth_1.png', await solidPng(128, 64, '#996644ff'));
  zip.addFile('Names/textures/models/armor/cloth_2.png', await solidPng(128, 64, '#774422ff'));
  // Java 1.21.2+ equipment format: humanoid is layer 1, leggings is layer 2.
  zip.addFile('Names/textures/entity/equipment/humanoid/gold.png', await solidPng(64, 32, '#ffdd55ff'));
  zip.addFile('Names/textures/entity/equipment/humanoid_leggings/gold.png', await solidPng(64, 32, '#ddaa22ff'));
  zip.addFile('Names/textures/entity/equipment/humanoid/leather_overlay.png', await solidPng(64, 32, '#00000000'));
  zip.addFile('Names/textures/entity/alex.png', await solidPng(64, 64, '#cc9966ff'));
  // Bedrock and Java item names map to the same utility and tool roles.
  zip.addFile('Names/textures/items/apple_golden.png', await solidPng(16, 16, '#ffcc22ff'));
  zip.addFile('Names/textures/items/bow_standby.png', await solidPng(16, 16, '#8a5a2bff'));
  zip.addFile('Names/textures/items/bucket_water.png', await solidPng(16, 16, '#3f7fe0ff'));
  zip.addFile('Names/textures/item/wooden_sword.png', await solidPng(16, 16, '#9a6b3bff'));
  zip.addFile('Names/textures/item/golden_axe.png', await solidPng(16, 16, '#ffd95aff'));
  const fileStorageId = await storePackBuffer(zip.toBuffer(), 'names.mcpack', 'application/octet-stream');
  const preview = previewOnly(await inspectPack({ file: `gridfs:${fileStorageId}`, fileStorageId }));
  const roles = new Set(preview.textures.map((item) => item.role));
  for (const role of ['armor_diamond_1', 'armor_diamond_2', 'armor_chain_1', 'armor_chain_2', 'armor_leather_1', 'armor_leather_2', 'armor_gold_1', 'armor_gold_2', 'entity_alex', 'item_golden_apple', 'item_bow', 'item_water_bucket', 'item_wood_sword', 'item_gold_axe']) {
    assert.ok(roles.has(role), `${role} is mapped`);
  }
});

test('a bundle zip holds the real pack files with unique names', async () => {
  // Give the second pack a real file too, with the same file name as the first.
  const zipBuffer = await samplePackZip();
  const storageId = await storePackBuffer(zipBuffer, 'Ashen.mcpack', 'application/octet-stream');
  await Pack.updateOne({ _id: packTwo._id }, { $set: { file: `gridfs:${storageId}`, fileStorageId: storageId, originalFileName: 'Ashen.mcpack' } });
  // The bundle route reads the pack rows fresh, so do the same here.
  const freshPackTwo = await Pack.findById(packTwo._id).lean();
  const bundle = await buildPackBundle([pack, freshPackTwo]);
  assert.ok(bundle);
  assert.equal(bundle.files.length, 2);
  assert.equal(new Set(bundle.files.map((file) => file.entry)).size, 2, 'the two entry names must differ');
  const entries = new AdmZip(bundle.buffer).getEntries().map((entry) => entry.entryName);
  assert.equal(entries.length, 2);
  assert.ok(entries.every((name) => name.endsWith('.mcpack')));
});
