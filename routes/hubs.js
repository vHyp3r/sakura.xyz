// Hub pages: one list page for each category, version, resolution, tag and
// Bedrock. Each hub uses the same filter and sort code as the library, so a
// pack found here ranks the same way as on /packs.

const express = require('express');
const {
    browsePacks,
    countBrowsePacks,
    countPacks,
    buildPackFilter,
    normalizeSort,
    getLibraryFilterOptions,
    getMyRatings,
    recordImpressions,
    categoryLabel,
    cleanSlug,
    cleanResolution,
    cleanVersion,
    PUBLIC_PACK_FILTER,
    SORT_OPTIONS,
} = require('../src/services/packService');
const { getAccountSession } = require('../src/services/accountAuth');
const { getAccountById } = require('../src/services/accountService');
const { claimPack, getVaultSummary, listVaultPacks } = require('../src/services/vaultService');
const csrfProtection = require('../src/lib/csrfProtection');
const { PAGE_SIZE, buildPagination, readPage } = require('../src/lib/pagination');

const router = express.Router();

function queryBuilder(sort) {
    return (changes = {}) => {
        const merged = { sort, ...changes };
        const params = new URLSearchParams();
        if (merged.sort && merged.sort !== 'newest') params.set('sort', merged.sort);
        const page = Number(merged.page);
        if (Number.isFinite(page) && page > 1) params.set('page', String(page));
        return params.toString();
    };
}

async function renderHub(req, res, next, hub) {
    try {
        const sort = normalizeSort(req.query.sort);
        const filter = hub.filter || PUBLIC_PACK_FILTER;
        const total = await countBrowsePacks(filter, { sort });
        const pagination = buildPagination({ page: readPage(req.query.page), total, pageSize: PAGE_SIZE });
        const packs = await browsePacks({
            filter,
            sort,
            limit: PAGE_SIZE,
            skip: (pagination.page - 1) * PAGE_SIZE,
        });
        await recordImpressions(packs.map((pack) => pack._id));

        const session = getAccountSession(req);
        const myRatings = session
            ? await getMyRatings(packs.map((pack) => pack._id), session.accountId).catch(() => new Map())
            : new Map();

        const options = await getLibraryFilterOptions();
        const pageSuffix = pagination.page > 1 ? ` — page ${pagination.page}` : '';

        return res.render('hubs/show', {
            title: `${hub.title}${pageSuffix} | Sakura`,
            active: 'hubs',
            hub,
            sort,
            sortOptions: SORT_OPTIONS,
            packs,
            pagination,
            total,
            myRatings,
            options,
            makeQuery: queryBuilder(sort),
        });
    } catch (error) {
        return next(error);
    }
}

// All hubs in one place: the entry point for SEO and internal links.
router.get('/', async (req, res, next) => {
    try {
        const [options, total] = await Promise.all([
            getLibraryFilterOptions(),
            countPacks(),
        ]);
        res.render('hubs/index', {
            title: 'Texture pack hubs | Sakura',
            active: 'hubs',
            options,
            total,
        });
    } catch (error) {
        next(error);
    }
});

router.get('/bedrock', (req, res, next) => {
    return renderHub(req, res, next, {
        kind: 'bedrock',
        value: 'bedrock',
        title: 'Minecraft Bedrock texture packs',
        intro: 'Every pack on Sakura downloads as a Bedrock .mcpack file. Switch the sort to find the most downloaded, viewed or trending pack.',
        libraryHref: '/packs',
        filter: PUBLIC_PACK_FILTER,
    });
});

// Members' vault: packs with access: "members". Plans with vaultAccess claim
// a limited number each week (Monday 00:00 UTC), and a claim lasts forever.
const VAULT_MESSAGES = {
    claimed: 'Pack added to your library. You can download it now.',
    limit: "Your weekly picks are used up. Try again next week or upgrade.",
    plan: "Members' vault picks are for VIP+ and higher ranks. See the shop to unlock them.",
    own: 'You already own this pack.',
    notfound: 'That pack is not available.',
    notmember: "That pack is not in the Members' vault.",
};

router.get('/members', csrfProtection, async (req, res, next) => {
    try {
        const session = getAccountSession(req);
        const account = session ? await getAccountById(session.accountId).catch(() => null) : null;
        const [packs, summary] = await Promise.all([
            listVaultPacks(),
            getVaultSummary(account),
        ]);
        return res.render('hubs/members', {
            title: "Members' vault | Sakura",
            active: 'hubs',
            packs,
            summary,
            signedIn: Boolean(account),
            viewerId: account ? String(account._id) : '',
            claimedPackIds: summary.claimPackIds || [],
            notice: req.query.claimed ? VAULT_MESSAGES.claimed : '',
            error: VAULT_MESSAGES[String(req.query.error || '')] || '',
            csrfToken: req.csrfToken(),
        });
    } catch (error) {
        return next(error);
    }
});

router.post('/members/:id/claim', csrfProtection, async (req, res, next) => {
    try {
        const session = getAccountSession(req);
        if (!session) return res.redirect(`/login?returnTo=${encodeURIComponent('/texture-packs/members')}`);
        const account = await getAccountById(session.accountId).catch(() => null);
        if (!account) return res.redirect(`/login?returnTo=${encodeURIComponent('/texture-packs/members')}`);
        try {
            await claimPack(account, req.params.id);
            return res.redirect('/texture-packs/members?claimed=1');
        } catch (error) {
            const map = {
                weekly_limit: 'limit',
                plan_required: 'plan',
                own_pack: 'own',
                not_found: 'notfound',
                not_approved: 'notfound',
                not_members_pack: 'notmember',
            };
            const key = map[error.code];
            if (key) return res.redirect(`/texture-packs/members?error=${key}`);
            throw error;
        }
    } catch (error) {
        return next(error);
    }
});

router.get('/category/:value', (req, res, next) => {
    const value = cleanSlug(req.params.value);
    if (!value) return next();
    const label = categoryLabel(value);
    return renderHub(req, res, next, {
        kind: 'category',
        value,
        label,
        title: `${label} texture packs`,
        intro: `Texture packs in the ${label} category. Use the sort chips to rank them by newest, trending, downloads or likes.`,
        libraryHref: `/packs?category=${encodeURIComponent(value)}`,
        filter: buildPackFilter({ category: value }),
    });
});

router.get('/version/:value', (req, res, next) => {
    const value = cleanVersion(req.params.value);
    if (!value) return next();
    return renderHub(req, res, next, {
        kind: 'version',
        value,
        title: `Minecraft ${value} texture packs`,
        intro: `Texture packs for Minecraft ${value}. A pack lists here when its Bedrock version, Java version or a tag is ${value}.`,
        libraryHref: `/packs?version=${encodeURIComponent(value)}`,
        filter: buildPackFilter({ version: value }),
    });
});

router.get('/resolution/:value', (req, res, next) => {
    const value = cleanResolution(req.params.value);
    if (!value) return next();
    const label = value.toUpperCase();
    return renderHub(req, res, next, {
        kind: 'resolution',
        value,
        label,
        title: `${label} texture packs`,
        intro: `Minecraft texture packs at ${label} resolution. Pick the size that fits your screen and your computer.`,
        libraryHref: `/packs?resolution=${encodeURIComponent(value)}`,
        filter: buildPackFilter({ resolution: value }),
    });
});

router.get('/tag/:value', (req, res, next) => {
    const value = cleanSlug(req.params.value);
    if (!value) return next();
    return renderHub(req, res, next, {
        kind: 'tag',
        value,
        label: value,
        title: `Texture packs tagged ${value}`,
        intro: `Texture packs with the tag ${value}. Tags describe the look, the play style or the version of a pack.`,
        libraryHref: `/search?q=${encodeURIComponent(value)}`,
        filter: buildPackFilter({ tag: value }),
    });
});

module.exports = router;
