const express = require('express');
const {
  getDashboardSummary: getMongoDashboardSummary,
  getMongoCollectionMeta,
  getMongoDocuments,
  isMongoConfigured,
} = require('../src/services/dataStore');
const {
  getDashboardSummary,
  getDocuments,
  getCollectionMeta,
} = require('../src/services/firestore');
const { isFirebaseConfigured } = require('../src/config/firebase');
const { requireAdmin, getAdminSession } = require('../src/services/adminAuth');
const {
  getPendingPacks,
  getRecentlyReviewedPacks,
  getPackStatusCounts,
  setPackStatus,
} = require('../src/services/packService');

const router = express.Router();

router.get('/', requireAdmin, async (req, res, next) => {
  try {
    const mongoConfigured = isMongoConfigured();
    const firebaseConfigured = isFirebaseConfigured();

    const summary = mongoConfigured
      ? await getMongoDashboardSummary()
      : firebaseConfigured
        ? await getDashboardSummary()
        : {
            status: {
              connected: false,
              projectId: process.env.FIREBASE_PROJECT_ID || process.env.MONGODB_URI || null,
              message:
                'No database is configured yet. Add MongoDB or Firebase credentials to .env.',
            },
            configuredCollections: [],
            collections: [],
            totalDocuments: 0,
          };

    // The dashboard surfaces the moderation backlog; counters are MongoDB-only.
    const moderation = mongoConfigured ? await getPackStatusCounts().catch(() => null) : null;

    res.render('dashboard/index', {
      title: 'Dashboard — sakura.xyz',
      active: 'dashboard',
      summary,
      moderation,
      setupRequired: !(mongoConfigured || firebaseConfigured),
    });
  } catch (error) {
    next(error);
  }
});

// Moderation queue: new uploads wait here until an admin approves or rejects
// them. The router is mounted behind CSRF protection, so the forms carry a token.
router.get('/moderation', requireAdmin, async (req, res, next) => {
  try {
    const [pending, reviewed, counts] = await Promise.all([
      getPendingPacks(),
      getRecentlyReviewedPacks(12),
      getPackStatusCounts(),
    ]);

    res.render('dashboard/moderation', {
      title: 'Moderation — Dashboard',
      active: 'dashboard',
      pending,
      reviewed,
      counts,
      // The dashboard's CSRF middleware runs after the global locals hook, so the
      // token is passed to the template explicitly for the approve/reject forms.
      csrfToken: typeof req.csrfToken === 'function' ? req.csrfToken() : '',
      notice: String(req.query.notice || '').slice(0, 200),
    });
  } catch (error) {
    next(error);
  }
});

router.post('/moderation/:id/:action', requireAdmin, async (req, res, next) => {
  try {
    const status = req.params.action === 'approve'
      ? 'approved'
      : req.params.action === 'reject'
        ? 'rejected'
        : null;

    if (!status) {
      return res.status(404).render('error', {
        title: 'Unknown moderation action',
        message: 'That moderation action does not exist.',
        status: 404,
      });
    }

    const session = getAdminSession(req);
    const pack = await setPackStatus(req.params.id, status, session && session.username);

    if (!pack) {
      return res.status(404).render('error', {
        title: 'Pack Not Found',
        message: 'That pack could not be found, so there was nothing to review.',
        status: 404,
      });
    }

    // Tell the uploader through Discord when the pack came from a Discord
    // upload. notifyPackReviewed logs its own errors, so a failed DM does not
    // stop the review.
    const { notifyPackReviewed } = require('../discord/bot');
    await notifyPackReviewed(pack);

    const notice = `"${pack.name}" ${status === 'approved' ? 'is now public' : 'was rejected'}.`;
    return res.redirect(`/dashboard/moderation?notice=${encodeURIComponent(notice)}`);
  } catch (error) {
    next(error);
  }
});

router.get('/collections/:collectionName', requireAdmin, async (req, res, next) => {
  try {
    const collectionName = req.params.collectionName;
    const [meta, data] = isMongoConfigured()
      ? await Promise.all([
          getMongoCollectionMeta(collectionName),
          getMongoDocuments(collectionName, { limit: 50 }),
        ])
      : await Promise.all([
          getCollectionMeta(collectionName),
          getDocuments(collectionName, { limit: 50 }),
        ]);

    res.render('dashboard/collection', {
      title: `${collectionName} — Dashboard`,
      active: 'dashboard',
      meta,
      data,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
