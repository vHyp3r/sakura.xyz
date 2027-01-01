// Payment provider selection and feature flags.
//
// Stripe Checkout handles real one-time rank payments. The fake provider is for
// local work and tests only, and it is refused when NODE_ENV=production.

const fakeProvider = require('./fakeProvider');
const stripeProvider = require('./stripeProvider');

function featureEnabled(name) {
  const value = String(process.env[name] || '').trim().toLowerCase();
  return ['1', 'true', 'on', 'yes'].includes(value);
}

function paidRanksFeatureEnabled() {
  return featureEnabled('FEATURE_PAID_RANKS');
}

function configuredProviderName() {
  const value = String(process.env.PAYMENTS_PROVIDER || '').trim().toLowerCase();
  if (value) return value;
  // When Stripe keys are present, use Stripe without a second switch.
  if (stripeProvider.isConfigured()) return 'stripe';
  return 'fake';
}

function fakeAllowed() {
  return process.env.NODE_ENV !== 'production';
}

// Returns the selected provider. The fake provider is refused in production.
function getPaymentProvider() {
  const name = configuredProviderName();
  if (name === 'fake') {
    if (!fakeAllowed()) {
      const error = new Error('The fake payment provider cannot be used in production.');
      error.status = 503;
      error.code = 'payments_unavailable';
      throw error;
    }
    return fakeProvider;
  }
  if (name === 'stripe') {
    if (!stripeProvider.isConfigured()) {
      const error = new Error('Stripe is not configured. Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.');
      error.status = 503;
      error.code = 'payments_unavailable';
      throw error;
    }
    return stripeProvider;
  }
  const error = new Error('That payment provider is not set up yet.');
  error.status = 503;
  error.code = 'payments_unavailable';
  throw error;
}

function paymentsAvailable() {
  try {
    getPaymentProvider();
    return true;
  } catch (_) {
    return false;
  }
}

// The shop shows real-money rank buttons only when the flag is on and a
// provider is available.
function paidRanksCheckoutEnabled() {
  return paidRanksFeatureEnabled() && paymentsAvailable();
}

module.exports = {
  configuredProviderName,
  featureEnabled,
  getPaymentProvider,
  paidRanksCheckoutEnabled,
  paidRanksFeatureEnabled,
  paymentsAvailable,
};
