const express = require('express');
const { getPublicProfile } = require('../src/services/accountService');
const { getAccountSession } = require('../src/services/accountAuth');
const { creatorStats } = require('../src/services/studioService');
const { describeAppearance } = require('../src/services/cosmetics');
const { cssVariablesForCosmetic, backgroundCssForSettings } = require('../src/services/themeSite');

const router = express.Router();

function renderNotFound(res) {
  return res.status(404).render('error', {
    title: 'Profile Not Found',
    message: 'That creator profile could not be found.',
    status: 404,
  });
}

// Read-only profile: identity, rank, badges and the cosmetics the account has
// equipped. The `discoverable` flag only controls the "Find people" listing, so
// a profile shared by link always opens; hiding it here too would silently break
// links the owner handed out.
router.get('/:username', async (req, res, next) => {
  try {
    const profile = await getPublicProfile(req.params.username);
    if (!profile) return renderNotFound(res);

    const session = getAccountSession(req);
    const isOwner = Boolean(session && session.username === profile.username);
    const creator = await creatorStats(profile.username, session && session.accountId).catch(() => null);

    let appearance = null;
    let themePalette = null;
    let themeStyles = '';
    try {
      appearance = await describeAppearance(profile);
      const theme = appearance && appearance.theme ? appearance.theme : null;
      if (theme) {
        themePalette = cssVariablesForCosmetic(theme);
        const parts = [];
        if (themePalette['--accent']) parts.push(`--accent:${themePalette['--accent']}`);
        if (themePalette['--accent-rgb']) parts.push(`--accent-rgb:${themePalette['--accent-rgb']}`);
        if (themePalette['--soft-rgb']) parts.push(`--soft-rgb:${themePalette['--soft-rgb']}`);
        if (themePalette['--bg-base']) parts.push(`--bg-base:${themePalette['--bg-base']}`);
        if (themePalette['--bg-base-top']) parts.push(`--bg-base-top:${themePalette['--bg-base-top']}`);
        if (themePalette['--bg-image']) parts.push(`--bg-image:${themePalette['--bg-image']}`);
        const backgroundVars = backgroundCssForSettings(profile.profileBackgroundSettings, themePalette['--bg-image']);
        Object.entries(backgroundVars).forEach(([key, value]) => {
          if (value !== undefined && value !== null && value !== '') {
            parts.push(`${key}:${value}`);
            themePalette[key] = value;
          }
        });
        if (themePalette['--btn-fill']) parts.push(`--btn-fill:${themePalette['--btn-fill']}`);
        if (themePalette['--btn-border']) parts.push(`--btn-border:${themePalette['--btn-border']}`);
        if (themePalette['--btn-text']) parts.push(`--btn-text:${themePalette['--btn-text']}`);
        if (themePalette['--btn-fill-hover']) parts.push(`--btn-fill-hover:${themePalette['--btn-fill-hover']}`);
        if (themePalette['--btn-border-hover']) parts.push(`--btn-border-hover:${themePalette['--btn-border-hover']}`);
        if (themePalette['--card']) parts.push(`--card:${themePalette['--card']}`);
        if (themePalette['--input']) parts.push(`--input:${themePalette['--input']}`);
        if (themePalette['--input-border']) parts.push(`--input-border:${themePalette['--input-border']}`);
        if (themePalette['--input-focus-border']) parts.push(`--input-focus-border:${themePalette['--input-focus-border']}`);
        if (themePalette['--input-focus-ring']) parts.push(`--input-focus-ring:${themePalette['--input-focus-ring']}`);
        if (themePalette['--muted']) parts.push(`--muted:${themePalette['--muted']}`);
        if (themePalette['--line']) parts.push(`--line:${themePalette['--line']}`);
        if (themePalette['--ink']) parts.push(`--ink:${themePalette['--ink']}`);
        if (parts.length) {
          themeStyles = `:root{${parts.join(';')}` + '}';
        }
      }
    } catch (appearanceError) {
      console.error('public profile appearance read failed for', req.params.username, ':', appearanceError.message);
    }

    res.render('profile/public', {
      title: `${profile.displayName} — sakura.xyz`,
      active: 'profile',
      profile,
      appearance,
      isOwner,
      creator,
      signedIn: Boolean(session),
      themeStyles,
      themePalette,
      themeId: appearance && appearance.theme ? String(profile.profileTheme || '') : '',
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
