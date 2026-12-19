// Search tests against a real MongoDB.
//
// The text index splits punctuation and stems words, so an exact tag match
// only works when the database answers it. These tests use the real text and
// tags indexes and check that a pack found both ways appears once.
//
// The database name must contain "test": the tests drop it before and after
// the run, so a wrong MONGODB_URI cannot touch real data.

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const DEFAULT_URI = 'mongodb://127.0.0.1:27017/sakura_search_test';

function resolveTestUri() {
  const parsed = new URL(process.env.TEST_MONGODB_URI || DEFAULT_URI);
  let database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) {
    database = 'sakura_search_test';
  } else {
    // CI gives each test file the same URI; this suite drops its database.
    database = `${database}_search`;
  }
  parsed.pathname = `/${database}`;
  if (!/test/i.test(database)) {
    throw new Error(`The test database name must contain "test", got "${database}".`);
  }
  return parsed.toString();
}

process.env.MONGODB_URI = resolveTestUri();

const { getDataStoreStatus } = require('../src/services/dataStore');
const { searchPacks, countSearchResults, getSearchSuggestions } = require('../src/services/packService');
const Pack = require('../models/Pack');

async function dropDatabase() {
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.db.dropDatabase();
  }
}

async function searchNames(query, options = { limit: 50 }) {
  const packs = await searchPacks(query, options);
  return packs.map((pack) => pack.name);
}

test.before(async () => {
  const status = await getDataStoreStatus();
  assert.equal(status.connected, true, `MongoDB is required for these tests: ${status.message}`);
  await dropDatabase();
  // Build the text and tags indexes before the first query runs.
  await Pack.init();

  await Pack.create([
    {
      name: 'Autumn Pack',
      description: 'Warm colors for the season.',
      file: 'gridfs:test',
      status: 'approved',
      tags: ['low-fire', '1.21.4', '16x'],
    },
    {
      name: 'Low Fire House',
      description: 'A build that matches the name.',
      file: 'gridfs:test',
      status: 'approved',
      tags: ['low-fire'],
    },
    {
      name: 'Version Decoy',
      description: 'Uses version 1.21.5.',
      file: 'gridfs:test',
      status: 'approved',
      tags: ['1.21.5'],
    },
    {
      name: 'Pending Tag',
      description: 'Waits for review.',
      file: 'gridfs:test',
      status: 'pending',
      tags: ['low-fire'],
    },
    {
      name: 'Grass Pack',
      description: 'Simple vanilla grass.',
      file: 'gridfs:test',
      status: 'approved',
      tags: ['vanilla'],
    },
  ]);
});

test.after(async () => {
  await dropDatabase();
  await mongoose.disconnect();
});

test('a hyphenated tag finds its pack without a text match', async () => {
  // "Autumn Pack" has no "low" or "fire" in its text; only the tag matches.
  const names = await searchNames('low-fire');
  assert.ok(names.includes('Autumn Pack'), 'the tag match must find the pack');
  assert.ok(names.includes('Low Fire House'), 'the text match must still work');
  assert.ok(!names.includes('Pending Tag'), 'a pending pack must stay hidden');
});

test('a tag with dots and numbers matches as written', async () => {
  const names = await searchNames('1.21.4');
  assert.ok(names.includes('Autumn Pack'), 'the version tag must match despite punctuation');
  assert.ok(!names.includes('Version Decoy'), 'a different version must not match');
});

test('a multi-word query matches the hyphenated tag', async () => {
  const names = await searchNames('low fire');
  assert.ok(names.includes('Autumn Pack'), 'spaces must turn into the stored hyphenated tag');
});

test('a pack that matches by text and tag is listed and counted once', async () => {
  const results = await searchPacks('low-fire', { limit: 50 });
  const ids = results.map((pack) => String(pack._id));
  assert.equal(new Set(ids).size, ids.length, 'a pack must not appear twice');

  const houseMatches = results.filter((pack) => pack.name === 'Low Fire House');
  assert.equal(houseMatches.length, 1, 'the text and tag match must merge into one row');

  assert.equal(await countSearchResults('low-fire'), results.length, 'the count must match the unique rows');
});

test('paging over merged results does not repeat a pack', async () => {
  const first = await searchPacks('low-fire', { limit: 1, skip: 0 });
  const second = await searchPacks('low-fire', { limit: 1, skip: 1 });
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.notEqual(String(first[0]._id), String(second[0]._id), 'page two must not repeat page one');

  const total = await countSearchResults('low-fire');
  assert.equal(total, 2, 'two approved packs match, one public tag match is pending');
});

test('suggestions come from exact tag matches', async () => {
  const suggestions = await getSearchSuggestions('low-fire');
  assert.ok(suggestions.includes('low-fire'), 'the tag must be suggested');
});

test('ratings are left out of search results', async () => {
  const [pack] = await searchPacks('low-fire', { limit: 1 });
  assert.equal(pack.ratings, undefined, 'a card does not need the vote list');
});
