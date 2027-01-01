// Clerk sign-in and Stripe Checkout tests.
//
// Real MongoDB is used for accounts and orders. Stripe and Clerk's Backend API
// are replaced by local HTTP mock servers, so these tests do not need live keys.
// Clerk session tokens are signed with a fresh RSA key that the mock JWKS serves.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const mongoose = require('mongoose');

const DEFAULT_URI = 'mongodb://127.0.0.1:27017/sakura_clerk_stripe_test';
const parsed = new URL(process.env.TEST_MONGODB_URI || DEFAULT_URI);
let database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
if (!database) {
  database = 'sakura_clerk_stripe_test';
  parsed.pathname = `/${database}`;
}
if (!/test/i.test(database)) throw new Error(`The test database name must contain "test", got "${database}".`);

process.env.MONGODB_URI = parsed.toString();
process.env.ACCOUNTINFO_DB_NAME = 'accountInfo_clerk_stripe_test';
process.env.ACCOUNT_SESSION_SECRET = 'clerk-stripe-test-secret-0123456789abcdef';
process.env.ADMIN_SESSION_SECRET = 'clerk-stripe-admin-secret-0123456789abcdef';
process.env.ADMIN_USERNAMES = 'admin';
process.env.FEATURE_PAID_RANKS = '1';
process.env.PAYMENTS_PROVIDER = 'stripe';
process.env.STRIPE_SECRET_KEY = 'sk_test_mock';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_mock';
process.env.CLERK_SECRET_KEY = 'sk_test_mock';
process.env.CLERK_PUBLISHABLE_KEY = `pk_test_${Buffer.from('clerk.example.test$').toString('base64')}`;
process.env.CLERK_FRONTEND_API = 'clerk.example.test';
process.env.CLERK_ISSUER = 'https://clerk.example.test';
process.env.NODE_ENV = 'test';

const {
  getAccountConnection,
  getAccountCollection,
} = require('../src/services/accountStore');
const {
  getAccountById,
  registerAccount,
} = require('../src/services/accountService');
const {
  authenticateClerkSessionToken,
  clerkPublicConfig,
  frontendApiFromPublishableKey,
  normalizeClerkProfile,
  resetClerkCacheForTests,
  verifyClerkSessionToken,
} = require('../src/services/clerkAuth');
const orderService = require('../src/services/rankCheckout');
const { getPaymentProvider, paidRanksCheckoutEnabled } = require('../src/services/payments');
const stripeProvider = require('../src/services/payments/stripeProvider');
const apiRouter = require('../routes/api');

function routeHandler(router, path, method) {
  const layer = router.stack.find((entry) => entry.route && entry.route.path === path && entry.route.methods[method.toLowerCase()]);
  if (!layer) throw new Error(`${path} is not registered on the router.`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

const clerkRoute = routeHandler(apiRouter, '/account/clerk', 'post');
const authConfigRoute = routeHandler(apiRouter, '/auth/config', 'get');

function createResponse() {
  const res = { statusCode: 200, body: null, headers: {} };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (payload) => { res.body = payload; return res; };
  res.setHeader = (name, value) => { res.headers[String(name).toLowerCase()] = value; return res; };
  res.set = () => res;
  res.send = (payload) => { res.body = payload; return res; };
  res.get = () => undefined;
  return res;
}

async function callRoute(handler, { body = {}, params = {}, query = {} } = {}) {
  const res = createResponse();
  const req = { headers: {}, body, params, query, ip: '127.0.0.1', get: res.get };
  let failure = null;
  await handler(req, res, (error) => { failure = error; });
  return { res, failure };
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function jsonResponse(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function freshAccount(account) {
  return getAccountById(account._id);
}

let stripeServer;
let stripeBase;
let stripeCalls;
let clerkServer;
let clerkBase;
let clerkUserMap;
let clerkPrivateKey;
let clerkJwk;
let savedEnv;

test.before(async () => {
  savedEnv = { ...process.env };
  const connection = await getAccountConnection();
  await connection.dropDatabase();

  stripeCalls = { checkout: [], refunds: [], payments: [] };
  stripeServer = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const form = new URLSearchParams(raw);
    if (req.method === 'POST' && req.url === '/v1/checkout/sessions') {
      stripeCalls.checkout.push({ auth: req.headers.authorization, form: Object.fromEntries(form.entries()) });
      return jsonResponse(res, 200, { id: 'cs_test_123', url: 'https://checkout.stripe.test/c/pay/cs_test_123', amount_total: 400, currency: 'usd' });
    }
    if (req.method === 'POST' && req.url === '/v1/refunds') {
      stripeCalls.refunds.push({ auth: req.headers.authorization, form: Object.fromEntries(form.entries()) });
      return jsonResponse(res, 200, { id: 're_test_123', status: 'succeeded' });
    }
    if (req.method === 'GET' && req.url.startsWith('/v1/payment_intents/')) {
      stripeCalls.payments.push(req.url);
      return jsonResponse(res, 200, { id: 'pi_test_123', amount: 400, currency: 'usd', status: 'succeeded' });
    }
    return jsonResponse(res, 404, { error: { message: 'not found' } });
  });
  stripeBase = await listen(stripeServer);
  process.env.STRIPE_API_BASE = `http://127.0.0.1:${stripeBase}`;

  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  clerkPrivateKey = pair.privateKey;
  clerkJwk = { ...pair.publicKey.export({ format: 'jwk' }), kid: 'key_test_1', alg: 'RS256', use: 'sig' };
  clerkUserMap = {
    user_test_1: {
      id: 'user_test_1',
      username: 'clerkuser',
      first_name: 'Clerk',
      last_name: 'User',
      primary_email_address_id: 'email_1',
      email_addresses: [
        { id: 'email_1', email_address: 'clerkuser@example.com', verification: { status: 'verified' } },
      ],
    },
    user_link_1: {
      id: 'user_link_1',
      username: '',
      first_name: 'Linked',
      last_name: 'Person',
      primary_email_address_id: 'email_1',
      email_addresses: [
        { id: 'email_1', email_address: 'local@example.com', verification: { status: 'verified' } },
      ],
    },
    user_unverified: {
      id: 'user_unverified',
      username: 'nope',
      primary_email_address_id: 'email_1',
      email_addresses: [
        { id: 'email_1', email_address: 'nope@example.com', verification: { status: 'unverified' } },
      ],
    },
  };
  clerkServer = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/jwks') {
      return jsonResponse(res, 200, { keys: [clerkJwk] });
    }
    if (req.method === 'GET' && req.url.startsWith('/v1/users/')) {
      if (req.headers.authorization !== 'Bearer sk_test_mock') return jsonResponse(res, 401, { error: 'bad key' });
      const id = decodeURIComponent(req.url.split('/').pop());
      const user = clerkUserMap[id];
      return user ? jsonResponse(res, 200, user) : jsonResponse(res, 404, { error: 'not found' });
    }
    return jsonResponse(res, 404, { error: 'not found' });
  });
  clerkBase = await listen(clerkServer);
  process.env.CLERK_JWKS_URL = `http://127.0.0.1:${clerkBase}/jwks`;
  process.env.CLERK_API_BASE_URL = `http://127.0.0.1:${clerkBase}`;
  resetClerkCacheForTests();
});

test.after(async () => {
  await new Promise((resolve) => stripeServer.close(resolve));
  await new Promise((resolve) => clerkServer.close(resolve));
  await (await getAccountConnection()).dropDatabase();
  await mongoose.disconnect();
  await (await getAccountConnection()).close();
  process.env = savedEnv;
});

let accountSequence = 0;
async function createAccount(label = 'cs') {
  accountSequence += 1;
  const username = `${label}${accountSequence}${Math.random().toString(36).slice(2, 6)}`;
  return registerAccount({ username, email: `${username}@example.com`, password: 'password123' });
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function signClerkToken(payload, { kid = 'key_test_1', privateKey = clerkPrivateKey } = {}) {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const body = base64url(JSON.stringify(payload));
  const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey).toString('base64url');
  return `${header}.${body}.${signature}`;
}

function clerkClaims(sub, overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return { iss: 'https://clerk.example.test', sub, sid: 'sess_test', iat: now - 10, nbf: now - 10, exp: now + 300, ...overrides };
}

function stripeSignature(raw, timestamp = Math.floor(Date.now() / 1000), secret = 'whsec_test_mock') {
  const sig = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

test('Stripe is selected and its checkout, webhook and refunds work end to end', async () => {
  assert.equal(getPaymentProvider().name, 'stripe');
  assert.equal(paidRanksCheckoutEnabled(), true);

  const account = await createAccount('stripe');
  const started = await orderService.createRankCheckout({ accountId: account._id, rank: 'vip' });
  assert.equal(started.checkoutUrl, 'https://checkout.stripe.test/c/pay/cs_test_123');
  const order = started.order;
  assert.equal(order.status, 'pending_payment');
  assert.equal(order.provider, 'stripe');
  assert.equal(order.providerRef, 'cs_test_123');
  assert.equal(order.amountMinor, 400);

  const call = stripeCalls.checkout.at(-1);
  assert.equal(call.auth, 'Bearer sk_test_mock');
  assert.equal(call.form.mode, 'payment');
  assert.equal(call.form['line_items[0][price_data][unit_amount]'], '400');
  assert.equal(call.form['line_items[0][price_data][currency]'], 'usd');
  assert.equal(call.form['metadata[orderId]'], String(order._id));
  assert.equal(call.form.client_reference_id, String(order._id));
  assert.match(call.form.success_url, new RegExp(`/shop/success\\?order=${order._id}$`));

  const event = {
    id: 'evt_stripe_paid_1',
    type: 'checkout.session.completed',
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: 'cs_test_123',
        object: 'checkout.session',
        payment_status: 'paid',
        amount_total: 400,
        currency: 'usd',
        payment_intent: 'pi_test_123',
        client_reference_id: String(order._id),
        metadata: { orderId: String(order._id) },
      },
    },
  };
  const rawPaid = Buffer.from(JSON.stringify(event), 'utf8');
  const signed = stripeSignature(rawPaid);
  const paid = await orderService.processPaymentWebhook(rawPaid, { 'stripe-signature': signed });
  assert.equal(paid.received, true);
  const paidOrder = await orderService.getOrderById(order._id);
  assert.equal(paidOrder.status, 'paid');
  assert.equal(paidOrder.providerPaymentId, 'pi_test_123');
  const upgraded = await freshAccount(account);
  assert.equal(upgraded.rankId, 'vip');
  assert.equal(upgraded.rankSource, 'checkout');
  assert.equal(upgraded.rankOrderId, String(order._id));

  const duplicate = await orderService.processPaymentWebhook(rawPaid, { 'stripe-signature': signed });
  assert.equal(duplicate.duplicate, true);
  assert.equal((await freshAccount(account)).rankId, 'vip');

  // A wrong signature and an old timestamp are refused before any update.
  await assert.rejects(
    () => orderService.processPaymentWebhook(rawPaid, { 'stripe-signature': 't=1,v1=deadbeef' }),
    (error) => error.status === 401,
  );
  const oldStamp = Math.floor(Date.now() / 1000) - 600;
  await assert.rejects(
    () => orderService.processPaymentWebhook(rawPaid, { 'stripe-signature': stripeSignature(rawPaid, oldStamp) }),
    (error) => error.status === 401,
  );

  // A paid Checkout Session marked unpaid is ignored until the async event.
  const unpaid = {
    id: 'evt_stripe_unpaid_1',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_unpaid', object: 'checkout.session', payment_status: 'unpaid', amount_total: 400, currency: 'usd' } },
  };
  const unpaidRaw = Buffer.from(JSON.stringify(unpaid), 'utf8');
  const ignored = await orderService.processPaymentWebhook(unpaidRaw, { 'stripe-signature': stripeSignature(unpaidRaw) });
  assert.equal(ignored.ignored, 'unsupported_event');

  const refunded = await orderService.refundRankOrder(order._id, 'admin');
  assert.equal(refunded.status, 'refunded');
  assert.equal(refunded.refundId, 're_test_123');
  const refundCall = stripeCalls.refunds.at(-1);
  assert.equal(refundCall.auth, 'Bearer sk_test_mock');
  assert.equal(refundCall.form.payment_intent, 'pi_test_123');
  assert.equal(refundCall.form.amount, '400');
  const afterRefund = await freshAccount(account);
  assert.equal(afterRefund.rankId, 'member');
  assert.equal(afterRefund.rankOrderId, '');

  const payment = await stripeProvider.getPayment('pi_test_123');
  assert.equal(payment.amountMinor, 400);
  assert.equal(payment.currency, 'USD');
  assert.equal(payment.status, 'succeeded');
});

test('Stripe provider stops when its keys are missing and fake is refused in production', () => {
  const saved = { provider: process.env.PAYMENTS_PROVIDER, secret: process.env.STRIPE_SECRET_KEY, webhook: process.env.STRIPE_WEBHOOK_SECRET, nodeEnv: process.env.NODE_ENV };
  try {
    process.env.PAYMENTS_PROVIDER = 'stripe';
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    assert.throws(() => getPaymentProvider(), (error) => error.status === 503 && error.code === 'payments_unavailable');
    assert.equal(paidRanksCheckoutEnabled(), false);

    process.env.PAYMENTS_PROVIDER = 'fake';
    process.env.NODE_ENV = 'production';
    assert.throws(() => getPaymentProvider(), (error) => error.status === 503 && /production/.test(error.message));
  } finally {
    process.env.PAYMENTS_PROVIDER = saved.provider;
    process.env.STRIPE_SECRET_KEY = saved.secret;
    process.env.STRIPE_WEBHOOK_SECRET = saved.webhook;
    process.env.NODE_ENV = saved.nodeEnv;
  }
});

test('Clerk session tokens are verified with RS256 and the JWKS keys', async () => {
  assert.equal(frontendApiFromPublishableKey(process.env.CLERK_PUBLISHABLE_KEY), 'clerk.example.test');
  assert.equal(clerkPublicConfig().clerkEnabled, true);
  assert.equal(clerkPublicConfig().frontendApi, 'clerk.example.test');

  const token = signClerkToken(clerkClaims('user_test_1'));
  const claims = await verifyClerkSessionToken(token);
  assert.equal(claims.sub, 'user_test_1');

  const expired = signClerkToken(clerkClaims('user_test_1', { exp: Math.floor(Date.now() / 1000) - 5 }));
  await assert.rejects(() => verifyClerkSessionToken(expired), (error) => error.status === 401);

  const wrongIssuer = signClerkToken(clerkClaims('user_test_1', { iss: 'https://other.example.test' }));
  await assert.rejects(() => verifyClerkSessionToken(wrongIssuer), (error) => error.status === 401);

  const otherKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const badSignature = signClerkToken(clerkClaims('user_test_1'), { privateKey: otherKey });
  await assert.rejects(() => verifyClerkSessionToken(badSignature), (error) => error.status === 401);

  const ambiguous = signClerkToken(clerkClaims('user_test_1'), { kid: 'missing_key' });
  await assert.rejects(() => verifyClerkSessionToken(ambiguous), (error) => error.status === 401);

  const profile = normalizeClerkProfile({
    id: 'user_x',
    username: 'Bad Name!',
    first_name: 'Ada',
    last_name: 'Lovelace',
    primary_email_address_id: 'a',
    email_addresses: [
      { id: 'a', email_address: 'unverified@example.com', verification: { status: 'unverified' } },
      { id: 'b', email_address: 'verified@example.com', verification: { status: 'verified' } },
    ],
  });
  assert.equal(profile.email, 'verified@example.com');
  assert.equal(profile.emailVerified, true);
  assert.equal(profile.username, '');
  assert.equal(profile.displayName, 'Ada Lovelace');
  assert.equal(profile.clerkUserId, 'user_x');
});

test('POST /api/account/clerk creates, links and signs in accounts', async () => {
  const config = await callRoute(authConfigRoute);
  assert.equal(config.res.statusCode, 200);
  assert.equal(config.res.body.clerkEnabled, true);
  assert.equal(config.res.body.publishableKey, process.env.CLERK_PUBLISHABLE_KEY);

  // First sign-in creates a Sakura account and sets the Sakura session cookie.
  const token = signClerkToken(clerkClaims('user_test_1'));
  const first = await callRoute(clerkRoute, { body: { token } });
  assert.equal(first.failure, null);
  assert.equal(first.res.statusCode, 200);
  assert.equal(first.res.body.authenticated, true);
  assert.equal(first.res.body.account.username, 'clerkuser');
  assert.equal(first.res.body.account.email, 'clerkuser@example.com');
  assert.match(String(first.res.headers['set-cookie']), /^sakura_account_session=/);

  const same = await callRoute(clerkRoute, { body: { token } });
  assert.equal(same.res.statusCode, 200);
  assert.equal(same.res.body.account.username, 'clerkuser');
  const accounts = await getAccountCollection();
  assert.equal(await accounts.countDocuments({ clerkUserId: 'user_test_1' }), 1);

  // An existing password account with the same verified email is linked, not copied.
  const local = await registerAccount({ username: 'localuser', email: 'local@example.com', password: 'password123' });
  const linked = await callRoute(clerkRoute, { body: { token: signClerkToken(clerkClaims('user_link_1')) } });
  assert.equal(linked.res.statusCode, 200);
  assert.equal(linked.res.body.account.username, 'localuser');
  assert.equal(String(linked.res.body.account._id), String(local._id));
  assert.equal((await accounts.findOne({ username: 'localuser' })).clerkUserId, 'user_link_1');

  // An unverified Clerk email is refused.
  const unverified = await callRoute(clerkRoute, { body: { token: signClerkToken(clerkClaims('user_unverified')) } });
  assert.equal(unverified.res.statusCode, 403);
  assert.match(unverified.res.body.error, /Verify your email/);

  // Invalid and missing tokens are refused.
  const invalid = await callRoute(clerkRoute, { body: { token: 'not-a-token' } });
  assert.equal(invalid.res.statusCode, 401);
  const missing = await callRoute(clerkRoute, { body: {} });
  assert.equal(missing.res.statusCode, 400);

  // A username already taken by a different email gets a numeric suffix.
  await createAccountWithUsername('takenname');
  clerkUserMap.user_collision = {
    id: 'user_collision',
    username: 'takenname',
    primary_email_address_id: 'e1',
    email_addresses: [{ id: 'e1', email_address: 'taken-other@example.com', verification: { status: 'verified' } }],
  };
  const collision = await callRoute(clerkRoute, { body: { token: signClerkToken(clerkClaims('user_collision')) } });
  assert.equal(collision.res.statusCode, 200);
  assert.notEqual(collision.res.body.account.username, 'takenname');
  assert.match(collision.res.body.account.username, /^takenname\d{4}$/);
  assert.equal(collision.res.body.account.email, 'taken-other@example.com');
});

async function createAccountWithUsername(username) {
  return registerAccount({ username, email: `${username}@example.com`, password: 'password123' });
}
