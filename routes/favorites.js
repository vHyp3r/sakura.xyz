const express = require('express');
const { getPacksByIds, getMyRatings } = require('../src/services/packService');
const { getAccountSession } = require('../src/services/accountAuth');
const { getAccountById } = require('../src/services/accountService');
const { PAGE_SIZE, buildPagination, readPage } = require('../src/lib/pagination');

const router = express.Router();

// The saved list as a browser page. The mobile view reads the same list as
// JSON, so a person without the app can still see what they saved.
router.get('/', async (req, res, next) => {
    try {
        const session = getAccountSession(req);
        if (!session) {
            return res.redirect(`/login?returnTo=${encodeURIComponent('/favorites')}`);
        }

        const account = await getAccountById(session.accountId).catch(() => null);
        // A favorite is appended, so the end of the list is the newest save.
        const savedIds = (account && Array.isArray(account.savedPacks) ? account.savedPacks : [])
            .map(String)
            .reverse();

        // Page over the saved ids, not over the packs: the order of the list is
        // the order the account saved them, and a query would lose it.
        const pagination = buildPagination({
            page: readPage(req.query.page),
            total: savedIds.length,
            pageSize: PAGE_SIZE,
        });
        const pageIds = savedIds.slice((pagination.page - 1) * PAGE_SIZE, pagination.page * PAGE_SIZE);
        const found = await getPacksByIds(pageIds);
        const byId = new Map(found.map((pack) => [String(pack._id), pack]));
        // A saved pack that was removed or rejected drops out of the page. The
        // count still shows the whole saved list.
        const packs = pageIds.map((id) => byId.get(id)).filter(Boolean);

        const sessionRatings = await getMyRatings(packs.map((pack) => pack._id), session.accountId)
            .catch(() => new Map());

        res.render('favorites/index', {
            title: 'Your favorites',
            active: 'favorites',
            packs,
            pagination,
            total: savedIds.length,
            myRatings: sessionRatings,
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
