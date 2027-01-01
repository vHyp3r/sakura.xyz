// Stripe Checkout and webhooks without the Stripe SDK.
//
// createCheckout makes one Stripe Checkout Session in payment mode (one-time
// payment). The rank is granted only after verifyWebhook accepts a signed
// Stripe event and normalises it to the shared payment.paid event. Refunds use
// the PaymentIntent id saved as providerPaymentId when the order was paid.

const crypto = require('crypto');

const API_BASE = 'https://api.stripe.com';
const SIGNATURE_HEADER = 'stripe-signature';
const SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000;

function stripeError(message, status = 400, code = '') {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

function secretKey() {
  return String(process.env.STRIPE_SECRET_KEY || '').trim();
}

function webhookSecret() {
  return String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
}

function apiBase() {
  return String(process.env.STRIPE_API_BASE || API_BASE).trim().replace(/\/+$/, '');
}

function isConfigured() {
  return Boolean(secretKey() && webhookSecret());
}

function headerValue(headers, wanted) {
  const name = String(wanted || '').toLowerCase();
  for (const key of Object.keys(headers || {})) {
    if (key.toLowerCase() === name) return String(headers[key]);
  }
  return '';
}

async function stripeRequest(method, path, params = null, fetchImpl = globalThis.fetch) {
  const key = secretKey();
  if (!key) throw stripeError('Stripe is not configured. Set STRIPE_SECRET_KEY.', 503, 'payments_unavailable');
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
  let body;
  if (params instanceof URLSearchParams) {
    body = params.toString();
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  let response;
  try {
    response = await fetchImpl(`${apiBase()}${path}`, { method, headers, body });
  } catch (_) {
    throw stripeError('Stripe could not be reached. Try again.', 502, 'provider_error');
  }
  let data = null;
  try {
    data = await response.json();
  } catch (_) {
    data = null;
  }
  if (!response.ok) {
    const message = data && data.error && data.error.message
      ? String(data.error.message)
      : `Stripe request failed (${response.status}).`;
    throw stripeError(message, 502, 'provider_error');
  }
  return data || {};
}

async function createCheckout({ kind, orderId, amountMinor, currency, description, successUrl, cancelUrl }, options = {}) {
  if (!secretKey()) throw stripeError('Stripe is not configured. Set STRIPE_SECRET_KEY.', 503, 'payments_unavailable');
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw stripeError('The order amount is invalid.', 400, 'invalid_amount');
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('success_url', String(successUrl || ''));
  params.set('cancel_url', String(cancelUrl || ''));
  params.set('client_reference_id', String(orderId || ''));
  params.set('line_items[0][quantity]', '1');
  params.set('line_items[0][price_data][currency]', String(currency || 'USD').toLowerCase());
  params.set('line_items[0][price_data][unit_amount]', String(amountMinor));
  params.set('line_items[0][price_data][product_data][name]', String(description || 'Sakura order').slice(0, 120));
  params.set('metadata[orderId]', String(orderId || ''));
  params.set('metadata[kind]', String(kind || 'rank'));
  params.set('payment_intent_data[metadata][orderId]', String(orderId || ''));
  const session = await stripeRequest('POST', '/v1/checkout/sessions', params, options.fetchImpl || globalThis.fetch);
  if (!session.id || !session.url) throw stripeError('Stripe did not return a checkout page.', 502, 'checkout_failed');
  return {
    provider: 'stripe',
    checkoutId: String(session.id),
    url: String(session.url),
    orderId: String(orderId || ''),
    amountMinor,
    currency: String(currency || 'USD').toUpperCase(),
    description: description || '',
  };
}

async function refund({ paymentId, amountMinor }, options = {}) {
  const id = String(paymentId || '').trim();
  if (!id) throw stripeError('There is no payment to refund.', 400, 'no_payment');
  const params = new URLSearchParams();
  if (id.startsWith('ch_')) params.set('charge', id);
  else params.set('payment_intent', id);
  if (Number.isInteger(amountMinor) && amountMinor > 0) params.set('amount', String(amountMinor));
  const result = await stripeRequest('POST', '/v1/refunds', params, options.fetchImpl || globalThis.fetch);
  if (!result.id) throw stripeError('Stripe did not return a refund.', 502, 'provider_error');
  return {
    refundId: String(result.id),
    paymentId: id,
    amountMinor,
    status: String(result.status || 'pending'),
  };
}

async function getPayment(paymentId, options = {}) {
  const id = String(paymentId || '').trim();
  if (!/^(pi|ch|cs)_[A-Za-z0-9_]+$/.test(id)) throw stripeError('The payment id is invalid.', 400, 'invalid_payment');
  const path = id.startsWith('pi_') ? `/v1/payment_intents/${encodeURIComponent(id)}` : `/v1/checkout/sessions/${encodeURIComponent(id)}`;
  const result = await stripeRequest('GET', path, null, options.fetchImpl || globalThis.fetch);
  return {
    id: String(result.id || id),
    amountMinor: Number(result.amount ?? result.amount_total ?? 0),
    currency: String(result.currency || '').toUpperCase(),
    status: String(result.status || ''),
  };
}

function parseSignatureHeader(header) {
  const parsed = { timestamp: '', signatures: [] };
  for (const part of String(header || '').split(',')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === 't') parsed.timestamp = value;
    else if (key === 'v1') parsed.signatures.push(value);
  }
  return parsed;
}

function verifyStripeSignature(rawBody, signatureHeader, options = {}) {
  const secret = options.secret !== undefined ? String(options.secret) : webhookSecret();
  if (!secret) throw stripeError('Stripe webhooks are not configured. Set STRIPE_WEBHOOK_SECRET.', 503, 'payments_unavailable');
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const { timestamp, signatures } = parseSignatureHeader(signatureHeader);
  const stampNumber = Number(timestamp);
  if (!timestamp || !Number.isFinite(stampNumber) || !signatures.length) {
    throw stripeError('The Stripe webhook signature is missing.', 401, 'invalid_signature');
  }
  const now = options.now !== undefined ? new Date(options.now).getTime() : Date.now();
  if (Math.abs(now - stampNumber * 1000) > SIGNATURE_TOLERANCE_MS) {
    throw stripeError('The Stripe webhook timestamp is outside the allowed window.', 401, 'invalid_signature');
  }
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  const valid = signatures.some((candidate) => {
    if (candidate.length !== expected.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(candidate, 'utf8'), expectedBuffer);
    } catch (_) {
      return false;
    }
  });
  if (!valid) throw stripeError('The Stripe webhook signature is not valid.', 401, 'invalid_signature');
}

// Converts a Stripe event to the shared payment event that rankCheckout uses.
// Only a paid Checkout Session grants a rank. Other events are recorded and
// ignored by the shared handler.
function normalizeStripeEvent(event) {
  if (!event || typeof event !== 'object' || !event.id || !event.type) {
    throw stripeError('The Stripe webhook body needs an id and a type.', 400, 'invalid_payload');
  }
  const type = String(event.type);
  const object = event.data && event.data.object && typeof event.data.object === 'object' ? event.data.object : {};
  const createdAt = event.created ? new Date(Number(event.created) * 1000).toISOString() : new Date().toISOString();
  const isCheckoutPaid = type === 'checkout.session.completed' && object.object === 'checkout.session' && object.payment_status === 'paid';
  const isAsyncPaid = type === 'checkout.session.async_payment_succeeded' && object.object === 'checkout.session';
  if (isCheckoutPaid || isAsyncPaid) {
    const paymentIntent = typeof object.payment_intent === 'string'
      ? object.payment_intent
      : (object.payment_intent && object.payment_intent.id) || '';
    const orderId = (object.metadata && object.metadata.orderId) || object.client_reference_id || '';
    return {
      id: String(event.id),
      type: 'payment.paid',
      createdAt,
      data: {
        orderId: String(orderId),
        checkoutId: String(object.id || ''),
        amountMinor: Number(object.amount_total),
        currency: String(object.currency || '').toUpperCase(),
        paymentId: paymentIntent || String(object.id || ''),
      },
    };
  }
  return {
    id: String(event.id),
    type: `stripe.${type || 'unknown'}`,
    createdAt,
    data: { checkoutId: object.id ? String(object.id) : '' },
  };
}

function verifyWebhook(rawBody, headers, options = {}) {
  const signature = headerValue(headers, SIGNATURE_HEADER);
  if (!signature) throw stripeError('The Stripe webhook signature is missing.', 401, 'invalid_signature');
  verifyStripeSignature(rawBody, signature, options);
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  let event;
  try {
    event = JSON.parse(body);
  } catch (_) {
    throw stripeError('The webhook body is not valid JSON.', 400, 'invalid_payload');
  }
  return normalizeStripeEvent(event);
}

module.exports = {
  name: 'stripe',
  createCheckout,
  getPayment,
  isConfigured,
  normalizeStripeEvent,
  refund,
  secretKey,
  verifyStripeSignature,
  verifyWebhook,
  webhookSecret,
};
