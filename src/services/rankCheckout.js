// Paid rank checkout and payment webhooks.
//
// Orders and payment event rows live in the account database. MongoDB here is a
// standalone server, so there are no multi-document transactions: each step is
// an idempotent conditional update, and a webhook event row is removed when
// processing fails so the provider can send it again.

const mongoose = require('mongoose');
const { getAccountConnection } = require('./accountStore');
const { getAccountById, grantCheckoutRank, revokeRankForOrder } = require('./accountService');
const {
  CHECKOUT_TIERS,
  CURRENCY,
  RANK_ORDER,
  RANK_PRICES_USD_MINOR,
  isCheckoutTier,
} = require('./entitlements');
const { getPaymentProvider, paidRanksCheckoutEnabled } = require('./payments');
const { getRank } = require('./ranks');

const ORDER_TTL_MS = 24 * 60 * 60 * 1000;
const ORDER_STATUSES = ['pending_payment', 'paid', 'cancelled', 'expired', 'refunded', 'needs_review'];

let indexesPromise = null;

function httpError(message, status = 400, code = '') {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

async function ensureIndexes() {
  const connection = await getAccountConnection();
  if (!indexesPromise) {
    indexesPromise = Promise.all([
      connection.db.collection('orders').createIndex({ accountId: 1, createdAt: -1 }),
      connection.db.collection('orders').createIndex({ kind: 1, status: 1, createdAt: -1 }),
      connection.db.collection('orders').createIndex({ provider: 1, providerRef: 1 }),
      connection.db.collection('paymentEvents').createIndex({ provider: 1, eventId: 1 }, { unique: true }),
    ]).catch((error) => {
      indexesPromise = null;
      throw error;
    });
  }
  await indexesPromise;
}

async function ordersCollection() {
  await ensureIndexes();
  const connection = await getAccountConnection();
  return connection.db.collection('orders');
}

async function paymentEventsCollection() {
  await ensureIndexes();
  const connection = await getAccountConnection();
  return connection.db.collection('paymentEvents');
}

function publicOrder(order) {
  if (!order) return null;
  const copy = { ...order };
  copy._id = String(copy._id);
  return copy;
}

function orderObjectId(id) {
  const text = String(id || '');
  return mongoose.isValidObjectId(text) ? new mongoose.Types.ObjectId(text) : null;
}

function isStale(order, now = new Date()) {
  if (!order || order.status !== 'pending_payment') return false;
  const created = new Date(order.createdAt).getTime();
  if (!Number.isFinite(created)) return false;
  return now.getTime() - created > ORDER_TTL_MS;
}

async function expireStaleOrder(order) {
  if (!order || !isStale(order)) return publicOrder(order);
  const orders = await ordersCollection();
  const now = new Date();
  await orders.updateOne(
    { _id: order._id, status: 'pending_payment' },
    { $set: { status: 'expired', updatedAt: now } },
  );
  const fresh = await orders.findOne({ _id: order._id });
  return publicOrder(fresh || { ...order, status: 'expired' });
}

function publicBaseUrl() {
  return String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
}

// Start a rank checkout for one paid tier. The order is created first and the
// provider returns the checkout page URL. The rank is not granted here; only a
// verified payment webhook grants it.
async function createRankCheckout({ accountId, rank }) {
  if (!paidRanksCheckoutEnabled()) {
    throw httpError('Rank checkout is not enabled.', 404, 'checkout_disabled');
  }
  const wanted = String(rank || '').trim().toLowerCase();
  if (!isCheckoutTier(wanted) || !CHECKOUT_TIERS.includes(wanted)) {
    throw httpError('That rank is not available for card checkout.', 400, 'invalid_rank');
  }
  const amountMinor = RANK_PRICES_USD_MINOR[wanted];
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw httpError('That rank does not have a price yet.', 400, 'invalid_rank');
  }
  const account = await getAccountById(accountId);
  if (!account) throw httpError('Account authentication required.', 401, 'account_required');

  const currentPower = Object.prototype.hasOwnProperty.call(RANK_ORDER, account.rankId)
    ? RANK_ORDER[account.rankId]
    : Number.POSITIVE_INFINITY;
  const wantedPower = RANK_ORDER[wanted];
  if (currentPower >= wantedPower) {
    throw httpError('You already have that rank or a higher one.', 400, 'already_higher');
  }

  const provider = getPaymentProvider();
  const orders = await ordersCollection();
  const orderId = new mongoose.Types.ObjectId();
  const now = new Date();
  const base = publicBaseUrl();
  const successUrl = `${base}/shop/success?order=${orderId}`;
  const cancelUrl = `${base}/shop?checkout=cancelled`;
  const rankLabel = getRank(wanted).label;

  const checkout = await provider.createCheckout({
    kind: 'rank',
    orderId: String(orderId),
    amountMinor,
    currency: CURRENCY,
    description: `${rankLabel} rank`,
    successUrl,
    cancelUrl,
  });
  if (!checkout || !checkout.checkoutId || !checkout.url) {
    throw httpError('The payment provider did not return a checkout page.', 502, 'checkout_failed');
  }

  const doc = {
    _id: orderId,
    kind: 'rank',
    accountId: String(account._id || accountId),
    username: account.username,
    rank: wanted,
    fromRank: account.rankId || 'member',
    amountMinor,
    currency: CURRENCY,
    status: 'pending_payment',
    provider: provider.name,
    providerRef: checkout.checkoutId,
    checkoutUrl: checkout.url,
    providerPaymentId: '',
    refundId: '',
    refundedBy: '',
    refundReason: '',
    reviewReason: '',
    createdAt: now,
    updatedAt: now,
    paidAt: null,
    refundedAt: null,
    benefitsAppliedAt: null,
  };
  await orders.insertOne(doc);
  return { order: publicOrder(doc), checkoutUrl: checkout.url };
}

async function getOrderById(orderId) {
  const objectId = orderObjectId(orderId);
  if (!objectId) return null;
  const orders = await ordersCollection();
  const order = await orders.findOne({ _id: objectId });
  return order;
}

async function getOrderForAccount(orderId, accountId) {
  const order = await getOrderById(orderId);
  if (!order) return null;
  if (String(order.accountId) !== String(accountId)) return null;
  return expireStaleOrder(order);
}

async function getOrderByCheckoutId(checkoutId, providerName = 'fake') {
  const key = String(checkoutId || '').trim();
  if (!key) return null;
  const orders = await ordersCollection();
  const order = await orders.findOne({ provider: providerName, providerRef: key });
  if (!order) return null;
  return expireStaleOrder(order);
}

async function cancelOrder(orderId) {
  const objectId = orderObjectId(orderId);
  if (!objectId) return null;
  const orders = await ordersCollection();
  const now = new Date();
  await orders.updateOne(
    { _id: objectId, status: 'pending_payment' },
    { $set: { status: 'cancelled', updatedAt: now } },
  );
  return orders.findOne({ _id: objectId });
}

// Process a verified provider webhook. Returns a small JSON body; throws an
// error with status 401 for a bad signature or 500 when processing failed and
// the event row was removed so the provider can retry.
async function processPaymentWebhook(rawBody, headers) {
  const provider = getPaymentProvider();
  const event = provider.verifyWebhook(rawBody, headers);
  const events = await paymentEventsCollection();
  const record = {
    provider: provider.name,
    eventId: String(event.id),
    type: String(event.type),
    receivedAt: new Date(),
    payload: event,
  };
  try {
    await events.insertOne(record);
  } catch (error) {
    if (error && error.code === 11000) return { received: true, duplicate: true };
    throw error;
  }
  try {
    if (event.type !== 'payment.paid') {
      return { received: true, ignored: 'unsupported_event' };
    }
    return await handlePaidEvent(provider, event);
  } catch (error) {
    await events.deleteOne({ provider: provider.name, eventId: String(event.id) }).catch(() => {});
    throw error;
  }
}

async function handlePaidEvent(provider, event) {
  const data = event.data || {};
  const orderId = orderObjectId(data.orderId);
  if (!orderId) return { received: true, ignored: 'unknown_order' };
  const orders = await ordersCollection();
  let order = await orders.findOne({ _id: orderId });
  if (!order) return { received: true, ignored: 'unknown_order' };

  const amount = Number(data.amountMinor);
  const currency = String(data.currency || '').toUpperCase();
  if (amount !== Number(order.amountMinor) || currency !== String(order.currency || '').toUpperCase()) {
    if (order.status === 'pending_payment') {
      const now = new Date();
      await orders.updateOne(
        { _id: order._id, status: 'pending_payment' },
        { $set: { status: 'needs_review', reviewReason: 'amount_mismatch', updatedAt: now } },
      );
    }
    return { received: true, flagged: true };
  }

  const now = new Date();
  if (order.status === 'pending_payment') {
    const paymentId = String(data.paymentId || data.checkoutId || '');
    await orders.updateOne(
      { _id: order._id, status: 'pending_payment' },
      { $set: { status: 'paid', paidAt: now, providerPaymentId: paymentId, updatedAt: now } },
    );
    order = await orders.findOne({ _id: order._id });
  }
  if (!order) return { received: true, ignored: 'unknown_order' };

  const status = String(order.status || '');
  if (status === 'paid' || status === 'needs_review' || status === 'refunded') {
    // A repeated paid event retries benefit work that may have stopped after
    // the payment was written and before the rank was granted.
    if (order.kind === 'rank' && order.status === 'paid' && !order.benefitsAppliedAt) {
      await applyRankBenefits(provider, order);
    }
    return { received: true };
  }
  return { received: true, ignored: 'not_pending' };
}

async function applyRankBenefits(provider, order) {
  if (!order || order.kind !== 'rank') return;
  const orders = await ordersCollection();
  const now = new Date();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await grantCheckoutRank({
      accountId: order.accountId,
      rank: order.rank,
      fromRank: order.fromRank,
      orderId: String(order._id),
    });
    if (result.applied || result.already) {
      await orders.updateOne(
        { _id: order._id },
        { $set: { benefitsAppliedAt: now, updatedAt: now } },
      );
      return;
    }
    if (result.missing) {
      await orders.updateOne(
        { _id: order._id },
        { $set: { status: 'needs_review', reviewReason: 'account_missing', benefitsAppliedAt: now, updatedAt: now } },
      );
      return;
    }
    if (result.higher) {
      // The account already has the same rank or a higher one. The payment is
      // refunded automatically and the rank stays as it is.
      try {
        const refund = await provider.refund({
          paymentId: order.providerPaymentId,
          amountMinor: order.amountMinor,
        });
        await orders.updateOne(
          { _id: order._id, status: 'paid' },
          {
            $set: {
              status: 'refunded',
              refundedAt: now,
              refundReason: 'already_has_rank',
              refundId: (refund && refund.refundId) || '',
              benefitsAppliedAt: now,
              updatedAt: now,
            },
          },
        );
      } catch (_) {
        await orders.updateOne(
          { _id: order._id, status: 'paid' },
          {
            $set: {
              status: 'needs_review',
              reviewReason: 'already_has_rank_refund_failed',
              benefitsAppliedAt: now,
              updatedAt: now,
            },
          },
        );
      }
      return;
    }
    if (result.conflict) continue;
    return;
  }
  await orders.updateOne(
    { _id: order._id, status: 'paid' },
    { $set: { status: 'needs_review', reviewReason: 'rank_update_conflict', updatedAt: now } },
  );
}

// Admin refund: refunds the provider payment and takes the rank back only when
// the account still holds the rank from this order.
async function refundRankOrder(orderId, adminUsername = '') {
  const order = await getOrderById(orderId);
  if (!order) throw httpError('Order not found.', 404, 'order_not_found');
  if (order.kind !== 'rank') throw httpError('Only rank orders can be refunded here.', 400, 'invalid_order');
  if (order.status === 'refunded') throw httpError('This order is already refunded.', 400, 'already_refunded');
  if (!['paid', 'needs_review'].includes(order.status)) {
    throw httpError('Only a paid order can be refunded.', 400, 'not_paid');
  }
  if (!order.providerPaymentId) throw httpError('This order has no payment to refund.', 400, 'no_payment');

  let provider;
  try {
    provider = getPaymentProvider();
  } catch (error) {
    throw error;
  }
  let refund;
  try {
    refund = await provider.refund({ paymentId: order.providerPaymentId, amountMinor: order.amountMinor });
  } catch (error) {
    throw httpError(`The refund could not be completed: ${error.message}`, 502, 'refund_failed');
  }

  const orders = await ordersCollection();
  const now = new Date();
  const result = await orders.updateOne(
    { _id: order._id, status: { $in: ['paid', 'needs_review'] } },
    {
      $set: {
        status: 'refunded',
        refundedAt: now,
        refundReason: 'admin_refund',
        refundedBy: String(adminUsername || ''),
        refundId: (refund && refund.refundId) || '',
        updatedAt: now,
      },
    },
  );
  if (!result.modifiedCount) {
    const fresh = await orders.findOne({ _id: order._id });
    if (fresh && fresh.status === 'refunded') throw httpError('This order is already refunded.', 400, 'already_refunded');
    throw httpError('That order changed while it was being refunded. Try again.', 409, 'conflict');
  }

  await revokeRankForOrder({
    accountId: order.accountId,
    rank: order.rank,
    orderId: String(order._id),
  }).catch(() => {});
  const fresh = await orders.findOne({ _id: order._id });
  return publicOrder(fresh);
}

async function listRankOrders(limit = 50) {
  const orders = await ordersCollection();
  const count = Math.max(1, Math.min(Number.parseInt(limit, 10) || 50, 200));
  const rows = await orders.find({ kind: 'rank' }).sort({ createdAt: -1 }).limit(count).toArray();
  return rows.map(publicOrder);
}

module.exports = {
  ORDER_STATUSES,
  ORDER_TTL_MS,
  cancelOrder,
  createRankCheckout,
  expireStaleOrder,
  getOrderByCheckoutId,
  getOrderById,
  getOrderForAccount,
  listRankOrders,
  processPaymentWebhook,
  publicOrder,
  refundRankOrder,
};
