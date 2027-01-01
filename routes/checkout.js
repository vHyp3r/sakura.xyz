// Order status page and the fake payment provider's test checkout pages.
// The fake pages exist only for local work and tests: they are refused in
// production and when FEATURE_PAID_RANKS is off.

const express = require('express');
const crypto = require('crypto');
const csrfProtection = require('../src/lib/csrfProtection');
const { getAccountSession } = require('../src/services/accountAuth');
const { getAccountById } = require('../src/services/accountService');
const { getRank } = require('../src/services/ranks');
const { formatUsdMinor } = require('../src/services/entitlements');
const { getPaymentProvider, paidRanksFeatureEnabled } = require('../src/services/payments');
const orderService = require('../src/services/rankCheckout');

const router = express.Router();

function fakeCheckoutActive() {
  if (!paidRanksFeatureEnabled()) return false;
  if (process.env.NODE_ENV === 'production') return false;
  try {
    return getPaymentProvider().name === 'fake';
  } catch (_) {
    return false;
  }
}

function orderView(order) {
  return {
    order,
    rankLabel: order.kind === 'rank' ? getRank(order.rank).label : '',
    amountText: formatUsdMinor(order.amountMinor),
  };
}

router.get('/shop/success', async (req, res, next) => {
  try {
    const session = getAccountSession(req);
    if (!session) {
      return res.redirect(`/login?returnTo=${encodeURIComponent(req.originalUrl || '/shop')}`);
    }
    const order = await orderService.getOrderForAccount(req.query.order, session.accountId);
    if (!order) {
      return res.status(404).render('error', {
        title: 'Order Not Found',
        message: 'We could not find that order on your account.',
        status: 404,
      });
    }
    const account = await getAccountById(session.accountId);
    return res.render('shop-success', {
      title: 'Order status | Sakura',
      active: 'shop',
      ...orderView(order),
      account,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/checkout/fake/:checkoutId', csrfProtection, async (req, res, next) => {
  if (!fakeCheckoutActive()) return next();
  try {
    const order = await orderService.getOrderByCheckoutId(req.params.checkoutId, 'fake');
    if (!order) {
      return res.status(404).render('error', {
        title: 'Checkout Not Found',
        message: 'That test checkout does not exist or has expired.',
        status: 404,
      });
    }
    return res.render('checkout-fake', {
      title: 'Test checkout | Sakura',
      active: '',
      ...orderView(order),
      checkoutId: req.params.checkoutId,
      csrfToken: req.csrfToken(),
    });
  } catch (error) {
    return next(error);
  }
});

// The fake "Pay" button creates a signed payment.paid event and sends it to the
// same webhook handler a real provider calls. The rank is granted by that
// handler, not by this route.
router.post('/checkout/fake/:checkoutId/pay', csrfProtection, async (req, res, next) => {
  if (!fakeCheckoutActive()) return next();
  try {
    let order = await orderService.getOrderByCheckoutId(req.params.checkoutId, 'fake');
    if (!order) {
      return res.status(404).render('error', {
        title: 'Checkout Not Found',
        message: 'That test checkout does not exist or has expired.',
        status: 404,
      });
    }
    if (['paid', 'refunded', 'needs_review'].includes(order.status)) {
      return res.redirect(`/shop/success?order=${order._id}`);
    }
    if (order.status !== 'pending_payment') {
      return res.redirect('/shop?checkout=cancelled');
    }
    const provider = getPaymentProvider();
    const event = provider.createPaidEvent({
      orderId: order._id,
      checkoutId: req.params.checkoutId,
      amountMinor: order.amountMinor,
      currency: order.currency,
      paymentId: `fakepay_${crypto.randomBytes(10).toString('hex')}`,
    });
    const rawBody = Buffer.from(JSON.stringify(event), 'utf8');
    const headers = provider.signPayload(rawBody);
    await orderService.processPaymentWebhook(rawBody, headers);
    order = await orderService.getOrderById(order._id);
    if (order && order.status === 'refunded') {
      return res.redirect(`/shop/success?order=${order._id}`);
    }
    return res.redirect(`/shop/success?order=${order._id}`);
  } catch (error) {
    return next(error);
  }
});

router.post('/checkout/fake/:checkoutId/cancel', csrfProtection, async (req, res, next) => {
  if (!fakeCheckoutActive()) return next();
  try {
    const order = await orderService.getOrderByCheckoutId(req.params.checkoutId, 'fake');
    if (order) await orderService.cancelOrder(order._id);
    return res.redirect('/shop?checkout=cancelled');
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
