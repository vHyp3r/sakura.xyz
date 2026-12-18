const express = require('express');
const { searchPacks, countSearchResults, getSearchSuggestions, getMyRatings } = require('../src/services/packService');
const { getAccountSession } = require('../src/services/accountAuth');
const router = express.Router();

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Search page
router.get('/', async (req, res, next) => {
    const query = String(req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = 20;
    const skip = (page - 1) * limit;

    try {
        // Get search suggestions from database (not all packs)
        const searchTerms = await getSearchSuggestions(query);

        let results = [];
        let totalResults = 0;

        if (query) {
            // Use database-level search with pagination
            results = await searchPacks(query, { limit, skip, sort: { createdAt: -1 } });

            // The count asks the same text index the results came from, so the
            // page numbers match the rows and no visit reads every pack.
            totalResults = await countSearchResults(query);
        }

        // The viewer's own vote for this page, so a card can show what they gave.
        const session = getAccountSession(req);
        const myRatings = session && results.length
            ? await getMyRatings(results.map((pack) => pack._id), session.accountId).catch(() => new Map())
            : new Map();

        res.render('search/results', {
            title: query ? `Search Results for "${query}"` : 'Search',
            active: 'search',
            query,
            results,
            searchTerms,
            myRatings,
            pagination: query ? {
                page,
                limit,
                total: totalResults,
                totalPages: Math.ceil(totalResults / limit),
                hasNext: page * limit < totalResults,
                hasPrev: page > 1,
            } : null,
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;