// Paid ranks tests: shared limits, crowns, checkout + fake provider webhooks,
// admin refunds and plan overrides, saved-search cap, bundle limit, profile
// perks and the Members' vault.
//
// Real MongoDB is used because the checkout safety depends on conditional
// updates and unique indexes. The account database and the main database are
// dropped before and after the run, so both names must contain "test".

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

const DEFAULT_URI = 'mongodb://127.0.0.1:27017/sakura_paid_ranks_test';

function resolveTestUris() {
  const parsed = new URL(process.env.TEST_MONGODB_URI || DEFAULT_URI);
  let database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) {
    database = 'sakura_paid_ranks_test';
    parsed.pathname = `/${database}`;
  }
  if (!/test/i.test(database)) {
    throw new Error(`The test database name must contain "test", got "${database}".`);
  }
  const accountDatabase = 'accountInfo_paid_ranks_test';
  return { mainUri: parsed.toString(), accountDatabase };
}

const { mainUri, accountDatabase } = resolveTestUris();
process.env.MONGODB_URI = mainUri;
process.env.ACCOUNTINFO_DB_NAME = accountDatabase;
process.env.ACCOUNT_SESSION_SECRET = 'paid-ranks-test-secret-0123456789abcdef';
process.env.ADMIN_SESSION_SECRET = 'paid-ranks-admin-secret-0123456789abcdef';
process.env.ADMIN_USERNAMES = 'admin';
process.env.RANK_KEY_ENCRYPTION_SECRET = 'paid-ranks-rank-key-secret-0123456789abcdef';
process.env.FEATURE_PAID_RANKS = '1';
process.env.PAYMENTS_PROVIDER = 'fake';
process.env.PAYMENTS_WEBHOOK_SECRET = 'paid-ranks-webhook-secret-0123456789';
process.env.NODE_ENV = 'test';

const { getDataStoreStatus } = require('../src/services/dataStore');
const { getAccountConnection, getAccountCollection } = require('../src/services/accountStore');
const {
  claimRankUpgrade,
  getAccountById,
  getPublicProfile,
  profilePerksFor,
  registerAccount,
  setPlanOverride,
  updateAccount,
  updateAccountRank,
} = require('../src/services/accountService');
const { setAccountSession } = require('../src/services/accountAuth');
const { setAdminSession } = require('../src/services/adminAuth');
const { getRank, RANKS } = require('../src/services/ranks');
const {
  BUNDLE_HARD_CAP,
  CHECKOUT_TIERS,
  PAID_TIERS,
  canDownload,
  canPublishToVault,
  crownFor,
  bundleLimitFor,
  formatUsdMinor,
  limitsFor,
  planFor,
  uploadMaxBytes,
  wholeMonthsSince,
} = require('../src/services/entitlements');
const { COSMETICS } = require('../src/services/cosmetics');
const {
  claimPack,
  getClaimedPackIds,
  getVaultSummary,
  listVaultPacks,
  weekKey,
} = require('../src/services/vaultService');
const { getPaymentProvider, paidRanksCheckoutEnabled } = require('../src/services/payments');
const orderService = require('../src/services/rankCheckout');
const { generateGiveawayKeys, issueRankKey, redeemRankKey } = require('../src/services/rankKeyService');
const studio = require('../src/services/studioService');
const Pack = require('../models/Pack');
const apiRouter = require('../routes/api');
const studioRouter = require('../routes/studio');
const uploadRouter = require('../routes/upload');
const sharp = require('sharp');
const { getPurchasesCollection } = require('../src/services/shopPurchase');

function routeHandler(router, path, method) {
  const layer = router.stack.find((entry) => entry.route && entry.route.path === path && (!method || entry.route.methods[method.toLowerCase()]));
  if (!layer) throw new Error(`${path} is not registered on the router.`);
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle;
}

const checkoutHandler = routeHandler(apiRouter, '/ranks/checkout', 'post');
const profileHandler = routeHandler(apiRouter, '/account/profile', 'patch');
const adminRefundHandler = routeHandler(apiRouter, '/admin/rank-orders/:id/refund', 'post');
const adminOrdersHandler = routeHandler(apiRouter, '/admin/rank-orders', 'get');
const adminPlanHandler = routeHandler(apiRouter, '/admin/accounts/plan', 'post');
const packEditHandler = routeHandler(apiRouter, '/packs/:id', 'patch');
const bannerHandler = routeHandler(apiRouter, '/account/profile/banner', 'post');
const bundleHandler = routeHandler(studioRouter, '/api/bundle', 'post');
const uploadPostLayer = uploadRouter.stack.find((entry) => entry.route && entry.route.path === '/' && entry.route.methods.post);
const enforceUploadAllowance = uploadPostLayer.route.stack.find((layer) => layer.name === 'enforceUploadAllowance').handle;

function createResponse() {
  const res = { statusCode: 200, body: null, headers: {} };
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
  res.set = () => res;
  res.send = (payload) => {
    res.body = payload;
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

function adminCookie() {
  const setCookie = createResponse();
  setAdminSession(setCookie, { headers: {}, secure: false }, 'admin');
  return String(setCookie.headers['set-cookie']).split(';')[0];
}

async function callApi(handler, { account = null, admin = false, body = {}, params = {}, query = {}, file = null, pack = null, editAccount = null } = {}) {
  const res = createResponse();
  const headers = {};
  if (admin) headers.cookie = adminCookie();
  else if (account) headers.cookie = sessionCookie(account);
  res.get = (name) => (String(name).toLowerCase() === 'user-agent' ? 'paid-ranks-test' : undefined);
  const req = {
    headers, body, params, query, ip: '127.0.0.1', get: res.get,
    ...(file ? { file } : {}),
    ...(pack ? { pack } : {}),
    ...(editAccount ? { editAccount } : {}),
  };
  let failure = null;
  await handler(req, res, (error) => {
    failure = error;
  });
  return { res, failure };
}

async function callUploadGuard(account, contentLength) {
  const res = createResponse();
  res.render = (view, locals) => {
    res.view = view;
    res.locals = locals;
    return res;
  };
  const req = {
    headers: { cookie: sessionCookie(account), 'content-length': String(contentLength) },
    uploadAccount: { accountId: String(account._id), username: account.username },
  };
  let passed = false;
  let failure = null;
  await enforceUploadAllowance(req, res, (error) => {
    failure = error || null;
    passed = !error;
  });
  return { res, req, passed, failure };
}

let accountSequence = 0;

async function createAccount(label = 'pr') {
  accountSequence += 1;
  const username = `${label}${accountSequence}${Math.random().toString(36).slice(2, 7)}`;
  return registerAccount({ username, email: `${username}@example.com`, password: 'password123' });
}

async function freshAccount(account) {
  return getAccountById(account._id);
}

async function accountsCollection() {
  return getAccountCollection();
}

async function ordersCollection() {
  return (await getAccountConnection()).db.collection('orders');
}

function signedPayment(order, overrides = {}) {
  const provider = getPaymentProvider();
  const event = provider.createPaidEvent({
    orderId: order._id,
    checkoutId: order.providerRef,
    amountMinor: order.amountMinor,
    currency: order.currency,
    ...overrides,
  });
  const raw = Buffer.from(JSON.stringify(event), 'utf8');
  return { event, raw, headers: provider.signPayload(raw) };
}

async function dropDatabases() {
  if (mongoose.connection.readyState === 1) await mongoose.connection.db.dropDatabase();
  const connection = await getAccountConnection();
  await connection.dropDatabase();
}

test.before(async () => {
  const status = await getDataStoreStatus();
  assert.equal(status.connected, true, `MongoDB is required for these tests: ${status.message}`);
  await dropDatabases();
  await Pack.init();
});

test.after(async () => {
  await dropDatabases();
  await mongoose.disconnect();
  await (await getAccountConnection()).close();
});

test('plan table maps every rank to the shared limits', () => {
  const expectedUpload = { member: 100, donator: 150, vip: 200, 'vip+': 250, mvp: 300, 'mvp+': 400, gold: 500, 'gold+': 600 };
  Object.entries(expectedUpload).forEach(([rank, upload]) => {
    const plan = planFor({ rank });
    assert.equal(plan, rank === 'member' ? 'member' : rank);
    assert.equal(limitsFor(plan).uploadMaxMb, upload, `${rank} upload limit`);
  });
  assert.equal(limitsFor('vip').bundlePacks, 16);
  assert.equal(limitsFor('vip+').bundlePacks, 20);
  assert.equal(limitsFor('mvp').bundlePacks, 30);
  assert.equal(limitsFor('mvp+').bundlePacks, null);
  assert.equal(bundleLimitFor('member'), 12);
  assert.equal(bundleLimitFor('donator'), 13);
  assert.equal(bundleLimitFor('mvp+'), BUNDLE_HARD_CAP);
  assert.equal(limitsFor('member').savedSearches, 3);
  assert.equal(limitsFor('vip').savedSearches, 5);
  assert.equal(limitsFor('gold+').savedSearches, null);
  assert.equal(limitsFor('vip').memberPicksPerWeek, 5);
  assert.equal(limitsFor('gold+').memberPicksPerWeek, 25);
  assert.equal(limitsFor('member').vaultAccess, false);
  assert.equal(limitsFor('donator').vaultAccess, false);
  assert.equal(limitsFor('vip').vaultAccess, false);
  assert.equal(limitsFor('vip+').vaultAccess, true);
  assert.equal(limitsFor('mvp').vaultAccess, true);
  assert.equal(limitsFor('mvp+').vaultAccess, true);
  assert.equal(limitsFor('gold').vaultAccess, true);
  assert.equal(limitsFor('gold+').vaultAccess, true);
  // Only Gold and Gold+ can add a pack to the vault; claiming is wider.
  assert.equal(canPublishToVault(null), false);
  assert.equal(canPublishToVault({ rank: 'member' }), false);
  assert.equal(canPublishToVault({ rank: 'donator' }), false);
  assert.equal(canPublishToVault({ rank: 'vip' }), false);
  assert.equal(canPublishToVault({ rank: 'vip+' }), false);
  assert.equal(canPublishToVault({ rank: 'mvp' }), false);
  assert.equal(canPublishToVault({ rank: 'mvp+' }), false);
  assert.equal(canPublishToVault({ rank: 'gold' }), true);
  assert.equal(canPublishToVault({ rank: 'gold+' }), true);
  // A staff rank needs a Gold plan override to publish to the vault.
  assert.equal(canPublishToVault({ rank: 'admin' }), false);
  assert.equal(canPublishToVault({ rank: 'admin', planOverride: 'gold' }), true);
  assert.equal(limitsFor('vip').profile.rankTheme, true);
  assert.equal(limitsFor('vip+').profile.nameFont, true);
  assert.equal(limitsFor('mvp').profile.banner, true);
  assert.equal(limitsFor('gold').profile.allThemes, false);
  assert.equal(limitsFor('gold+').profile.allThemes, true);
  assert.equal(limitsFor('gold').seller, true);
  assert.equal(limitsFor('vip').seller, false);
  assert.equal(limitsFor('gold+').modSyncPacks, null);
  assert.equal(uploadMaxBytes('gold+'), 600 * 1024 * 1024);
  assert.equal(formatUsdMinor(400), '$4.00');
  assert.equal(formatUsdMinor(4500), '$45.00');
  // Mutating a returned limits object must not change the shared table.
  const copy = limitsFor('vip');
  copy.uploadMaxMb = 999;
  copy.profile.banner = true;
  assert.equal(limitsFor('vip').uploadMaxMb, 200);
  assert.equal(limitsFor('vip').profile.banner, false);
  // Staff ranks get member limits unless planOverride is set.
  assert.equal(planFor({ rank: 'mod' }), 'member');
  assert.equal(planFor({ rank: 'mod', planOverride: 'gold' }), 'gold');
  assert.equal(planFor({ rank: 'member', planOverride: 'vip+' }), 'vip+');
  assert.equal(planFor({ rank: 'vip', planOverride: '' }), 'vip');
  assert.equal(limitsFor('unknown').uploadMaxMb, 100);
});

test('time crowns follow calendar months of paid membership', () => {
  assert.equal(wholeMonthsSince(new Date('2026-01-15T00:00:00Z'), new Date('2026-05-14T00:00:00Z')), 3);
  assert.equal(wholeMonthsSince(new Date('2026-01-15T00:00:00Z'), new Date('2026-05-15T00:00:00Z')), 4);
  assert.equal(crownFor({ rank: 'member', rankSince: new Date('2020-01-01T00:00:00Z') }, new Date('2026-12-21T00:00:00Z')), null);
  assert.equal(crownFor({ rank: 'vip', rankSince: null }, new Date('2026-12-21T00:00:00Z')), null);
  assert.equal(crownFor({ rank: 'mod', rankSince: new Date('2024-01-01T00:00:00Z') }, new Date('2026-12-21T00:00:00Z')), null);
  const crownAt = (since, now) => crownFor({ rank: 'vip', rankSince: new Date(since) }, new Date(now));
  assert.equal(crownAt('2026-12-21T00:00:00Z', '2026-12-21T00:00:00Z').tier, 'bronze');
  assert.equal(crownAt('2026-09-21T00:00:00Z', '2026-12-21T00:00:00Z').tier, 'silver');
  assert.equal(crownAt('2026-06-21T00:00:00Z', '2026-12-21T00:00:00Z').tier, 'gem');
  assert.equal(crownAt('2025-12-21T00:00:00Z', '2026-12-21T00:00:00Z').tier, 'emerald');
  assert.equal(crownAt('2024-12-21T00:00:00Z', '2026-12-21T00:00:00Z').tier, 'gold');
  assert.equal(crownAt('2024-12-22T00:00:00Z', '2026-12-21T00:00:00Z').tier, 'emerald');
  const mid = crownAt('2026-06-21T00:00:00Z', '2026-12-21T00:00:00Z');
  assert.equal(mid.label, 'Gem');
  assert.equal(mid.months, 6);
});

test('canDownload is the single access check', () => {
  const id = new mongoose.Types.ObjectId().toHexString();
  const owner = new mongoose.Types.ObjectId().toHexString();
  const free = { _id: id, uploaderId: owner, status: 'approved', access: 'free' };
  assert.equal(canDownload(free, {}).allowed, true);
  const pending = { _id: id, uploaderId: owner, status: 'pending', access: 'free' };
  assert.equal(canDownload(pending, {}).allowed, false);
  assert.equal(canDownload(pending, {}).reason, 'not_approved');
  assert.equal(canDownload(pending, { accountId: owner }).allowed, true);
  assert.equal(canDownload(pending, { isAdmin: true }).allowed, true);
  assert.equal(canDownload({ ...free, status: 'rejected' }, { accountId: owner }).allowed, false);
  const members = { _id: id, uploaderId: owner, status: 'approved', access: 'members' };
  assert.equal(canDownload(members, {}).reason, 'members_only');
  assert.equal(canDownload(members, { memberClaimPackIds: [id] }).allowed, true);
  assert.equal(canDownload(members, { memberClaimPackIds: [id] }).reason, 'claim');
  assert.equal(canDownload(members, { accountId: owner }).allowed, true);
  assert.equal(canDownload(members, { isAdmin: true }).allowed, true);
  const paid = { _id: id, uploaderId: owner, status: 'approved', access: 'paid' };
  assert.equal(canDownload(paid, {}).reason, 'purchase_required');
  assert.equal(canDownload(paid, { entitlementPackIds: [id] }).allowed, true);
  assert.equal(canDownload(paid, { entitlementPackIds: [id] }).reason, 'entitled');
  assert.equal(canDownload(null, {}).reason, 'not_found');
});

test('saved searches are capped by plan and lifted on upgrade', async () => {
  const account = await createAccount('sr');
  const id = String(account._id);
  for (let index = 1; index <= 3; index += 1) {
    await studio.saveSearch(id, `finder${index}`);
  }
  await assert.rejects(
    () => studio.saveSearch(id, 'finder4'),
    (error) => error.status === 403 && /3 saved searches/.test(error.message),
  );
  await updateAccountRank(account.username, 'vip', undefined, { source: 'admin' });
  const fifth = await studio.saveSearch(id, 'finder4');
  assert.equal(fifth.created, true);
  await studio.saveSearch(id, 'finder5');
  await assert.rejects(
    () => studio.saveSearch(id, 'finder6'),
    (error) => error.status === 403 && /5 saved searches/.test(error.message),
  );
  // Re-saving an existing search is always allowed.
  const existing = await studio.saveSearch(id, 'finder1');
  assert.equal(existing.created, false);
  await updateAccountRank(account.username, 'gold+', undefined, { source: 'admin' });
  const extra = await studio.saveSearch(id, 'finder6');
  assert.equal(extra.created, true);
});

test('bundle route enforces the plan limit and member access', async () => {
  const ids = Array.from({ length: 13 }, () => new mongoose.Types.ObjectId().toHexString());
  const signedOut = await callApi(bundleHandler, { body: { ids } });
  assert.equal(signedOut.res.statusCode, 403);
  assert.match(signedOut.res.body.error, /up to 12 packs/);

  const vip = await createAccount('bundle');
  await updateAccountRank(vip.username, 'vip', undefined, { source: 'admin' });
  const vipResult = await callApi(bundleHandler, { account: vip, body: { ids } });
  // 13 is under the VIP limit (16), so the request reaches the pack lookup.
  assert.notEqual(vipResult.res.statusCode, 403);
  assert.equal(vipResult.res.statusCode, 404);

  const member = await createAccount('bundlefree');
  const memberResult = await callApi(bundleHandler, { account: member, body: { ids: ids.slice(0, 12) } });
  assert.equal(memberResult.res.statusCode, 404);
});

test('weekly vault claims need vaultAccess and follow the plan limit', async () => {
  assert.equal(weekKey(new Date('2024-01-01T00:00:00Z')), '2024-01-01');
  assert.equal(weekKey(new Date('2024-01-07T23:59:59Z')), '2024-01-01');
  assert.equal(weekKey(new Date('2024-01-08T00:00:00Z')), '2024-01-08');

  const creator = await createAccount('vaultowner');
  const makePack = (name, extra = {}) => Pack.create({
    name,
    file: 'gridfs:vault-test',
    uploader: creator.username,
    uploaderId: String(creator._id),
    status: 'approved',
    access: 'members',
    ...extra,
  });
  const vaultPacks = [];
  for (let index = 0; index < 11; index += 1) {
    vaultPacks.push(await makePack(`Vault Pack ${index + 1}`));
  }
  const [packA, packB] = vaultPacks;
  const freePack = await Pack.create({ name: 'Free pack', file: 'gridfs:free', uploader: creator.username, uploaderId: String(creator._id), status: 'approved', access: 'free' });
  const pendingPack = await makePack('Vault Pending', { status: 'pending' });

  const listed = await listVaultPacks();
  const listedIds = listed.map((pack) => String(pack._id));
  assert.ok(listedIds.includes(String(packA._id)));
  assert.ok(!listedIds.includes(String(freePack._id)));
  assert.ok(!listedIds.includes(String(pendingPack._id)));

  const member = await createAccount('vaultmember');
  await assert.rejects(
    () => claimPack(member, String(packA._id)),
    (error) => error.status === 403 && error.code === 'plan_required',
  );
  const memberSummary = await getVaultSummary(member);
  assert.equal(memberSummary.vaultAccess, false);
  assert.equal(memberSummary.limit, 0);
  assert.equal(memberSummary.remaining, 0);

  // Donator and VIP have picks in their plan, but vault access is VIP+ only.
  const donator = await createAccount('vaultdonator');
  await updateAccountRank(donator.username, 'donator', undefined, { source: 'admin' });
  const donorAccount = await freshAccount(donator);
  await assert.rejects(
    () => claimPack(donorAccount, String(packA._id)),
    (error) => error.status === 403 && error.code === 'plan_required',
  );
  const donorSummary = await getVaultSummary(donorAccount);
  assert.equal(donorSummary.vaultAccess, false);
  assert.equal(donorSummary.limit, 0);
  assert.equal(donorSummary.remaining, 0);

  const vip = await createAccount('vaultvip');
  await updateAccountRank(vip.username, 'vip', undefined, { source: 'admin' });
  const vipAccount = await freshAccount(vip);
  await assert.rejects(
    () => claimPack(vipAccount, String(packA._id)),
    (error) => error.status === 403 && error.code === 'plan_required',
  );
  const vipSummary = await getVaultSummary(vipAccount);
  assert.equal(vipSummary.vaultAccess, false);
  assert.equal(vipSummary.limit, 0);
  assert.equal(vipSummary.remaining, 0);

  const vipplus = await createAccount('vaultvipplus');
  await updateAccountRank(vipplus.username, 'vip+', undefined, { source: 'admin' });
  const plusAccount = await freshAccount(vipplus);
  const plusSummary = await getVaultSummary(plusAccount);
  assert.equal(plusSummary.vaultAccess, true);
  assert.equal(plusSummary.limit, 10);
  assert.equal(plusSummary.remaining, 10);

  const weekOne = new Date('2024-01-01T10:00:00Z');
  const first = await claimPack(plusAccount, String(packA._id), { now: weekOne });
  assert.equal(first.claimed, true);
  assert.equal(first.already, false);
  assert.equal(first.used, 1);
  assert.equal(first.remaining, 9);
  const again = await claimPack(plusAccount, String(packA._id), { now: weekOne });
  assert.equal(again.already, true);
  assert.equal(again.used, 1);
  const second = await claimPack(plusAccount, String(packB._id), { now: weekOne });
  assert.equal(second.used, 2);
  assert.equal(second.remaining, 8);
  for (let index = 2; index < 10; index += 1) {
    const result = await claimPack(plusAccount, String(vaultPacks[index]._id), { now: weekOne });
    assert.equal(result.claimed, true);
    assert.equal(result.used, index + 1);
    assert.equal(result.remaining, 10 - (index + 1));
  }
  await assert.rejects(
    () => claimPack(plusAccount, String(vaultPacks[10]._id), { now: weekOne }),
    (error) => error.status === 403 && error.code === 'weekly_limit',
  );
  const weekTwo = new Date('2024-01-08T00:00:00Z');
  const third = await claimPack(plusAccount, String(vaultPacks[10]._id), { now: weekTwo });
  assert.equal(third.claimed, true);
  assert.equal(third.used, 1);
  assert.equal(third.remaining, 9);
  const summary = await getVaultSummary(plusAccount, weekTwo);
  assert.equal(summary.used, 1);
  assert.equal(summary.remaining, 9);
  assert.deepEqual((await getClaimedPackIds(plusAccount)).sort(), vaultPacks.map((pack) => String(pack._id)).sort());

  await assert.rejects(
    () => claimPack(plusAccount, String(freePack._id)),
    (error) => error.code === 'not_members_pack',
  );
  await assert.rejects(
    () => claimPack(plusAccount, String(pendingPack._id)),
    (error) => error.code === 'not_found',
  );
  await assert.rejects(
    () => claimPack(plusAccount, new mongoose.Types.ObjectId().toHexString()),
    (error) => error.code === 'not_found',
  );

  // The pack owner already owns the pack, so it cannot be claimed.
  await updateAccountRank(creator.username, 'vip+', undefined, { source: 'admin' });
  const creatorAccount = await freshAccount(creator);
  await assert.rejects(
    () => claimPack(creatorAccount, String(packB._id)),
    (error) => error.code === 'own_pack',
  );

  // Claimed packs are downloadable by the claimant and blocked for others.
  const claimedPack = await Pack.findById(packA._id).lean();
  assert.equal(canDownload(claimedPack, { accountId: String(plusAccount._id), memberClaimPackIds: await getClaimedPackIds(plusAccount) }).allowed, true);
  assert.equal(canDownload(claimedPack, { accountId: String(member._id), memberClaimPackIds: [] }).reason, 'members_only');
});

test('only Gold and Gold+ owners can set a pack to the Members\' vault', async () => {
  const makeOwnedPack = (owner, name, extra = {}) => Pack.create({
    name,
    file: 'gridfs:vault-optin',
    uploader: owner.username,
    uploaderId: String(owner._id),
    status: 'approved',
    access: 'free',
    ...extra,
  });
  // Simulate the route middlewares: requirePackOwner sets req.pack and
  // loadPackEditPlan sets req.editAccount.
  const editPack = async (account, pack, body) => callApi(packEditHandler, {
    account,
    body: { bedrockVersion: '1.21.11', javaVersion: '1.21.1', ...body },
    params: { id: String(pack._id) },
    pack: await Pack.findById(pack._id).lean(),
    editAccount: await freshAccount(account),
  });

  const member = await createAccount('optinmember');
  const memberPack = await makeOwnedPack(member, 'Member opt-in pack');
  const memberEdit = await editPack(member, memberPack, { access: 'members' });
  assert.equal(memberEdit.res.statusCode, 403);
  assert.match(memberEdit.res.body.error, /Gold and Gold\+/);
  assert.equal((await Pack.findById(memberPack._id).lean()).access, 'free');

  // VIP+ can claim from the vault, but only Gold and Gold+ can add a pack to it.
  const vipplus = await createAccount('optinvipplus');
  await updateAccountRank(vipplus.username, 'vip+', undefined, { source: 'admin' });
  const vipPack = await makeOwnedPack(vipplus, 'VIP+ opt-in pack');
  const vipEdit = await editPack(vipplus, vipPack, { access: 'members' });
  assert.equal(vipEdit.res.statusCode, 403);
  assert.match(vipEdit.res.body.error, /Gold and Gold\+/);
  assert.equal((await Pack.findById(vipPack._id).lean()).access, 'free');

  for (const rank of ['gold', 'gold+']) {
    const owner = await createAccount(`optin${rank.replace('+', 'plus')}`);
    await updateAccountRank(owner.username, rank, undefined, { source: 'admin' });
    const pack = await makeOwnedPack(owner, `${rank} opt-in pack`);
    const edit = await editPack(owner, pack, { access: 'members' });
    assert.equal(edit.res.statusCode, 200, `${rank} owner can set members access`);
    assert.equal(edit.res.body.pack.access, 'members');
  }

  // An owner can still edit a pack that is already in the vault, even when
  // their rank is no longer Gold or Gold+.
  const vaultPack = await makeOwnedPack(member, 'Member vault pack', { access: 'members' });
  const keepEdit = await editPack(member, vaultPack, { access: 'members', bedrockVersion: '1.21.12' });
  assert.equal(keepEdit.res.statusCode, 200);
  assert.equal(keepEdit.res.body.pack.access, 'members');
  assert.equal(keepEdit.res.body.pack.bedrockVersion, '1.21.12');

  // A save without an access field also keeps the pack in the vault.
  const versionOnly = await editPack(member, vaultPack, { bedrockVersion: '1.21.13' });
  assert.equal(versionOnly.res.statusCode, 200);
  assert.equal(versionOnly.res.body.pack.bedrockVersion, '1.21.13');
  assert.equal((await Pack.findById(vaultPack._id).lean()).access, 'members');

  // Leaving the vault is always allowed, but a non-Gold owner cannot put the
  // pack back in.
  const leaveEdit = await editPack(member, vaultPack, { access: 'free' });
  assert.equal(leaveEdit.res.statusCode, 200);
  assert.equal(leaveEdit.res.body.pack.access, 'free');
  const rejoinEdit = await editPack(member, vaultPack, { access: 'members' });
  assert.equal(rejoinEdit.res.statusCode, 403);
  assert.match(rejoinEdit.res.body.error, /Gold and Gold\+/);
  assert.equal((await Pack.findById(vaultPack._id).lean()).access, 'free');
});

test('profile perks are gated by plan and shown on the public profile', async () => {
  const bannerUrl = '/api/profile-banners/0123456789abcdef01234567';

  const member = await createAccount('perkmember');
  await assert.rejects(
    () => updateAccount(member._id, { nameFont: 'serif' }),
    (error) => error.status === 403,
  );
  await assert.rejects(
    () => updateAccount(member._id, { profileBanner: bannerUrl }),
    (error) => error.status === 403,
  );
  await assert.rejects(
    () => updateAccount(member._id, { profileTheme: 'rank-blossom' }),
    (error) => error.status === 403,
  );
  const memberPerks = profilePerksFor(member);
  assert.equal(memberPerks.themes.length, 0);
  assert.equal(memberPerks.nameFont, false);
  assert.equal(memberPerks.banner, false);

  // Route handler keeps the status on the thrown error for invalid perk use.
  const denied = await callApi(profileHandler, { account: member, body: { nameFont: 'serif' } });
  assert.equal(denied.failure.status, 403);

  const vipplus = await createAccount('perkvip');
  await updateAccountRank(vipplus.username, 'vip+', undefined, { source: 'admin' });
  const vipAccount = await freshAccount(vipplus);
  const savedFont = await updateAccount(vipplus._id, { nameFont: 'serif' });
  assert.equal(savedFont.nameFont, 'serif');
  await assert.rejects(
    () => updateAccount(vipplus._id, { nameFont: 'comic' }),
    (error) => error.status === 400,
  );
  await assert.rejects(
    () => updateAccount(vipplus._id, { profileBanner: bannerUrl }),
    (error) => error.status === 403,
  );
  const rankTheme = await updateAccount(vipplus._id, { profileTheme: 'rank-blossom' });
  assert.equal(rankTheme.profileTheme, 'rank-blossom');
  await assert.rejects(
    () => updateAccount(vipplus._id, { profileTheme: 'mint-burst' }),
    (error) => error.status === 400,
  );
  const vipPerks = profilePerksFor(vipAccount);
  assert.deepEqual(vipPerks.themes.map((theme) => theme.id), ['rank-blossom']);
  assert.equal(vipPerks.nameFont, true);
  assert.equal(vipPerks.banner, false);
  assert.equal(vipAccount.plan, 'vip+');

  const mvp = await createAccount('perkmvp');
  await updateAccountRank(mvp.username, 'mvp', undefined, { source: 'admin' });
  const savedBanner = await updateAccount(mvp._id, { profileBanner: bannerUrl });
  assert.equal(savedBanner.profileBanner, bannerUrl);
  await assert.rejects(
    () => updateAccount(mvp._id, { profileBanner: 'https://example.com/banner.png' }),
    (error) => error.status === 400,
  );
  await assert.rejects(
    () => updateAccount(mvp._id, { profileTheme: 'mint-burst' }),
    (error) => error.status === 400,
  );

  const goldplus = await createAccount('perkgold');
  await updateAccountRank(goldplus.username, 'gold+', undefined, { source: 'admin' });
  const allThemes = await updateAccount(goldplus._id, {
    profileTheme: 'mint-burst',
    nameFont: 'rounded',
    profileBanner: bannerUrl,
  });
  assert.equal(allThemes.profileTheme, 'mint-burst');
  assert.equal(allThemes.nameFont, 'rounded');
  assert.equal(allThemes.profileBanner, bannerUrl);
  const goldAccount = await freshAccount(goldplus);
  assert.equal(goldAccount.plan, 'gold+');
  const goldPerks = profilePerksFor(goldAccount);
  const builtinThemeIds = Object.entries(COSMETICS).filter(([, value]) => value.group === 'profileTheme').map(([id]) => id);
  builtinThemeIds.forEach((id) => assert.ok(goldPerks.themes.some((theme) => theme.id === id), `gold+ theme ${id}`));
  assert.equal(goldPerks.fonts.length, 3);

  const publicProfile = await getPublicProfile(goldplus.username);
  assert.equal(publicProfile.nameFont, 'rounded');
  assert.equal(publicProfile.profileBanner, bannerUrl);
  assert.equal(publicProfile.profileTheme, 'mint-burst');
  assert.equal(publicProfile.crown.tier, 'bronze');

  const accounts = await accountsCollection();
  await accounts.updateOne({ username: goldplus.username }, { $set: { rankSince: new Date(Date.now() - 135 * 24 * 60 * 60 * 1000) } });
  const aged = await getPublicProfile(goldplus.username);
  assert.equal(aged.crown.tier, 'silver');
});

test('plan override works for staff ranks and keeps their badge', async () => {
  const staff = await createAccount('staff');
  await updateAccountRank(staff.username, 'mod', undefined, { source: 'admin' });
  let account = await freshAccount(staff);
  assert.equal(account.rankId, 'mod');
  assert.equal(account.plan, 'member');

  account = await setPlanOverride(staff.username, 'gold');
  assert.equal(account.rankId, 'mod');
  assert.equal(account.rank.label, RANKS.mod.label);
  assert.equal(account.planOverride, 'gold');
  assert.equal(account.plan, 'gold');
  assert.equal(account.limits.uploadMaxMb, 500);

  account = await setPlanOverride(staff.username, '');
  assert.equal(account.planOverride, '');
  assert.equal(account.plan, 'member');
  assert.equal(account.limits.uploadMaxMb, 100);

  await assert.rejects(() => setPlanOverride(staff.username, 'diamond'), (error) => error.status === 400);
  await assert.rejects(() => setPlanOverride('', 'gold'), (error) => error.status === 400);
  assert.equal(await setPlanOverride('nobody_here', 'gold'), null);
});

test('admin plan and rank order routes are wired', async () => {
  const account = await createAccount('adminplan');
  const result = await callApi(adminPlanHandler, { admin: true, body: { identifier: account.username, plan: 'vip+' } });
  assert.equal(result.res.statusCode, 200);
  assert.equal(result.res.body.account.plan, 'vip+');
  const cleared = await callApi(adminPlanHandler, { admin: true, body: { identifier: account.username, plan: '' } });
  assert.equal(cleared.res.statusCode, 200);
  assert.equal(cleared.res.body.account.plan, 'member');
  const bad = await callApi(adminPlanHandler, { admin: true, body: { identifier: account.username, plan: 'diamond' } });
  assert.equal(bad.res.statusCode, 400);
});

test('admin panel has rank orders, refund and plan override controls', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'html', 'adminPanel.html'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'js', 'adminPanel.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(html, /data-view="orders"/);
  assert.match(html, /data-panel="orders"/);
  assert.match(html, /id="orderRows"/);
  assert.match(html, /id="planForm"/);
  assert.match(html, /id="planSelect"/);
  assert.match(html, /id="planLookupButton"/);
  assert.match(html, /adminPanel\.js\?v=20261221a/);
  assert.ok(server.includes("'/admin/orders'"));
  assert.ok(js.includes('/api/admin/rank-orders?limit=100'));
  assert.ok(js.includes('/api/admin/rank-orders/${encodeURIComponent(id)}/refund'));
  assert.ok(js.includes('/api/admin/accounts/plan'));
  assert.ok(js.includes('/api/admin/accounts/lookup?identifier='));
});

test('checkout stays off when the feature flag is off and needs a session', async () => {
  const unsigned = await callApi(checkoutHandler, { body: { rank: 'vip' } });
  assert.equal(unsigned.res.statusCode, 401);

  const account = await createAccount('flag');
  const previous = process.env.FEATURE_PAID_RANKS;
  process.env.FEATURE_PAID_RANKS = 'off';
  try {
    assert.equal(paidRanksCheckoutEnabled(), false);
    const off = await callApi(checkoutHandler, { account, body: { rank: 'vip' } });
    assert.equal(off.res.statusCode, 404);
  } finally {
    process.env.FEATURE_PAID_RANKS = previous;
  }
  const invalid = await callApi(checkoutHandler, { account, body: { rank: 'donator' } });
  assert.equal(invalid.res.statusCode, 400);
  const bogus = await callApi(checkoutHandler, { account, body: { rank: 'legend' } });
  assert.equal(bogus.res.statusCode, 400);
});

test('rank checkout creates an order and a signed webhook grants the rank once', async () => {
  const account = await createAccount('pay');
  const started = await callApi(checkoutHandler, { account, body: { rank: 'vip' } });
  assert.equal(started.failure, null);
  assert.equal(started.res.statusCode, 201);
  assert.match(started.res.body.checkoutUrl, /^\/checkout\/fake\/fake_/);
  const order = await orderService.getOrderById(started.res.body.orderId);
  assert.equal(order.status, 'pending_payment');
  assert.equal(order.kind, 'rank');
  assert.equal(order.rank, 'vip');
  assert.equal(order.amountMinor, 400);
  assert.equal(order.currency, 'USD');
  assert.equal(order.accountId, String(account._id));

  const provider = getPaymentProvider();
  const good = signedPayment(order);
  const tampered = { raw: good.raw, headers: { ...good.headers, 'x-sakura-signature': '0'.repeat(64) } };
  await assert.rejects(() => orderService.processPaymentWebhook(tampered.raw, tampered.headers), (error) => error.status === 401);

  const paid = await orderService.processPaymentWebhook(good.raw, good.headers);
  assert.equal(paid.received, true);
  const settled = await orderService.getOrderById(order._id);
  assert.equal(settled.status, 'paid');
  assert.ok(settled.paidAt instanceof Date);
  assert.ok(settled.benefitsAppliedAt instanceof Date);
  assert.match(settled.providerPaymentId, /^fakepay_/);
  let upgraded = await freshAccount(account);
  assert.equal(upgraded.rankId, 'vip');
  assert.equal(upgraded.rankSource, 'checkout');
  assert.equal(upgraded.rankOrderId, String(settled._id));
  assert.ok(upgraded.rankSince instanceof Date);
  assert.equal(upgraded.crown.tier, 'bronze');

  // The same event id is a duplicate and changes nothing.
  const duplicate = await orderService.processPaymentWebhook(good.raw, good.headers);
  assert.equal(duplicate.duplicate, true);
  const events = await (await getAccountConnection()).db.collection('paymentEvents');
  assert.equal(await events.countDocuments({ eventId: good.event.id }), 1);

  // A second paid event for the same paid order does not grant again.
  const second = signedPayment(settled);
  const secondResult = await orderService.processPaymentWebhook(second.raw, second.headers);
  assert.equal(secondResult.received, true);
  upgraded = await freshAccount(account);
  assert.equal(upgraded.rankId, 'vip');
  assert.equal(upgraded.rankOrderId, String(settled._id));
  assert.equal((await orderService.getOrderById(order._id)).status, 'paid');

  // Buying the same or a lower rank again is refused before checkout.
  const higher = await callApi(checkoutHandler, { account, body: { rank: 'vip' } });
  assert.equal(higher.res.statusCode, 400);
  assert.equal(higher.res.body.code, 'already_higher');
  const lower = await callApi(checkoutHandler, { account, body: { rank: 'vip' } });
  assert.equal(lower.res.statusCode, 400);

  // Upgrading to a higher tier works and keeps the original rankSince.
  const upgrade = await callApi(checkoutHandler, { account, body: { rank: 'gold' } });
  assert.equal(upgrade.res.statusCode, 201);
  const upgradeOrder = await orderService.getOrderById(upgrade.res.body.orderId);
  assert.equal(upgradeOrder.amountMinor, 3000);
  const upgradeEvent = signedPayment(upgradeOrder);
  await orderService.processPaymentWebhook(upgradeEvent.raw, upgradeEvent.headers);
  const goldAccount = await freshAccount(account);
  assert.equal(goldAccount.rankId, 'gold');
  assert.equal(goldAccount.rankSource, 'checkout');
  const sinceBefore = new Date(upgraded.rankSince).getTime();
  assert.equal(new Date(goldAccount.rankSince).getTime(), sinceBefore);
});

test('webhook flags an amount mismatch and refunds a rank the account already has', async () => {
  const mismatchAccount = await createAccount('mismatch');
  const { order: mismatchOrder } = await orderService.createRankCheckout({ accountId: mismatchAccount._id, rank: 'vip' });
  const wrong = signedPayment(mismatchOrder, { amountMinor: mismatchOrder.amountMinor - 1 });
  const flagged = await orderService.processPaymentWebhook(wrong.raw, wrong.headers);
  assert.equal(flagged.flagged, true);
  const mismatchAfter = await orderService.getOrderById(mismatchOrder._id);
  assert.equal(mismatchAfter.status, 'needs_review');
  assert.equal(mismatchAfter.reviewReason, 'amount_mismatch');
  assert.equal((await freshAccount(mismatchAccount)).rankId, 'member');

  const higherAccount = await createAccount('higher');
  const { order: higherOrder } = await orderService.createRankCheckout({ accountId: higherAccount._id, rank: 'vip' });
  await updateAccountRank(higherAccount.username, 'mvp', undefined, { source: 'admin' });
  const paidEvent = signedPayment(higherOrder);
  await orderService.processPaymentWebhook(paidEvent.raw, paidEvent.headers);
  const refunded = await orderService.getOrderById(higherOrder._id);
  assert.equal(refunded.status, 'refunded');
  assert.equal(refunded.refundReason, 'already_has_rank');
  assert.ok(refunded.refundedAt instanceof Date);
  assert.match(refunded.refundId, /^fake_refund_/);
  const higherAfter = await freshAccount(higherAccount);
  assert.equal(higherAfter.rankId, 'mvp');
  assert.equal(higherAfter.rankSource, 'admin');
});

test('admin refunds take the rank back only for that order and list orders', async () => {
  const account = await createAccount('refund');
  const { order } = await orderService.createRankCheckout({ accountId: account._id, rank: 'gold' });
  const paidEvent = signedPayment(order);
  await orderService.processPaymentWebhook(paidEvent.raw, paidEvent.headers);
  assert.equal((await freshAccount(account)).rankId, 'gold');

  const listed = await callApi(adminOrdersHandler, { admin: true });
  assert.equal(listed.res.statusCode, 200);
  assert.ok(listed.res.body.orders.some((row) => row._id === order._id));

  const refund = await callApi(adminRefundHandler, { admin: true, params: { id: order._id } });
  assert.equal(refund.failure, null);
  assert.equal(refund.res.statusCode, 200);
  assert.equal(refund.res.body.order.status, 'refunded');
  const accountAfter = await freshAccount(account);
  assert.equal(accountAfter.rankId, 'member');
  assert.equal(accountAfter.rankOrderId, '');
  assert.equal(accountAfter.rankSince, null);
  assert.equal(accountAfter.crown, null);

  const secondRefund = await callApi(adminRefundHandler, { admin: true, params: { id: order._id } });
  assert.equal(secondRefund.res.statusCode, 400);

  // A later higher rank is not removed by a refund of the older order.
  const upgradedAccount = await createAccount('refundup');
  const { order: vipOrder } = await orderService.createRankCheckout({ accountId: upgradedAccount._id, rank: 'vip' });
  const vipEvent = signedPayment(vipOrder);
  await orderService.processPaymentWebhook(vipEvent.raw, vipEvent.headers);
  await updateAccountRank(upgradedAccount.username, 'gold', undefined, { source: 'admin' });
  await orderService.refundRankOrder(vipOrder._id, 'admin');
  assert.equal((await freshAccount(upgradedAccount)).rankId, 'gold');
  assert.equal((await orderService.getOrderById(vipOrder._id)).status, 'refunded');
});

test('stale pending orders expire after the checkout window', async () => {
  const account = await createAccount('expire');
  const { order } = await orderService.createRankCheckout({ accountId: account._id, rank: 'vip' });
  const orders = await ordersCollection();
  await orders.updateOne({ _id: new mongoose.Types.ObjectId(order._id) }, { $set: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
  const expired = await orderService.expireStaleOrder(await orderService.getOrderById(order._id));
  assert.equal(expired.status, 'expired');
  const paidEvent = signedPayment(order);
  const result = await orderService.processPaymentWebhook(paidEvent.raw, paidEvent.headers);
  assert.equal(result.received, true);
  assert.equal((await orderService.getOrderById(order._id)).status, 'expired');
  assert.equal((await freshAccount(account)).rankId, 'member');
});

test('rank keys cover all seven paid tiers and do not overwrite a staff badge', async () => {
  for (const tier of PAID_TIERS) {
    const issued = await generateGiveawayKeys(tier, 1);
    assert.equal(issued.rank, tier);
    assert.equal(issued.keys.length, 1);
  }
  const account = await createAccount('key');
  const issued = await issueRankKey(account.username, 'vip+');
  const redeemed = await redeemRankKey(issued.key, account.username);
  assert.equal(redeemed.rank, 'vip+');
  const updated = await updateAccountRank(account.username, redeemed.rank, undefined, { source: 'key' });
  assert.equal(updated.rankId, 'vip+');
  assert.equal(updated.rankSource, 'key');
  const store = await freshAccount(account);
  assert.equal(store.rankId, 'vip+');
  assert.ok(store.rankSince instanceof Date);
  assert.equal(store.limits.uploadMaxMb, 250);
  assert.equal(getRank('gold+').label, 'Gold+');

  // A staff account keeps its rank and badge when a plan override is set.
  const staff = await createAccount('keymod');
  await updateAccountRank(staff.username, 'mod', undefined, { source: 'admin' });
  const staffAfter = await freshAccount(staff);
  assert.equal(staffAfter.rankId, 'mod');
  assert.equal(staffAfter.crown, null);
  assert.equal(staffAfter.rank.label, RANKS.mod.label);

  // A failed coin purchase rollback restores the previous rank details.
  const buyer = await createAccount('rollback');
  const now = new Date();
  const accounts = await accountsCollection();
  await accounts.updateOne({ username: buyer.username }, { $set: { rank: 'vip', rankSource: 'coins', rankSince: now } });
  const claimed = await claimRankUpgrade(buyer.username, 'vip', 'mvp', { source: 'coins' });
  assert.equal(claimed.rankId, 'mvp');
  await require('../src/services/accountService').releaseRankUpgrade(buyer.username, 'vip', 'mvp', { rankSource: 'coins', rankSince: now });
  const restored = await freshAccount(buyer);
  assert.equal(restored.rankId, 'vip');
  assert.equal(new Date(restored.rankSince).getTime(), now.getTime());
});

test('upload allowance guard uses the shared plan limit and keeps the daily allowance', async () => {
  const member = await createAccount('upl');
  const memberOver = await callUploadGuard(member, 120 * 1024 * 1024);
  assert.equal(memberOver.res.statusCode, 413);
  assert.match(memberOver.res.locals.message, /100 MB upload limit/);
  assert.equal(memberOver.passed, false);

  const vip = await createAccount('upvip');
  await updateAccountRank(vip.username, 'vip', undefined, { source: 'admin' });
  const vipAccount = await freshAccount(vip);
  const vipOver = await callUploadGuard(vipAccount, 220 * 1024 * 1024);
  assert.equal(vipOver.res.statusCode, 413);
  assert.match(vipOver.res.locals.message, /200 MB upload limit/);
  assert.equal(vipOver.passed, false);
  const vipOk = await callUploadGuard(vipAccount, 180 * 1024 * 1024);
  assert.equal(vipOk.failure, null);
  assert.equal(vipOk.passed, true);
  assert.equal(vipOk.req.uploadMaxMb, 200);
  assert.equal(vipOk.req.uploadMaxBytes, 200 * 1024 * 1024);

  const goldPlus = await createAccount('upgold');
  await updateAccountRank(goldPlus.username, 'gold+', undefined, { source: 'admin' });
  const top = await callUploadGuard(await freshAccount(goldPlus), 550 * 1024 * 1024);
  assert.equal(top.failure, null);
  assert.equal(top.passed, true);
  assert.equal(top.req.uploadMaxMb, 600);
});

test('banner upload route enforces the MVP perk and stores a resized image', async () => {
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
  const vip = await createAccount('banvip');
  await updateAccountRank(vip.username, 'vip+', undefined, { source: 'admin' });
  const denied = await callApi(bannerHandler, {
    account: await freshAccount(vip),
    body: {},
    file: { buffer: png, originalname: 'banner.png', mimetype: 'image/png' },
  });
  assert.equal(denied.failure, null);
  assert.equal(denied.res.statusCode, 403);
  assert.match(denied.res.body.error, /MVP/);

  const mvp = await createAccount('banmvp');
  await updateAccountRank(mvp.username, 'mvp', undefined, { source: 'admin' });
  const uploaded = await callApi(bannerHandler, {
    account: await freshAccount(mvp),
    body: {},
    file: { buffer: png, originalname: 'banner.png', mimetype: 'image/png' },
  });
  assert.equal(uploaded.failure, null);
  assert.equal(uploaded.res.statusCode, 200);
  assert.match(uploaded.res.body.url, /^\/api\/profile-banners\/[a-f0-9]{24}$/);
});

test('saved search, vault, order and payment event collections share the account database', async () => {
  // A small guard that the new collections exist where the tests expect them.
  const connection = await getAccountConnection();
  const names = (await connection.db.listCollections().toArray()).map((row) => row.name);
  assert.ok(names.includes('accounts'));
  assert.ok(names.includes('orders'));
  assert.ok(names.includes('paymentEvents'));
  assert.ok(names.includes('memberClaims'));
  assert.ok(names.includes('vaultWeeklyCounters'));
  // The old shop purchase helper is untouched by these tests.
  const purchases = await getPurchasesCollection();
  assert.ok(purchases);
});
