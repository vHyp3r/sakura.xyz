const express = require('express');
const { getRandomPack } = require('../src/services/packService');
const router = express.Router();

// Random page - redirect to a random pack
router.get('/', async (req, res, next) => {
    try {
        const randomPack = await getRandomPack();
        if (!randomPack) {
            return res.status(404).render('error', {
                title: 'No Packs Available',
                message: 'Upload a texture pack before opening a random pack.',
            });
        }

        return res.redirect(`/packs/${randomPack._id}`);
    } catch (error) {
        return next(error);
    }
});

module.exports = router;
