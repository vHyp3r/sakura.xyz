// Build the site theme palette for the root layout from a cosmetic or shop
// item. The layout writes the result into :root inline styles, and the shared
// CSS file reads it.
const { sitePaletteForCosmetic, sitePaletteForShopItem, themePaletteForCss } =
  require('./shopCatalog');

// Turn a cosmetic object into the CSS variable block for <html data-theme>.
function cssVariablesForCosmetic(cosmetic) {
  const palette = sitePaletteForCosmetic(cosmetic);
  return themePaletteForCss(palette);
}

// Turn a shop item document into the CSS variable block for <html data-theme>.
function cssVariablesForShopItem(item) {
  const palette = sitePaletteForShopItem(item);
  return themePaletteForCss(palette);
}

// Background fit choices. Each maps to the CSS background longhands.
const BACKGROUND_FITS = {
  fill: { size: 'cover', position: 'center', repeat: 'no-repeat' },
  fit: { size: 'contain', position: 'center', repeat: 'no-repeat' },
  tile: { size: 'auto', position: 'top left', repeat: 'repeat' },
  center: { size: 'auto', position: 'center', repeat: 'no-repeat' },
};

function safeBackgroundImage(value) {
  const image = String(value || '').trim();
  if (!image) return '';
  return /^(?:https?:\/\/\S+|\/api\/profile-backgrounds\/[a-f0-9]{24}|\/images\/themes\/[a-z0-9-]+\.webp)$/i.test(image) ? image : '';
}

// Turn the saved background controls into CSS variables. `themeImage` is the
// CSS url(...) value of the equipped theme artwork, or 'none'.
function backgroundCssForSettings(settings, themeImage) {
  const value = settings && typeof settings === 'object' ? settings : null;
  if (!value) return {};
  const vars = {};
  const mode = ['theme', 'image', 'off'].includes(value.mode) ? value.mode : 'theme';
  const themeUrl = typeof themeImage === 'string' && themeImage ? themeImage : 'none';
  if (mode === 'off') {
    vars['--bg-image'] = 'none';
  } else if (mode === 'image') {
    const image = safeBackgroundImage(value.image);
    vars['--bg-image'] = image ? `url("${image}")` : themeUrl;
  } else {
    vars['--bg-image'] = themeUrl;
  }

  const fit = BACKGROUND_FITS[value.fit] ? BACKGROUND_FITS[value.fit] : BACKGROUND_FITS.fill;
  vars['--bg-size'] = fit.size;
  vars['--bg-position'] = fit.position;
  vars['--bg-repeat'] = fit.repeat;

  if (value.dim !== null && value.dim !== undefined && value.dim !== '' && Number.isFinite(Number(value.dim))) {
    const dim = Math.min(90, Math.max(0, Math.round(Number(value.dim))));
    vars['--bg-scrim-user'] = `rgba(8,8,12,${(dim / 100).toFixed(2)})`;
  }
  if (value.blur !== null && value.blur !== undefined && value.blur !== '' && Number.isFinite(Number(value.blur))) {
    const blur = Math.min(30, Math.max(0, Math.round(Number(value.blur))));
    vars['--bg-blur'] = `${blur}px`;
    vars['--bg-blur-scale'] = blur > 0 ? '1.08' : '1';
  }
  return vars;
}

module.exports = {
  BACKGROUND_FITS,
  backgroundCssForSettings,
  cssVariablesForCosmetic,
  cssVariablesForShopItem,
  paletteForCosmetic: sitePaletteForCosmetic,
  paletteForShopItem: sitePaletteForShopItem,
};
