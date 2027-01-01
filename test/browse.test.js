// Library filters, sorts and the trending score against a real MongoDB.
//
// The filters use case-insensitive matches and combinations, and the trending
// sort uses an aggregation over the signal rows, so these checks need the real
// database. The database name must contain "test": the suite drops it before
// and after the run.

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const DEFAULT_URI = 'mongodb://127.0.0.1:27017/sakura_browse_test';

function resolveTestUri() {
  const parsed = new URL(process.env.TEST_MONGODB_URI || DEFAULT_URI);
  let database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) {
    database = 'sakura_browse_test';
  } else {
    database = `${database}_browse`;
  }
  parsed.pathname = `/${database}`;
  if (!/test/i.test(database)) {
    throw new Error(`The test database name must contain "test", got "${database}".`);
  }
  return parsed.toString();
}

process.env.MONGODB_URI = resolveTestUri();

const { getDataStoreStatus } = require('../src/services/dataStore');
const {
  browsePacks,
  countBrowsePacks,
  buildPackFilter,
  getLibraryFilterOptions,
  readLibraryFilters,
  normalizeSort,
  incrementDownloads,
  togglePackList,
  recordPackView,
  recordImpressions,
  TRENDING,
} = require('../src/services/packService');
const Pack = require('../models/Pack');
const PackView = require('../models/PackView');
const PackSignal = require('../models/PackSignal');

const NOW = new Date('2026-12-21T12:00:00.000Z');
const hoursAgo = (hours) => new Date(NOW.getTime() - hours * 60 * 60 * 1000);

let packs = {};

async function dropDatabase() {
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.db.dropDatabase();
  }
}

async function namesFor(options = {}) {
  const rows = await browsePacks({ limit: 50, now: NOW, ...options });
  return rows.map((pack) => pack.name);
}

test.before(async () => {
  const status = await getDataStoreStatus();
  assert.equal(status.connected, true, `MongoDB is required for these tests: ${status.message}`);
  await dropDatabase();
  await Pack.init();
  await PackView.init();
  await PackSignal.init();

  const created = await Pack.create([
    {
      name: 'Blossom Bedwars',
      description: 'Pink bedwars pack.',
      file: 'gridfs:test',
      status: 'approved',
      category: 'bedwars',
      resolution: '16x',
      tags: ['pvp', 'bedwars', '1.21.4'],
      bedrockVersion: '1.21.4',
      javaVersion: '1.21.1',
      downloads: 50,
      views: 500,
      likedBy: ['u1', 'u2', 'u3'],
      ratings: [4, 4, 4, 4, 5].map((value, index) => ({
        accountId: `voter-${index}`,
        value,
        createdAt: new Date('2026-12-11T00:00:00.000Z'),
      })),
      createdAt: new Date('2026-12-10T00:00:00.000Z'),
    },
    {
      name: 'Crystal Night',
      description: 'Dark crystal pack.',
      file: 'gridfs:test',
      status: 'approved',
      category: 'pvp',
      resolution: '32x',
      tags: ['pvp', 'crystal', 'smp'],
      bedrockVersion: '1.20.6',
      javaVersion: '1.20.6',
      downloads: 20,
      views: 900,
      likedBy: ['u1'],
      ratingCount: 0,
      ratingAverage: 0,
      createdAt: new Date('2026-12-20T00:00:00.000Z'),
    },
    {
      name: 'Minimal UI',
      description: 'Clean interface.',
      file: 'gridfs:test',
      status: 'approved',
      category: 'ui',
      resolution: '64x',
      tags: ['ui', 'low-fire'],
      bedrockVersion: '1.21.11',
      javaVersion: '',
      downloads: 100,
      views: 100,
      likedBy: ['u1', 'u2'],
      ratings: [5, 5, 5, 5].map((value, index) => ({
        accountId: `voter-${index}`,
        value,
        createdAt: new Date('2026-12-19T00:00:00.000Z'),
      })),
      createdAt: new Date('2026-12-18T00:00:00.000Z'),
    },
    {
      name: 'SMP Dark',
      description: 'Older Java pack.',
      file: 'gridfs:test',
      status: 'approved',
      category: 'vanilla',
      resolution: '128x',
      tags: ['smp', 'dark', '1.8.9'],
      bedrockVersion: '',
      javaVersion: '1.8.9',
      downloads: 10,
      views: 50,
      likedBy: [],
      ratingCount: 0,
      ratingAverage: 0,
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
    },
    {
      name: 'Hidden PvP',
      description: 'Still waits for review.',
      file: 'gridfs:test',
      status: 'pending',
      category: 'pvp',
      resolution: '16x',
      tags: ['pvp'],
      downloads: 999,
      views: 999,
      likedBy: ['a', 'b', 'c', 'd'],
      createdAt: new Date('2026-12-21T00:00:00.000Z'),
    },
  ]);

  packs = Object.fromEntries(created.map((pack) => [pack.name, pack]));
});

test.after(async () => {
  await dropDatabase();
  await mongoose.disconnect();
});

test('the newest sort lists approved packs newest first and hides pending ones', async () => {
  assert.deepEqual(await namesFor(), ['Crystal Night', 'Minimal UI', 'SMP Dark', 'Blossom Bedwars']);
});

test('a bad sort value falls back to newest', () => {
  assert.equal(normalizeSort('weird'), 'newest');
  assert.equal(normalizeSort('downloads'), 'downloads');
  assert.deepEqual(readLibraryFilters({ play: 'crystal', resolution: '16X', version: '1.21.4' }), {
    play: 'crystal',
    category: '',
    resolution: '16x',
    version: '1.21.4',
  });
  assert.equal(readLibraryFilters({ play: 'Crystal PvP' }).play, '', 'a value with spaces is dropped');
});

test('category, play style, resolution and version filters match the right packs', async () => {
  // Category is exact and ignores case.
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ category: 'PVP' }) }), ['Crystal Night']);

  // Play style matches a category or a tag.
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ play: 'bedwars' }) }), ['Blossom Bedwars']);
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ play: 'crystal' }) }), ['Crystal Night']);
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ play: 'smp' }) }), ['Crystal Night', 'SMP Dark']);
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ play: 'pvp' }) }), ['Crystal Night', 'Blossom Bedwars']);

  // Resolution is exact and ignores case.
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ resolution: '16X' }) }), ['Blossom Bedwars']);
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ resolution: '32x' }) }), ['Crystal Night']);

  // Version matches the Bedrock version, the Java version or a tag.
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ version: '1.21.4' }) }), ['Blossom Bedwars']);
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ version: '1.20.6' }) }), ['Crystal Night']);
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ version: '1.8.9' }) }), ['SMP Dark']);

  // A tag filter is exact.
  assert.deepEqual(await namesFor({ filter: buildPackFilter({ tag: 'low-fire' }) }), ['Minimal UI']);
});

test('filters combine and the count uses the same filter', async () => {
  const filter = buildPackFilter({ play: 'smp', version: '1.8.9' });
  assert.deepEqual(await namesFor({ filter }), ['SMP Dark']);
  assert.equal(await countBrowsePacks(filter), 1);

  const pvp = buildPackFilter({ play: 'pvp' });
  assert.equal(await countBrowsePacks(pvp), 2);
});

test('downloads, views, likes and rated sorts order the packs', async () => {
  assert.deepEqual(await namesFor({ sort: 'downloads' }), ['Minimal UI', 'Blossom Bedwars', 'Crystal Night', 'SMP Dark']);
  assert.deepEqual(await namesFor({ sort: 'views' }), ['Crystal Night', 'Blossom Bedwars', 'Minimal UI', 'SMP Dark']);
  assert.deepEqual(await namesFor({ sort: 'likes' }), ['Blossom Bedwars', 'Minimal UI', 'Crystal Night', 'SMP Dark']);

  // Rated needs at least 3 votes, so the two unrated packs drop out.
  assert.deepEqual(await namesFor({ sort: 'rated' }), ['Minimal UI', 'Blossom Bedwars']);
  assert.equal(await countBrowsePacks(buildPackFilter({}), { sort: 'rated' }), 2);
});

test('paging and count follow the active sort and filter', async () => {
  const pageTwo = await browsePacks({ sort: 'downloads', limit: 2, skip: 2, now: NOW });
  assert.deepEqual(pageTwo.map((pack) => pack.name), ['Crystal Night', 'SMP Dark']);
});

test('the filter options list real counts from public packs only', async () => {
  const options = await getLibraryFilterOptions();

  const category = Object.fromEntries(options.categories.map((item) => [item.value, item.count]));
  assert.equal(category.pvp, 1, 'the pending pack must not count');
  assert.equal(category.bedwars, 1);
  assert.equal(category.ui, 1);
  assert.equal(category.vanilla, 1);

  const play = Object.fromEntries(options.playStyles.map((item) => [item.value, item.count]));
  assert.equal(play.pvp, 2);
  assert.equal(play.bedwars, 1);
  assert.equal(play.crystal, 1);
  assert.equal(play.smp, 2);

  const resolution = Object.fromEntries(options.resolutions.map((item) => [item.value, item.count]));
  assert.equal(resolution['16x'], 1);
  assert.equal(resolution['32x'], 1);
  assert.equal(resolution['64x'], 1);
  assert.equal(resolution['128x'], 1);

  const versions = options.versions.map((item) => item.value);
  assert.ok(versions.includes('1.21.4'));
  assert.ok(versions.includes('1.20.6'));
  assert.ok(versions.includes('1.21.11'));
  assert.ok(versions.includes('1.8.9'));
  assert.ok(versions.indexOf('1.21.11') < versions.indexOf('1.20.6'), 'versions sort newest number first');

  const tags = Object.fromEntries(options.tags.map((item) => [item.value, item.count]));
  assert.equal(tags['low-fire'], 1);
  assert.equal(tags.pvp, 2);
});

test('the trending score weighs recent signals and ignores old ones', async () => {
  // Blossom: one view and four impressions in the last hour, one download 3
  // days ago, and one like 10 days ago (outside the 7-day window).
  await PackSignal.create([
    { packId: packs['Blossom Bedwars']._id, type: 'view', value: 1, createdAt: hoursAgo(1) },
    { packId: packs['Blossom Bedwars']._id, type: 'impression', value: 1, createdAt: hoursAgo(1) },
    { packId: packs['Blossom Bedwars']._id, type: 'impression', value: 1, createdAt: hoursAgo(1) },
    { packId: packs['Blossom Bedwars']._id, type: 'impression', value: 1, createdAt: hoursAgo(1) },
    { packId: packs['Blossom Bedwars']._id, type: 'impression', value: 1, createdAt: hoursAgo(1) },
    { packId: packs['Blossom Bedwars']._id, type: 'download', value: 1, createdAt: hoursAgo(72) },
    { packId: packs['Blossom Bedwars']._id, type: 'like', value: 1, createdAt: hoursAgo(24 * 10) },
    // Crystal: one like 2 hours ago.
    { packId: packs['Crystal Night']._id, type: 'like', value: 1, createdAt: hoursAgo(2) },
    // SMP Dark: a like 8 days ago is outside the window.
    { packId: packs['SMP Dark']._id, type: 'like', value: 1, createdAt: hoursAgo(24 * 8) },
    // The pending pack has a big score and must stay hidden.
    { packId: packs['Hidden PvP']._id, type: 'download', value: 1, createdAt: hoursAgo(1) },
    { packId: packs['Hidden PvP']._id, type: 'like', value: 1, createdAt: hoursAgo(1) },
  ]);

  // Crystal: like weight 6, fresh = 6 + 6 * 2 = 18.
  // Blossom: window = 1 + 4 * 0.05 + 3 = 4.2, fresh = 1.2, score = 4.2 + 2.4 = 6.6.
  // Minimal UI and SMP Dark have no score, so the newer one comes first.
  const rows = await browsePacks({ sort: 'trending', limit: 50, now: NOW });
  assert.deepEqual(rows.map((pack) => pack.name), ['Crystal Night', 'Blossom Bedwars', 'Minimal UI', 'SMP Dark']);
  assert.ok(Math.abs(rows[0].trendingScore - 18) < 0.0001);
  assert.ok(Math.abs(rows[1].trendingScore - 6.6) < 0.0001);
  assert.equal(rows[2].trendingScore, 0);
  assert.equal(rows[3].trendingScore, 0);
  assert.equal(TRENDING.weights.like, 6);

  await PackSignal.deleteMany({});
});

test('real actions write signal rows for the trending score', async () => {
  const blossom = packs['Blossom Bedwars'];
  const crystal = packs['Crystal Night'];

  await incrementDownloads(blossom._id);
  assert.equal(await PackSignal.countDocuments({ packId: blossom._id, type: 'download' }), 1);

  const liked = await togglePackList(blossom._id, 'likedBy', 'new-user');
  assert.equal(liked.active, true);
  assert.equal(await PackSignal.countDocuments({ packId: blossom._id, type: 'like' }), 1);

  const unliked = await togglePackList(blossom._id, 'likedBy', 'new-user');
  assert.equal(unliked.active, false);
  assert.equal(await PackSignal.countDocuments({ packId: blossom._id, type: 'like' }), 0);

  const firstView = await recordPackView(blossom._id, 'visitor-one');
  assert.equal(firstView.counted, true);
  const secondView = await recordPackView(blossom._id, 'visitor-one');
  assert.equal(secondView.counted, false);
  assert.equal(await PackSignal.countDocuments({ packId: blossom._id, type: 'view' }), 1);

  const written = await recordImpressions([blossom._id, blossom._id, 'not-an-id', crystal._id]);
  assert.equal(written, 2);
  assert.equal(await PackSignal.countDocuments({ packId: blossom._id, type: 'impression' }), 1);
  assert.equal(await PackSignal.countDocuments({ packId: crystal._id, type: 'impression' }), 1);
});
