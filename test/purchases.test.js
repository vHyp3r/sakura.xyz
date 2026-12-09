// Regression tests for the coin purchases: the rank upgrade in
// POST /api/ranks/purchase and the cosmetic items in POST /api/shop/purchase.
//
// The tests call the real route handlers (the same functions Express runs) and
// use a real MongoDB, because the safety of a purchase depends on atomic
// updates and unique indexes. Nothing here talks to Firebase.
//
// The database names must contain "test": the tests drop them before and after
// the run, so a wrong MONGODB_URI cannot touch real data.

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const DEFAULT_URI = 'mongodb://127.0.0.1:27017/sakura_rank_test';

function resolveTestUris() {
  const parsed = new URL(process.env.TEST_MONGODB_URI || DEFAULT_URI);
  let database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) {
    database = 'sakura_rank_test';
    parsed.pathname = `/${database}`;
  }
  if (!/test/i.test(database)) {
    throw new Error(`The test database name must contain "test", got "${database}".`);
  }

  const accountDatabase = 'accountInfo_rank_test';
  if (!/test/i.test(accountDatabase)) {
    throw new Error(`The test account database name must contain "test", got "${accountDatabase}".`);
  }

  return {
    balanceUri: parsed.toString(),
    accountDatabase,
  };
}

const { balanceUri, accountDatabase } = resolveTestUris();
process.env.MONGODB_URI = balanceUri;
process.env.ACCOUNTINFO_DB_NAME = accountDatabase;
process.env.ACCOUNT_SESSION_SECRET = 'rank-purchase-test-secret-0123456789abcdef';
process.env.RANK_KEY_ENCRYPTION_SECRET = 'rank-key-test-secret-0123456789abcdefghij';

const { getDataStoreStatus } = require('../src/services/dataStore');
const { getAccountConnection } = require('../src/services/accountStore');
const { registerAccount } = require('../src/services/accountService');
const { setAccountSession } = require('../src/services/accountAuth');
const { listRankKeys } = require('../src/services/rankKeyService');
const { getPurchasesCollection, hasPurchase, listPurchases } = require('../src/services/shopPurchase');
const { getBuiltinItems } = require('../src/services/shopCatalog');
const { createShopItem } = require('../src/services/shopCatalogService');
const router = require('../routes/api');

// Express runs [authLimiter, handler]; the handler is the logic under test, so
// the tests skip the rate limiter and the HTTP layer.
function routeHandler(path) {
  const layer = router.stack.find((entry) => entry.route && entry.route.path === path);
  if (!layer) throw new Error(`${path} is not registered on the API router.`);
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle;
}

const purchaseHandler = routeHandler('/ranks/purchase');
const shopHandler = routeHandler('/shop/purchase');
const purchasesHandler = routeHandler('/shop/purchases');
const profileHandler = routeHandler('/account/profile');

const PRICES = { vip: 2500, mvp: 5000 };

function balances() {
  return mongoose.connection.db.collection('userBalances');
}

function accounts() {
  return getAccountConnection().then((connection) => connection.db.collection('accounts'));
}

let accountSequence = 0;

async function createAccount(startingBalance) {
  accountSequence += 1;
  const username = `rt${accountSequence}${Math.random().toString(36).slice(2, 8)}`;
  const account = await registerAccount({
    username,
    email: `${username}@example.com`,
    password: 'password123',
  });
  await balances().updateOne(
    { username },
    { $set: { username, balance: startingBalance, updatedAt: new Date() } },
    { upsert: true }
  );
  return account;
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
  const setCookie = createResponse();
  setAccountSession(setCookie, { headers: {}, secure: false }, account);
  return String(setCookie.headers['set-cookie']).split(';')[0];
}

// Runs one handler call and reports both the response and any error that was
// passed to next(), which the real app turns into a 500.
async function callApi(handler, account, body) {
  const res = createResponse();
  const req = {
    headers: { cookie: sessionCookie(account) },
    body,
    ip: '127.0.0.1',
  };
  let failure = null;
  await handler(req, res, (error) => {
    failure = error;
  });
  return { res, failure };
}

async function buyRank(account, rank) {
  const { res, failure } = await callApi(purchaseHandler, account, { rank });
  if (failure) throw failure;
  return res;
}

async function buyShopItem(account, itemId) {
  return callApi(shopHandler, account, { itemId });
}

async function balanceOf(username) {
  const record = await balances().findOne({ username });
  return record ? record.balance : null;
}

async function pendingOf(username) {
  const record = await balances().findOne({ username });
  return record && record.pendingRank ? record.pendingRank : null;
}

async function rankOf(username) {
  const record = await accounts().then((collection) => collection.findOne({ username }));
  return record ? record.rank : null;
}

// Copies the state a crash leaves behind: the coins are gone and the marker is
// still there, but the request never finished.
async function simulateCrashAfterCharge(username, rank) {
  await balances().updateOne(
    { username },
    {
      $inc: { balance: -PRICES[rank] },
      $set: {
        pendingRank: rank,
        pendingRankPrice: PRICES[rank],
        pendingRankAt: new Date(),
        updatedAt: new Date(),
      },
    }
  );
}

async function simulateCrashAfterRank(username, rank) {
  await simulateCrashAfterCharge(username, rank);
  await accounts().then((collection) => collection.updateOne(
    { username },
    { $set: { rank, updatedAt: new Date() } }
  ));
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

test('two clicks at once charge the coins once', async () => {
  const account = await createAccount(5000);

  const results = await Promise.all([buyRank(account, 'vip'), buyRank(account, 'vip')]);
  const codes = results.map((res) => res.statusCode);
  const wins = results.filter((res) => res.statusCode === 201);

  assert.equal(wins.length, 1, `exactly one click must win, got ${codes.join(', ')}`);
  for (const loser of results.filter((res) => res.statusCode !== 201)) {
    assert.ok([400, 409].includes(loser.statusCode), `a losing click must not fail with ${loser.statusCode}`);
    assert.ok(loser.body && loser.body.error, 'a losing click must explain why');
  }

  assert.equal(wins[0].body.balance, 2500);
  assert.equal(wins[0].body.rankId, 'vip');
  assert.equal(await balanceOf(account.username), 2500);
  assert.equal(await rankOf(account.username), 'vip');
  assert.equal(await pendingOf(account.username), null);

  const keys = await listRankKeys(account.username);
  assert.equal(keys.length, 1, 'one purchase must issue one key');
  assert.equal(keys[0].status, 'redeemed');
});

test('a crash after the charge gives the coins back before charging again', async () => {
  const account = await createAccount(5000);
  await simulateCrashAfterCharge(account.username, 'vip');
  assert.equal(await balanceOf(account.username), 2500);

  const res = await buyRank(account, 'vip');

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.rankId, 'vip');
  // 2500 after the crashed charge, +2500 from the refund, -2500 for the new charge.
  assert.equal(await balanceOf(account.username), 2500);
  assert.equal(await rankOf(account.username), 'vip');
  assert.equal(await pendingOf(account.username), null);

  const keys = await listRankKeys(account.username);
  assert.equal(keys.length, 1);
  assert.equal(keys[0].status, 'redeemed');
});

test('a crash after the rank keeps the charge and clears the marker', async () => {
  const account = await createAccount(5000);
  await simulateCrashAfterRank(account.username, 'vip');
  assert.equal(await rankOf(account.username), 'vip');

  const res = await buyRank(account, 'vip');

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /already have/i);
  // The rank is held, so the coins stay spent and no second purchase is made.
  assert.equal(await balanceOf(account.username), 2500);
  assert.equal(await rankOf(account.username), 'vip');
  assert.equal(await pendingOf(account.username), null);

  const keys = await listRankKeys(account.username);
  assert.equal(keys.length, 0, 'settling a finished purchase must not issue a key');
});

test('too few coins buys nothing and leaves no marker', async () => {
  const account = await createAccount(1200);

  const res = await buyRank(account, 'mvp');

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /not have enough/i);
  assert.equal(await balanceOf(account.username), 1200);
  assert.equal(await rankOf(account.username), 'member');
  assert.equal(await pendingOf(account.username), null);
  assert.equal((await listRankKeys(account.username)).length, 0);
});

test('an admin item without a cosmetic id reaches the locker and can be equipped', async () => {
  const account = await createAccount(5000);
  const item = await createShopItem({
    name: 'Cherry Frame',
    type: 'Avatar cosmetics',
    period: 'permanent',
    price: 100,
    icon: '🌸',
  });
  const itemId = `catalog-${item.id}`;

  const bought = await callApi(shopHandler, account, { itemId });
  assert.equal(bought.failure, null);
  assert.equal(bought.res.body.success, true, 'the purchase must succeed');
  assert.equal(await balanceOf(account.username), 4900);

  // A purchase written before cosmetic ids were automatic has none stored.
  await (await getPurchasesCollection()).updateOne(
    { username: account.username, itemId },
    { $set: { cosmeticId: null } }
  );

  const locker = await callApi(purchasesHandler, account, {});
  assert.equal(locker.failure, null);
  const entry = (locker.res.body.items || []).find((row) => row.itemId === itemId);
  assert.ok(entry, 'the bought item must be listed in the locker');
  assert.equal(entry.name, 'Cherry Frame');
  assert.ok(entry.cosmetic, 'the bought item must be described as a cosmetic');
  assert.equal(entry.cosmetic.group, 'avatarCosmetic');

  const equipped = await callApi(profileHandler, account, { equippedCosmetic: entry.cosmetic.id });
  assert.equal(equipped.failure, null);
  assert.ok(equipped.res.body.account, 'the equip request must answer with the account');
  assert.equal(equipped.res.body.account.equippedCosmetic, entry.cosmetic.id);
});

test('a failed purchase record gives the coins back and owns nothing', async () => {
  const account = await createAccount(5000);
  const item = getBuiltinItems().find((entry) => (
    entry && entry.id && !entry.rank && !entry.donation && Number.isFinite(entry.price) && entry.price > 0
  ));
  assert.ok(item, 'the shop must contain at least one item sold for coins');

  // Make the write fail the way a database problem would: the collection
  // rejects every document, so recordPurchase throws after the charge.
  await getPurchasesCollection();
  const connection = await getAccountConnection();
  try {
    await connection.db.command({
      collMod: 'userPurchases',
      validator: { $jsonSchema: { bsonType: 'object', required: ['__blocked_write__'] } },
      validationLevel: 'strict',
    });

    const { res, failure } = await buyShopItem(account, item.id);

    assert.ok(failure, 'the failed record must be reported as an error, not a success');
    assert.equal(res.statusCode, null, 'no success response may be written');
    assert.equal(await balanceOf(account.username), 5000, 'the charge must be undone');
    assert.equal(await hasPurchase(account.username, item.id), false, 'no item may be owned');
    assert.equal((await listPurchases(account.username)).length, 0, 'no purchase may be stored');
  } finally {
    await connection.db.command({
      collMod: 'userPurchases',
      validator: {},
      validationLevel: 'off',
    }).catch(() => {});
  }
});
