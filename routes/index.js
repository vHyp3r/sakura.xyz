const express = require('express');
const { getPacks } = require('../src/services/packService');
const router = express.Router();

// Home page
router.get('/', async (req, res, next) => {
  try {
    // Only the six cards the page shows, not the whole library.
    const packs = await getPacks({ limit: 6 });
    res.render('index', {
      title: 'Sakura.xyz — Minecraft Texture Pack Gallery',
      packs,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
