// Fake payment provider for local work and tests. It creates a test checkout
// page inside the site, signs webhook events with the same HMAC pattern a real
// provider uses, and accepts refunds. It must never run in production.

const crypto = require('crypto');

const SIGNATURE_HEADER = 'x-sakura-signature';
const TIMESTAMP_HEADER = 'x-sakura-timestamp';
const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;
const DEFAULT_SECRET = 'fake-payments-webhook-secret';

function secret() {
  return process.env.PAYMENTS_WEBHOOK_SECRET || DEFAULT_SECRET;
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

// Signs the exact body text with a timestamp, so an old captured body cannot
// be sent again after the tolerance window.
function signPayload(rawBody, timestamp = Date.now()) {
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const stamp = String(timestamp);
  const signature = crypto.createHmac('sha256', secret()).update(`${stamp}.${body}`).digest('hex');
  return { [SIGNATURE_HEADER]: signature, [TIMESTAMP_HEADER]: stamp };
}

function headerValue(headers, wanted) {
  const name = String(wanted || '').toLowerCase();
  const keys = Object.keys(headers || {});
  for (const key of keys) {
    if (key.toLowerCase() === name) return String(headers[key]);
  }
  return '';
}

function verifyWebhook(rawBody, headers) {
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const signature = headerValue(headers, SIGNATURE_HEADER);
  const stamp = headerValue(headers, TIMESTAMP_HEADER);
  const stampNumber = Number(stamp);
  const fail = (message) => {
    const error = new Error(message);
    error.status = 401;
    error.code = 'invalid_signature';
    return error;
  };
  if (!signature || !stamp || !Number.isFinite(stampNumber)) throw fail('The webhook signature is missing.');
  if (Math.abs(Date.now() - stampNumber) > WEBHOOK_TOLERANCE_MS) throw fail('The webhook timestamp is outside the allowed window.');
  const expected = crypto.createHmac('sha256', secret()).update(`${stamp}.${body}`).digest('hex');
  const given = signature.length === expected.length ? Buffer.from(signature) : null;
  if (!given || !crypto.timingSafeEqual(given, Buffer.from(expected))) throw fail('The webhook signature is not valid.');
  let event;
  try {
    event = JSON.parse(body);
  } catch (_) {
    const error = new Error('The webhook body is not valid JSON.');
    error.status = 400;
    error.code = 'invalid_payload';
    throw error;
  }
  if (!event || typeof event !== 'object' || !event.id || !event.type) {
    const error = new Error('The webhook body needs an id and a type.');
    error.status = 400;
    error.code = 'invalid_payload';
    throw error;
  }
  return event;
}

function createCheckout({ orderId, amountMinor, currency, description }) {
  const checkoutId = randomId('fake');
  return Promise.resolve({
    provider: 'fake',
    checkoutId,
    url: `/checkout/fake/${checkoutId}`,
    orderId: String(orderId || ''),
    amountMinor,
    currency,
    description: description || '',
  });
}

// A paid event that the fake checkout page signs and passes to the same webhook
// handler a real provider calls.
function createPaidEvent({ orderId, checkoutId, amountMinor, currency, paymentId }) {
  return {
    id: randomId('evt'),
    type: 'payment.paid',
    createdAt: new Date().toISOString(),
    data: {
      orderId: String(orderId || ''),
      checkoutId: String(checkoutId || ''),
      amountMinor,
      currency,
      paymentId: paymentId || randomId('fakepay'),
    },
  };
}

async function refund({ paymentId, amountMinor }) {
  if (!paymentId) {
    const error = new Error('There is no payment to refund.');
    error.status = 400;
    throw error;
  }
  return {
    refundId: randomId('fake_refund'),
    paymentId,
    amountMinor,
    status: 'refunded',
  };
}

module.exports = {
  name: 'fake',
  createCheckout,
  createPaidEvent,
  refund,
  signPayload,
  verifyWebhook,
};
