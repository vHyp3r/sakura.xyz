const express = require('express');
const { getPopularPacks, countPacks } = require('../src/services/packService');
const { PAGE_SIZE, buildPagination, readPage } = require('../src/lib/pagination');
const router = express.Router();

router.get('/', async (req, res, next) => {
    try {
        // Count first so ?page= can be clamped to the last page that exists.
        const total = await countPacks();
        const pagination = buildPagination({ page: readPage(req.query.page), total, pageSize: PAGE_SIZE });
        const packs = await getPopularPacks({ limit: PAGE_SIZE, skip: (pagination.page - 1) * PAGE_SIZE });

        res.render('discover/index', {
            title: 'Discover Popular Texture Packs',
            active: 'discover',
            packs,
            pagination,
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
