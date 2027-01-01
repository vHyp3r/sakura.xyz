const express = require('express');
const path = require('path');
const fs = require('fs');
const {
    browsePacks,
    countBrowsePacks,
    buildPackFilter,
    normalizeSort,
    readLibraryFilters,
    getLibraryFilterOptions,
    recordImpressions,
    categoryLabel,
    playLabel,
    SORT_OPTIONS,
    getPackById,
    getPackThumbnailSource,
    getPackFileStream,
    getThumbnailStream,
    getMyRatings,
    hasStoredThumbnail,
    thumbnailFallback,
    packGallery,
    packMainImageId,
    packVideos,
    isPackOwner,
    getVideoStream,
    incrementDownloads,
    isPackApproved,
    setPackRating,
    summarizeRatings,
} = require('../src/services/packService');
const csrfProtection = require('../src/lib/csrfProtection');
const { getAccountSession } = require('../src/services/accountAuth');
const { getAdminSession } = require('../src/services/adminAuth');
const { countPackFavorites, getAccountById } = require('../src/services/accountService');
const { canDownload, packAccessType } = require('../src/services/entitlements');
const { getClaimedPackIds } = require('../src/services/vaultService');
const { PAGE_SIZE, buildPagination, readPage } = require('../src/lib/pagination');
const { creatorStats, listPackUpdates, listPackReports, logPackEvent } = require('../src/services/studioService');
const router = express.Router();

// Pending and rejected packs are visible only to their uploader and to admins
// reviewing the queue, so a shared link cannot leak an unmoderated pack.
function canViewUnapproved(pack, req) {
    if (getAdminSession(req)) return true;
    return isPackOwner(pack, getAccountSession(req));
}

// The viewer fields that canDownload checks: account id, admin flag and the
// members' packs this account has claimed.
async function downloadViewer(req, session = getAccountSession(req)) {
    const context = { accountId: '', isAdmin: Boolean(getAdminSession(req)), memberClaimPackIds: [] };
    if (session && session.accountId) {
        context.accountId = String(session.accountId);
        context.memberClaimPackIds = await getClaimedPackIds(session.accountId).catch(() => []);
    }
    return context;
}

function renderNotFound(res) {
    return res.status(404).render('error', {
        title: 'Pack Not Found',
        message: 'The requested texture pack could not be found.',
        status: 404,
    });
}

const SORT_TITLES = Object.fromEntries(SORT_OPTIONS.map((option) => [option.value, option.label]));

// The filter form, sort chips and page links keep every other choice. Default
// values are left out so a plain library URL stays /packs.
function queryBuilder(filters, sort) {
    return (changes = {}) => {
        const merged = { ...filters, sort, ...changes };
        const params = new URLSearchParams();
        ['play', 'category', 'resolution', 'version'].forEach((key) => {
            if (merged[key]) params.set(key, merged[key]);
        });
        if (merged.sort && merged.sort !== 'newest') params.set('sort', merged.sort);
        const page = Number(merged.page);
        if (Number.isFinite(page) && page > 1) params.set('page', String(page));
        return params.toString();
    };
}

router.get('/', async (req, res, next) => {
    try {
        const filters = readLibraryFilters(req.query);
        const sort = normalizeSort(req.query.sort);
        const filter = buildPackFilter(filters);
        // Count first so ?page= can be clamped to the last page that exists.
        const total = await countBrowsePacks(filter, { sort });
        const pagination = buildPagination({ page: readPage(req.query.page), total, pageSize: PAGE_SIZE });
        const skip = (pagination.page - 1) * PAGE_SIZE;
        const packs = await browsePacks({ filter, sort, limit: PAGE_SIZE, skip });
        // A card shown on the page counts as an impression for the trending score.
        await recordImpressions(packs.map((pack) => pack._id));

        // The viewer's own vote for this page, so a card can show what they gave.
        const session = getAccountSession(req);
        const myRatings = session
            ? await getMyRatings(packs.map((pack) => pack._id), session.accountId).catch(() => new Map())
            : new Map();

        const options = await getLibraryFilterOptions();
        const makeQuery = queryBuilder(filters, sort);
        const activeLabels = {
            play: (value) => `Play style: ${playLabel(value)}`,
            category: (value) => `Category: ${categoryLabel(value)}`,
            resolution: (value) => `Resolution: ${value.toUpperCase()}`,
            version: (value) => `Version: ${value}`,
        };
        const activeFilters = Object.keys(activeLabels)
            .filter((key) => filters[key])
            .map((key) => ({
                key,
                value: filters[key],
                label: activeLabels[key](filters[key]),
                remove: `?${makeQuery({ [key]: '', page: 1 })}`,
            }));

        const filtered = activeFilters.length > 0;
        const heading = filtered
            ? 'Filtered texture packs'
            : (sort === 'newest' ? 'All texture packs' : `${SORT_TITLES[sort]} texture packs`);
        const pageSuffix = pagination.page > 1 ? ` — page ${pagination.page}` : '';

        res.render('packs/index', {
            title: `${heading}${pageSuffix} | Sakura`,
            active: 'packs',
            packs,
            pagination,
            total,
            filters,
            sort,
            sortOptions: SORT_OPTIONS,
            playLabel,
            options,
            makeQuery,
            activeFilters,
            filtered,
            myRatings,
        });
    } catch (error) {
        next(error);
    }
});

// Social crawlers need absolute URLs, a plain-text description and a raster
// image, so shared pack links render a card instead of a bare URL.
function buildShareMeta(pack, siteUrl) {
    const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const fallback = [clean(pack.resolution), clean(pack.category) || 'Minecraft', 'texture pack by', clean(pack.uploader) || 'Anonymous']
        .filter(Boolean)
        .join(' ');
    const base = clean(pack.description) || fallback;
    const trailers = [];
    if (pack.resolution && clean(pack.description)) trailers.push(pack.resolution);
    if (pack.downloads) trailers.push(`${Number(pack.downloads).toLocaleString()} downloads`);
    let description = `${base}${trailers.length ? ` · ${trailers.join(' · ')}` : ''}`.replace(/\s+/g, ' ').trim();
    if (description.length > 200) description = `${description.slice(0, 199).trimEnd()}…`;

    return {
        url: `${siteUrl}/packs/${pack._id}`,
        title: clean(pack.name),
        description,
        // Packs without a stored thumbnail fall back to a branded raster banner;
        // the SVG default is not rendered by most social crawlers.
        image: hasStoredThumbnail(pack)
            ? `${siteUrl}/packs/${pack._id}/thumbnail`
            : `${siteUrl}/images/social-default.jpg`,
    };
}

router.get('/:id', csrfProtection, async (req, res, next) => {
    try {
        const pack = await getPackById(req.params.id);
        if (!pack) {
        return renderNotFound(res);
    }
    if (!isPackApproved(pack) && !canViewUnapproved(pack, req)) {
        return renderNotFound(res);
    }
    const filePath = pack.file
        ? path.join(__dirname, '..', 'public', pack.file.replace(/^\//, ''))
        : null;
    const owner = pack.uploaderId ? await getAccountById(pack.uploaderId) : null;
    const session = getAccountSession(req);
    const isOwner = isPackOwner(pack, session);
    const storedFile = await getPackFileStream(pack.fileStorageId);

    // Stars and the favorite button show their real state before any script
    // runs: the average and count come from the pack, the viewer's rating and
    // favorite state from their account. A slow or broken account database
    // must not hide the pack, so its part falls back to "no account".
    const viewer = session ? await getAccountById(session.accountId).catch(() => null) : null;
    const accessViewer = await downloadViewer(req, session);
    const downloadAccess = canDownload(pack, accessViewer);
    const rating = summarizeRatings(pack, session && session.accountId);
    const favorited = Boolean(viewer && Array.isArray(viewer.savedPacks)
        && viewer.savedPacks.map(String).includes(String(pack._id)));
    const favoriteCount = await countPackFavorites(pack._id).catch(() => 0);
    const creatorUsername = owner && owner.username ? owner.username : '';
    const creator = creatorUsername
        ? await creatorStats(creatorUsername, session && session.accountId).catch(() => null)
        : null;
    const updates = await listPackUpdates(pack._id).catch(() => []);
    const canViewReports = Boolean(isOwner || getAdminSession(req));
    const reports = canViewReports ? await listPackReports(pack._id).catch(() => []) : [];

    res.render('packs/detail', {
        title: pack.name,
        active: 'packs',
        pack,
        owner,
        isOwner,
        creator,
        updates,
        reports,
        canViewReports,
        rating,
        favorited,
        favoriteCount,
        signedIn: Boolean(session),
        downloadAccess,
        accessType: packAccessType(pack),
        gallery: packGallery(pack),
        videos: packVideos(pack),
        mainImageId: packMainImageId(pack),
        share: buildShareMeta(pack, res.locals.siteUrl),
        noindex: !isPackApproved(pack),
        fileAvailable: Boolean((filePath && fs.existsSync(filePath)) || storedFile),
        // The stars work without a script, so the page carries a token for the
        // form that posts the vote.
        csrfToken: req.csrfToken(),
    });
    } catch (error) {
        next(error);
    }
});

// The no-script path for a vote: one value in a form, then back to the page.
// The page script uses the JSON route instead.
router.post('/:id/rate', csrfProtection, async (req, res, next) => {
    try {
        const pack = await getPackById(req.params.id);
        if (!pack) return renderNotFound(res);
        const session = getAccountSession(req);
        if (!session) return res.redirect(`/login?returnTo=${encodeURIComponent(`/packs/${pack._id}`)}`);
        // The owner cannot rate their own pack, as on the JSON route.
        if (isPackOwner(pack, session)) {
            return res.redirect(`/packs/${pack._id}`);
        }

        const value = Number(req.body.value);
        if (!Number.isInteger(value) || value < 0 || value > 5) {
            return res.redirect(`/packs/${pack._id}`);
        }

        const voter = await getAccountById(session.accountId);
        await setPackRating(pack._id, session.accountId, value, { voterCreatedAt: voter && voter.createdAt });
        return res.redirect(`/packs/${pack._id}`);
    } catch (error) {
        return next(error);
    }
});

router.get('/:id/download', async (req, res, next) => {
    try {
        const pack = await getPackById(req.params.id);
        if (!pack) {
        return res.status(404).send('Pack file not found.');
    }
        // Rejected packs cannot be downloaded by anyone, including the uploader;
        // pending packs stay downloadable so the owner can check their own file.
        const downloadable = isPackApproved(pack)
            || (pack.status === 'pending' && canViewUnapproved(pack, req));
        if (!downloadable) {
            return res.status(404).send('Pack file not found.');
        }

        // One access check for free, members' and (later) paid packs. Pending
        // owners and admins already passed the visibility check above.
        const session = getAccountSession(req);
        const accessViewer = await downloadViewer(req, session);
        const access = canDownload(pack, accessViewer);
        if (!access.allowed) {
            if (access.reason === 'members_only') {
                if (!session) {
                    return res.redirect(`/login?returnTo=${encodeURIComponent(`/packs/${pack._id}`)}`);
                }
                return res.status(403).render('error', {
                    title: 'Members only',
                    message: "This pack is in the Members' vault. Claim it at /texture-packs/members, then download it again.",
                    status: 403,
                });
            }
            if (access.reason === 'purchase_required') {
                return res.status(403).render('error', {
                    title: 'Pack not unlocked',
                    message: 'This pack must be bought before you can download it.',
                    status: 403,
                });
            }
            return res.status(404).send('Pack file not found.');
        }

        const isJava = req.query.edition === 'java';
        const fileStorageId = isJava ? pack.javaFileStorageId : pack.fileStorageId;
        const storedPath = isJava ? pack.javaFile : pack.file;
        const originalFileName = isJava ? pack.originalJavaFileName : pack.originalFileName;
        const filePath = storedPath
            ? path.join(__dirname, '..', 'public', storedPath.replace(/^\//, ''))
            : null;
        if (filePath && fs.existsSync(filePath)) {
            await incrementDownloads(pack._id);
            await logPackEvent(pack, 'download');
            return res.download(filePath, path.basename(filePath), (error) => {
                if (error && !res.headersSent) next(error);
            });
        }

        const storedFile = await getPackFileStream(fileStorageId);
        if (!storedFile) {
            return res.status(404).render('error', {
                title: 'Pack File Unavailable',
                message: 'This pack is listed in the gallery, but its download file is no longer available.',
            });
        }

        await incrementDownloads(pack._id);
        await logPackEvent(pack, 'download');
        res.setHeader('Content-Type', storedFile.file.contentType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${path.basename(originalFileName || storedFile.file.filename)}"`);
        storedFile.bucket.openDownloadStream(storedFile.file._id).on('error', next).pipe(res);
    } catch (error) {
        next(error);
    }
});

// Thumbnails are streamed from their own GridFS bucket, so pages reference this
// route instead of embedding image bytes in every list of packs.
router.get('/:id/thumbnail', async (req, res, next) => {
    try {
        // The thumbnail route needs the old inline image bytes; every other
        // page skips that large field.
        const pack = await getPackThumbnailSource(req.params.id);
        if (!pack) return res.status(404).end();
        if (!isPackApproved(pack) && !canViewUnapproved(pack, req)) return res.status(404).end();

        const stored = pack.thumbnailStorageId
            ? await getThumbnailStream(pack.thumbnailStorageId)
            : null;
        if (stored) {
            const { bucket, file } = stored;
            res.setHeader('Content-Type', file.contentType || 'application/octet-stream');
            if (file.length) res.setHeader('Content-Length', String(file.length));
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return bucket.openDownloadStream(file._id).on('error', next).pipe(res);
        }

        // Transitional: packs written before thumbnails moved to GridFS still
        // carry a data URI until scripts/migrate-thumbnails.js has run.
        if (pack.thumbnailData) {
            const match = /^data:([^;]+);base64,([a-z0-9+/=\s]+)$/i.exec(pack.thumbnailData);
            if (match) {
                res.setHeader('Content-Type', match[1]);
                res.setHeader('Cache-Control', 'public, max-age=86400');
                return res.send(Buffer.from(match[2].replace(/\s+/g, ''), 'base64'));
            }
        }

        return res.redirect(thumbnailFallback(pack));
    } catch (error) {
        return next(error);
    }
});

// Extra gallery pictures for the pack page, streamed from the same GridFS
// bucket as the thumbnail. Only pictures listed on the pack are served.
router.get('/:id/gallery/:imageId', async (req, res, next) => {
    try {
        const pack = await getPackById(req.params.id);
        if (!pack) return res.status(404).end();
        if (!isPackApproved(pack) && !canViewUnapproved(pack, req)) return res.status(404).end();
        const image = (pack.galleryImages || []).find((item) => String(item.storageId) === String(req.params.imageId));
        if (!image) return res.status(404).end();

        const stored = await getThumbnailStream(image.storageId);
        if (!stored) return res.status(404).end();
        const { bucket, file } = stored;
        res.setHeader('Content-Type', file.contentType || image.contentType || 'image/jpeg');
        if (file.length) res.setHeader('Content-Length', String(file.length));
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return bucket.openDownloadStream(file._id).on('error', next).pipe(res);
    } catch (error) {
        return next(error);
    }
});

// Showcase videos for the pack preview, streamed from the packVideos GridFS
// bucket. Range requests are answered so the browser can seek the video.
router.get('/:id/video/:videoId', async (req, res, next) => {
    try {
        const pack = await getPackById(req.params.id);
        if (!pack) return res.status(404).end();
        if (!isPackApproved(pack) && !canViewUnapproved(pack, req)) return res.status(404).end();
        const video = (pack.galleryVideos || []).find((item) => String(item.storageId) === String(req.params.videoId));
        if (!video) return res.status(404).end();

        const stored = await getVideoStream(video.storageId);
        if (!stored) return res.status(404).end();
        const { bucket, file } = stored;
        const total = file.length || 0;
        res.setHeader('Content-Type', file.contentType || video.contentType || 'video/mp4');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=86400');

        const range = req.headers.range;
        if (range && total) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range);
            if (match && (match[1] !== '' || match[2] !== '')) {
                let start = match[1] === '' ? Math.max(0, total - Number(match[2])) : Number(match[1]);
                let end = match[1] === '' || match[2] === '' ? total - 1 : Math.min(Number(match[2]), total - 1);
                if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
                    res.setHeader('Content-Range', `bytes */${total}`);
                    return res.status(416).end();
                }
                res.status(206);
                res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
                res.setHeader('Content-Length', String(end - start + 1));
                return bucket.openDownloadStream(file._id, { start, end: end + 1 }).on('error', next).pipe(res);
            }
        }

        if (total) res.setHeader('Content-Length', String(total));
        return bucket.openDownloadStream(file._id).on('error', next).pipe(res);
    } catch (error) {
        return next(error);
    }
});

module.exports = router;