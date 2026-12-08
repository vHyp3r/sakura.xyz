const express = require('express');
const { getPublicProfile } = require('../src/services/accountService');
const { getAccountSession } = require('../src/services/accountAuth');
const { describeAppearance } = require('../src/services/cosmetics');

const router = express.Router();

function renderNotFound(res) {
  return res.status(404).render('error', {
    title: 'Profile Not Found',
    message: 'That creator profile could not be found.',
    status: 404,
  });
}

// Read-only profile: identity, rank, badges and the cosmetics the account has
// equipped. The owner can still open their own page when they are not
// discoverable, so the privacy flag hides them from everyone else only.
router.get('/:username', async (req, res, next) => {
  try {
    const profile = await getPublicProfile(req.params.username);
    if (!profile) return renderNotFound(res);

    const session = getAccountSession(req);
    const isOwner = Boolean(session && session.username === profile.username);
    if (!profile.discoverable && !isOwner) return renderNotFound(res);

    res.render('profile/public', {
      title: `${profile.displayName} — sakura.xyz`,
      active: '',
      profile,
      appearance: describeAppearance(profile),
      isOwner,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
