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

module.exports = {
  cssVariablesForCosmetic,
  cssVariablesForShopItem,
  paletteForCosmetic: sitePaletteForCosmetic,
  paletteForShopItem: sitePaletteForShopItem,
};
