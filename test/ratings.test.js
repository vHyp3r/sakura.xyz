// Tests for the pack rating and favorite writes: POST /api/packs/:id/rating
// and POST /api/packs/:id/library.
//
// The tests call the real route handlers (the same functions Express runs) and
// use a real MongoDB, because an average and a count only come out right when
// the stored array is read back. Nothing here talks to Firebase.
//
// The database names must contain "test": the tests drop them before and after
// the run, so a wrong MONGODB_URI cannot touch real data.

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const DEFAULT_URI = 'mongodb://127.0.0.1:27017/sakura_rating_test';

function resolveTestUris() {
  const parsed = new URL(process.env.TEST_MONGODB_URI || DEFAULT_URI);
  let database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) {
    database = 'sakura_rating_test';
  } else {
    // CI gives each test file the same URI; this suite drops its database.
    database = `${database}_ratings`;
  }
  parsed.pathname = `/${database}`;
  if (!/test/i.test(database)) {
    throw new Error(`The test database name must contain "test", got "${database}".`);
  }

  const accountDatabase = 'accountInfo_rating_test';
  if (!/test/i.test(accountDatabase)) {
    throw new Error(`The test account database name must contain "test", got "${accountDatabase}".`);
  }

  return { packUri: parsed.toString(), accountDatabase };
}

const { packUri, accountDatabase } = resolveTestUris();
process.env.MONGODB_URI = packUri;
process.env.ACCOUNTINFO_DB_NAME = accountDatabase;
process.env.ACCOUNT_SESSION_SECRET = 'rating-test-secret-0123456789abcdef';
process.env.RANK_KEY_ENCRYPTION_SECRET = 'rating-key-test-secret-0123456789abcdefghij';

const { getDataStoreStatus } = require('../src/services/dataStore');
const { getAccountCollection, getAccountConnection } = require('../src/services/accountStore');
const { countPackFavorites, registerAccount } = require('../src/services/accountService');
const { setAccountSession } = require('../src/services/accountAuth');
const { getPackById, summarizeRatings, rebuildPackRatings, getUploaderRatingSummary } = require('../src/services/packService');
const Pack = require('../models/Pack');
const router = require('../routes/api');
const favoritesRouter = require('../routes/favorites');

// Express runs [authLimiter, handler]; the handler is the logic under test, so
// the tests skip the rate limiter and the HTTP layer.
function routeHandler(path) {
  const layer = router.stack.find((entry) => entry.route && entry.route.path === path);
  if (!layer) throw new Error(`${path} is not registered on the API router.`);
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle;
}

const ratingHandler = routeHandler('/packs/:id/rating');
const favoriteHandler = routeHandler('/packs/:id/library');

function pageHandler(expressRouter, path) {
  const layer = expressRouter.stack.find((entry) => entry.route && entry.route.path === path);
  if (!layer) throw new Error(`${path} is not registered on the favorites router.`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

const favoritesPage = pageHandler(favoritesRouter, '/');
const ratingSummaryHandler = routeHandler('/account/rating-summary');

let accountSequence = 0;

async function createAccount() {
  accountSequence += 1;
  const username = `rt${accountSequence}${Math.random().toString(36).slice(2, 8)}`;
  return registerAccount({
    username,
    email: `${username}@example.com`,
    password: 'password123',
  });
}

function createPack(name) {
  return Pack.create({ name, file: 'gridfs:test', status: 'approved' });
}

function createResponse() {
  const res = { statusCode: null, body: null, headers: {} };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  res.setHeader = (name, value) => {
    res.headers[String(name).toLowerCase()] = value;
    return res;
  };
  res.get = () => undefined;
  return res;
}

function sessionCookie(account) {
  const cookieResponse = createResponse();
  setAccountSession(cookieResponse, { headers: {}, secure: false }, account);
  return String(cookieResponse.headers['set-cookie']).split(';')[0];
}

// Runs one handler call and reports both the response and any error that was
// passed to next(), which the real app turns into a 500.
async function callApi(handler, account, params, body = {}) {
  const res = createResponse();
  const req = {
    headers: account ? { cookie: sessionCookie(account) } : {},
    params,
    body,
    ip: '127.0.0.1',
    get: () => undefined,
  };
  let failure = null;
  await handler(req, res, (error) => {
    failure = error;
  });
  return { res, failure };
}

async function rate(account, packId, value) {
  return callApi(ratingHandler, account, { id: String(packId) }, { value });
}

async function favorite(account, packId) {
  return callApi(favoriteHandler, account, { id: String(packId) });
}

// A page handler needs a redirect and a render instead of a JSON answer.
async function callPage(handler, account, query = {}) {
  const res = createResponse();
  res.redirect = (target) => {
    res.redirectTo = target;
    return res;
  };
  res.render = (view, locals) => {
    res.view = view;
    res.locals = locals;
    return res;
  };
  const req = { headers: account ? { cookie: sessionCookie(account) } : {}, query };
  let failure = null;
  await handler(req, res, (error) => {
    failure = error;
  });
  return { res, failure };
}

async function storedRatings(packId) {
  const pack = await getPackById(String(packId));
  return pack && Array.isArray(pack.ratings) ? pack.ratings : [];
}

async function dropDatabases() {
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.db.dropDatabase();
  }
  const connection = await getAccountConnection();
  await connection.dropDatabase();
}

test.before(async () => {
  const status = await getDataStoreStatus();
  assert.equal(status.connected, true, `MongoDB is required for these tests: ${status.message}`);
  await dropDatabases();
});

test.after(async () => {
  await dropDatabases();
  await mongoose.disconnect();
  await (await getAccountConnection()).close();
});

test('two ratings set the average, the count and each value', async () => {
  const pack = await createPack('Rating averages');
  const first = await createAccount();
  const second = await createAccount();

  const one = await rate(first, pack._id, 5);
  assert.equal(one.failure, null);
  assert.deepEqual(one.res.body, { average: 5, count: 1, value: 5 });

  const two = await rate(second, pack._id, 4);
  assert.equal(two.failure, null);
  assert.deepEqual(two.res.body, { average: 4.5, count: 2, value: 4 });

  const rows = await storedRatings(pack._id);
  assert.equal(rows.length, 2, 'each account must leave one row');
  const stored = summarizeRatings({ ratings: rows }, first._id);
  assert.equal(stored.average, 4.5);
  assert.equal(stored.count, 2);
  assert.equal(stored.value, 5, 'the viewer must see their own value');
});

test('a second rating from the same account changes the vote, not the count', async () => {
  const pack = await createPack('Rating changes');
  const account = await createAccount();
  const other = await createAccount();

  await rate(account, pack._id, 5);
  await rate(other, pack._id, 3);

  const changed = await rate(account, pack._id, 1);
  assert.equal(changed.failure, null);
  assert.deepEqual(changed.res.body, { average: 2, count: 2, value: 1 });

  const rows = await storedRatings(pack._id);
  assert.equal(rows.length, 2, 'a change must not add a third row');
  assert.equal(rows.filter((row) => String(row.accountId) === String(account._id)).length, 1);
});

test('a value outside 1 to 5 is refused and changes nothing', async () => {
  const pack = await createPack('Rating bounds');
  const account = await createAccount();

  await rate(account, pack._id, 4);

  for (const value of [6, -1, 'x']) {
    const { res, failure } = await rate(account, pack._id, value);
    assert.equal(failure, null, `"${value}" must be answered, not thrown`);
    assert.equal(res.statusCode, 400, `"${value}" must be refused`);
    assert.match(res.body.error, /1 to 5/);
  }

  const stored = summarizeRatings(await getPackById(String(pack._id)), account._id);
  assert.equal(stored.average, 4, 'a refused value must not touch the average');
  assert.equal(stored.count, 1);
});

test('a rating writes the summary numbers with the vote', async () => {
  const pack = await createPack('Summary numbers');
  const first = await createAccount();
  const second = await createAccount();

  await rate(first, pack._id, 5);
  await rate(second, pack._id, 4);

  const stored = await Pack.findById(pack._id).lean();
  assert.equal(stored.ratingSum, 9);
  assert.equal(stored.ratingCount, 2);
  assert.equal(stored.ratingAverage, 4.5);
});

test('a new account moves the average less than an old one', async () => {
  const pack = await createPack('Weighted average');
  const oldAccount = await createAccount();
  const newAccount = await createAccount();

  // Put the first account 90 days back in time, so its vote has full weight.
  await (await getAccountCollection()).updateOne(
    { username: oldAccount.username },
    { $set: { createdAt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } }
  );

  const oldVote = await rate(oldAccount, pack._id, 5);
  assert.equal(oldVote.failure, null);
  assert.equal(oldVote.res.body.average, 5, 'the first vote sets the average');

  const newVote = await rate(newAccount, pack._id, 1);
  assert.equal(newVote.failure, null);
  // 5 at full weight and 1 at a quarter: 5.25 / 1.25 = 4.2.
  assert.equal(newVote.res.body.average, 4.2, 'the new vote must count for a quarter');
  assert.equal(newVote.res.body.count, 2, 'the count still counts every vote');

  const stored = await Pack.findById(pack._id).lean();
  assert.equal(stored.ratingSum, 6, 'the sum still adds each value');
  assert.equal(stored.ratingCount, 2, 'the count still counts each vote');
  assert.equal(stored.ratingAverage, 4.2, 'the stored average must weigh the votes');

  const rows = await storedRatings(pack._id);
  assert.ok(rows.every((row) => row.voterCreatedAt), 'each row must keep the day its voter joined');
  assert.ok(rows.every((row) => row.weight === undefined), 'a row must not keep a frozen weight');

  // The guard works the weighted average out again when a voter date changes.
  const rowIndex = rows.findIndex((row) => String(row.accountId) === String(newAccount._id));
  await Pack.updateOne(
    { _id: pack._id },
    { $set: { [`ratings.${rowIndex}.voterCreatedAt`]: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } }
  );
  const guarded = await Pack.findById(pack._id).lean();
  assert.equal(guarded.ratingAverage, 3, 'a voter of 90 days must count as a full vote');
});

test('a vote counts more as its voter stays, without a new vote', async () => {
  const pack = await createPack('Vote grows');
  const oldAccount = await createAccount();
  const newAccount = await createAccount();

  await (await getAccountCollection()).updateOne(
    { username: oldAccount.username },
    { $set: { createdAt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } }
  );

  await rate(oldAccount, pack._id, 5);
  const voted = await rate(newAccount, pack._id, 1);
  assert.equal(voted.res.body.average, 4.2, 'the new vote must count for a quarter');

  const today = summarizeRatings(await getPackById(String(pack._id)), newAccount._id);
  assert.equal(today.average, 4.2, 'the vote must still count for a quarter on the day it is cast');

  // The voter stays. No second vote is cast, so the same row must count more
  // once the account behind it is 30 days old.
  const later = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const reread = summarizeRatings(await getPackById(String(pack._id)), newAccount._id, later);
  assert.equal(reread.average, 3, 'the read must weigh the vote by the age of its voter');
  assert.equal(reread.count, 2, 'the count must not change');
  assert.equal(reread.value, 1, 'the viewer must still see their own value');

  // The stored copy on a card moves only when a vote or a repair writes it.
  const stored = await Pack.findById(pack._id).lean();
  assert.equal(stored.ratingAverage, 4.2);
});

test('the repair gives an old vote the date of its voter', async () => {
  const fresh = await createAccount();
  // A raw insert, so the pack keeps the state the old code left behind: a vote
  // with no voter date, and a vote that still holds a frozen weight.
  const { insertedIds } = await Pack.collection.insertMany([
    {
      name: 'Old vote',
      file: 'gridfs:test',
      status: 'approved',
      ratings: [
        { accountId: String(fresh._id), value: 1 },
        { accountId: '66554433221100aabbccddee', value: 5, weight: 0.25 },
      ],
    },
  ]);
  const id = Object.values(insertedIds)[0];

  const report = await rebuildPackRatings({ apply: true });

  assert.ok(report.dated >= 1, 'the voter date must be filled from the account');
  const rows = (await Pack.findById(id).lean()).ratings || [];
  assert.equal(rows.length, 2);
  const mine = rows.find((row) => String(row.accountId) === String(fresh._id));
  assert.ok(mine.voterCreatedAt, 'the old vote must carry the account date now');
  assert.equal(mine.weight, undefined, 'the frozen weight must be gone');

  const stored = await Pack.findById(id).lean();
  assert.equal(stored.ratingCount, 2, 'the count stays plain');
  // 1 at a quarter and 5 at full weight: 5.25 / 1.25 = 4.2. The voter with no
  // account record keeps a full vote.
  assert.equal(stored.ratingAverage, 4.2);
});

test('a vote of zero takes the rating back', async () => {
  const pack = await createPack('Remove vote');
  const account = await createAccount();

  await rate(account, pack._id, 4);
  const removed = await rate(account, pack._id, 0);

  assert.equal(removed.failure, null);
  assert.deepEqual(removed.res.body, { average: 0, count: 0, value: 0 });
  assert.equal((await storedRatings(pack._id)).length, 0);

  const stored = await Pack.findById(pack._id).lean();
  assert.equal(stored.ratingCount, 0);
  assert.equal(stored.ratingAverage, 0);
  assert.equal(stored.ratingSum, 0);
});

test('the owner cannot rate their own pack', async () => {
  const account = await createAccount();
  const pack = await Pack.create({ name: 'Own pack', file: 'gridfs:test', uploaderId: String(account._id) });

  const { res, failure } = await rate(account, pack._id, 5);

  assert.equal(failure, null);
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, /own pack/);
  assert.equal((await storedRatings(pack._id)).length, 0);
});

test('the repair keeps the newest row of one account and rebuilds the summary', async () => {
  const account = await createAccount();
  const pack = await Pack.create({
    name: 'Two rows',
    file: 'gridfs:test',
    ratings: [
      { accountId: String(account._id), value: 5, createdAt: new Date('2026-12-01') },
      { accountId: String(account._id), value: 3, createdAt: new Date('2026-12-02') },
    ],
    ratingSum: 8,
    ratingCount: 2,
    ratingAverage: 4,
  });

  const report = await rebuildPackRatings({ apply: true });

  assert.ok(report.duplicates >= 1, 'the second row must be reported');

  const stored = await Pack.findById(pack._id).lean();
  assert.equal(stored.ratings.length, 1, 'one account must keep one row');
  assert.equal(stored.ratings[0].value, 3, 'the newest row must win');
  assert.equal(stored.ratingSum, 3);
  assert.equal(stored.ratingCount, 1);
  assert.equal(stored.ratingAverage, 3);
});

test('a document write of the votes writes the numbers with them', async () => {
  const pack = await Pack.create({
    name: 'Guard document',
    file: 'gridfs:test',
    ratings: [
      { accountId: 'acc-a', value: 5 },
      { accountId: 'acc-b', value: 4 },
    ],
  });

  assert.equal(pack.ratingSum, 9, 'create must write the sum');
  assert.equal(pack.ratingCount, 2, 'create must write the count');
  assert.equal(pack.ratingAverage, 4.5, 'create must write the average');

  pack.ratings.push({ accountId: 'acc-c', value: 3 });
  await pack.save();

  const stored = await Pack.findById(pack._id).lean();
  assert.equal(stored.ratingSum, 12, 'save must write the new sum');
  assert.equal(stored.ratingCount, 3, 'save must write the new count');
  assert.equal(stored.ratingAverage, 4, 'save must write the new average');
});

test('a query update of the votes writes the numbers with them', async () => {
  const pack = await createPack('Guard query');
  const numbers = async () => {
    const stored = await Pack.findById(pack._id).lean();
    return [stored.ratingSum, stored.ratingCount, stored.ratingAverage];
  };

  await Pack.updateOne({ _id: pack._id }, { $push: { ratings: { accountId: 'acc-a', value: 5 } } });
  assert.deepEqual(await numbers(), [5, 1, 5], '$push must write the numbers');

  await Pack.updateOne({ _id: pack._id }, { $push: { ratings: { accountId: 'acc-b', value: 2 } } });
  assert.deepEqual(await numbers(), [7, 2, 3.5]);

  await Pack.updateOne({ _id: pack._id }, { $pull: { ratings: { accountId: 'acc-a' } } });
  assert.deepEqual(await numbers(), [2, 1, 2], '$pull must write the numbers');

  await Pack.updateOne({ _id: pack._id }, { $set: { ratings: [{ accountId: 'acc-c', value: 3 }] } });
  assert.deepEqual(await numbers(), [3, 1, 3], '$set must write the numbers');

  await Pack.updateOne({ _id: pack._id }, { $set: { ratings: [] } });
  assert.deepEqual(await numbers(), [0, 0, 0], 'an empty list must clear the numbers');
});

test('the uploader summary counts votes per pack and per star', async () => {
  const account = await createAccount();
  const recent = new Date();
  const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);

  await Pack.create({
    name: 'Rated pack',
    file: 'gridfs:test',
    uploaderId: String(account._id),
    ratings: [
      { accountId: 'vote-a', value: 5, createdAt: recent },
      { accountId: 'vote-b', value: 3, createdAt: old },
      { accountId: 'vote-c', value: 5, createdAt: recent },
    ],
  });
  await Pack.create({
    name: 'Old pack',
    file: 'gridfs:test',
    uploaderId: String(account._id),
    ratings: [{ accountId: 'vote-d', value: 1, createdAt: old }],
  });

  const summary = await getUploaderRatingSummary({ accountId: account._id });

  assert.equal(summary.days, 30);
  assert.equal(summary.totalVotes, 4, 'every vote counts once');
  assert.equal(summary.recentVotes, 2, 'only the votes of the last 30 days count as recent');
  assert.deepEqual(Object.fromEntries(summary.histogram.map((row) => [row.value, row.count])), { 1: 1, 2: 0, 3: 1, 4: 0, 5: 2 });
  assert.deepEqual(summary.packs.map((pack) => pack.name), ['Rated pack', 'Old pack'], 'the pack with recent votes comes first');
  assert.equal(summary.packs[0].recentVotes, 2);
  assert.equal(summary.packs[1].recentVotes, 0);
  assert.equal(summary.packs[0].average, 4.3);
});

test('the rating summary endpoint needs a session and answers the owner', async () => {
  const account = await createAccount();
  await Pack.create({
    name: 'Endpoint pack',
    file: 'gridfs:test',
    uploaderId: String(account._id),
    ratings: [{ accountId: 'vote-e', value: 4, createdAt: new Date() }],
  });

  const visitor = await callApi(ratingSummaryHandler, null, {});
  assert.equal(visitor.res.statusCode, 401, 'a visitor must not read an uploader summary');

  const owner = await callApi(ratingSummaryHandler, account, {});
  assert.equal(owner.failure, null);
  assert.equal(owner.res.body.totalVotes, 1);
  assert.equal(owner.res.body.packs[0].name, 'Endpoint pack');
  assert.equal(owner.res.body.packs[0].recentVotes, 1);
});

test('a change to one row of the list writes the numbers', async () => {
  const pack = await createPack('Guard row');
  const numbers = async () => {
    const stored = await Pack.findById(pack._id).lean();
    return [stored.ratingSum, stored.ratingCount, stored.ratingAverage];
  };

  await Pack.updateOne({ _id: pack._id }, {
    $push: { ratings: { $each: [{ accountId: 'acc-a', value: 5 }, { accountId: 'acc-b', value: 2 }] } },
  });
  assert.deepEqual(await numbers(), [7, 2, 3.5]);

  await Pack.updateOne({ _id: pack._id }, { $set: { 'ratings.0.value': 2 } });
  assert.deepEqual(await numbers(), [4, 2, 2], 'a $set of one value must move the numbers');

  await Pack.updateOne({ _id: pack._id }, { $inc: { 'ratings.1.value': 1 } });
  assert.deepEqual(await numbers(), [5, 2, 2.5], 'an $inc of one value must move the numbers');

  await Pack.updateOne({ _id: pack._id }, { $unset: { 'ratings.0.value': '' } });
  assert.deepEqual(await numbers(), [3, 1, 3], 'a removed value must leave the numbers of the rest');
});

test('a list change the guard cannot work out is refused', async () => {
  const pack = await createPack('Guard refuse');

  await assert.rejects(
    () => Pack.updateOne({ _id: pack._id }, { $pop: { ratings: 1 } }),
    /summary guard does not handle/,
    'a list change outside the guard must fail, not write an old average'
  );
});

test('the repair reads packs in batches and fixes every one', async () => {
  const voters = [await createAccount(), await createAccount()];
  // Raw inserts, so the packs keep the state the old code left behind: votes
  // and no numbers. The model guard would fill them in on a normal create.
  const { insertedIds } = await Pack.collection.insertMany([
    { name: 'Batch five', file: 'gridfs:test', status: 'approved', ratings: [{ accountId: String(voters[0]._id), value: 5, createdAt: new Date() }] },
    { name: 'Batch none', file: 'gridfs:test', status: 'approved', ratings: [] },
    { name: 'Batch four', file: 'gridfs:test', status: 'approved', ratings: [{ accountId: String(voters[1]._id), value: 4, createdAt: new Date() }] },
  ]);
  const ids = Object.values(insertedIds);

  const report = await rebuildPackRatings({ apply: true, batchSize: 1 });

  assert.equal(report.packs, await Pack.countDocuments({}), 'every pack must be read');
  assert.ok(report.changed >= 3, 'a batch of one must still reach every pack');

  const fixed = await Pack.find({ _id: { $in: ids } }).lean();
  const numbers = new Map(fixed.map((pack) => [pack.name, [pack.ratingCount, pack.ratingAverage]]));
  assert.deepEqual(numbers.get('Batch five'), [1, 5]);
  assert.deepEqual(numbers.get('Batch none'), [0, 0]);
  assert.deepEqual(numbers.get('Batch four'), [1, 4]);
});

test('a rating needs a signed-in account', async () => {
  const pack = await createPack('Rating sign-in');
  const { res, failure } = await rate(null, pack._id, 5);

  assert.equal(failure, null);
  assert.equal(res.statusCode, 401);
  assert.equal((await storedRatings(pack._id)).length, 0);
});

test('two ratings from one account at once keep one row and one vote', async () => {
  const pack = await createPack('Rating race');
  const account = await createAccount();
  const other = await createAccount();

  await rate(other, pack._id, 5);

  const results = await Promise.all([rate(account, pack._id, 2), rate(account, pack._id, 4)]);
  for (const result of results) {
    assert.equal(result.failure, null);
    assert.equal(result.res.statusCode, null, 'a good rating answers, it does not fail');
    assert.equal(result.res.body.count, 2, 'a double tap must count one vote');
  }

  const rows = await storedRatings(pack._id);
  const mine = rows.filter((row) => String(row.accountId) === String(account._id));
  assert.equal(mine.length, 1, 'one account must keep one row after two taps');
  assert.ok([2, 4].includes(Number(mine[0].value)), 'the stored value must be one of the two taps');
  assert.equal(summarizeRatings({ ratings: rows }, account._id).count, 2);
});

test('the favorites page lists saved packs newest first and needs a sign-in', async () => {
  const account = await createAccount();
  const older = await createPack('Saved first');
  const newer = await createPack('Saved second');
  await favorite(account, older._id);
  await favorite(account, newer._id);

  const { res, failure } = await callPage(favoritesPage, account);
  assert.equal(failure, null);
  assert.equal(res.view, 'favorites/index');
  assert.deepEqual(res.locals.packs.map((pack) => pack.name), ['Saved second', 'Saved first']);
  assert.equal(res.locals.total, 2);

  const visitor = await callPage(favoritesPage, null);
  assert.equal(visitor.res.redirectTo, '/login?returnTo=%2Ffavorites');
});

test('the favorites page splits a long list into pages', async () => {
  const account = await createAccount();
  // One more than a page, so the last save must land alone on page two.
  const many = await Pack.insertMany(Array.from({ length: 25 }, (_, index) => ({
    name: `Saved ${String(index + 1).padStart(2, '0')}`,
    file: 'gridfs:test',
    status: 'approved',
  })));
  for (const pack of many) {
    await favorite(account, pack._id);
  }

  const first = await callPage(favoritesPage, account);
  assert.equal(first.failure, null);
  assert.equal(first.res.locals.packs.length, 24, 'the first page holds a page of packs');
  assert.equal(first.res.locals.pagination.totalPages, 2);
  assert.deepEqual(first.res.locals.packs[0].name, 'Saved 25', 'the newest save comes first');

  const second = await callPage(favoritesPage, account, { page: '2' });
  assert.equal(second.failure, null);
  assert.deepEqual(second.res.locals.packs.map((pack) => pack.name), ['Saved 01']);
  assert.equal(second.res.locals.total, 25);
});

test('a favorite toggles on and off and the count follows', async () => {
  const pack = await createPack('Favorite toggle');
  const first = await createAccount();
  const second = await createAccount();

  const added = await favorite(first, pack._id);
  assert.equal(added.failure, null);
  assert.deepEqual(added.res.body, { saved: true, favorites: 1 });
  assert.equal(await countPackFavorites(pack._id), 1);

  const alsoAdded = await favorite(second, pack._id);
  assert.deepEqual(alsoAdded.res.body, { saved: true, favorites: 2 });
  assert.equal(await countPackFavorites(pack._id), 2);

  const removed = await favorite(first, pack._id);
  assert.equal(removed.failure, null);
  assert.deepEqual(removed.res.body, { saved: false, favorites: 1 });
  assert.equal(await countPackFavorites(pack._id), 1, 'the count must drop with the favorite');
});

test('two favorite clicks at once never store the pack twice', async () => {
  const pack = await createPack('Favorite race');
  const account = await createAccount();

  const results = await Promise.all([favorite(account, pack._id), favorite(account, pack._id)]);
  for (const result of results) {
    assert.equal(result.failure, null);
    assert.equal(result.res.statusCode, null, 'a good toggle answers, it does not fail');
    assert.equal(typeof result.res.body.saved, 'boolean');
  }

  const stored = await (await getAccountConnection()).db
    .collection('accounts')
    .findOne({ username: account.username });
  const entries = (stored.savedPacks || []).filter((id) => String(id) === String(pack._id));
  assert.ok(entries.length <= 1, `the list must hold the pack once, found ${entries.length}`);
  assert.equal(await countPackFavorites(pack._id), entries.length);
});
