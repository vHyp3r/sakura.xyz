// Render tests for the library filters and the hub pages.
//
// These build the templates with plain locals, so a broken filter, sort link
// or hub template fails here without a database.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ejs = require('ejs');

const root = path.join(__dirname, '..');

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest' },
  { value: 'trending', label: 'Trending' },
  { value: 'downloads', label: 'Most downloaded' },
  { value: 'views', label: 'Most viewed' },
  { value: 'likes', label: 'Most liked' },
  { value: 'rated', label: 'Top rated' },
];

const OPTIONS = {
  categories: [{ value: 'pvp', label: 'PvP', count: 4 }, { value: 'bedwars', label: 'Bedwars', count: 1 }],
  playStyles: [
    { value: 'pvp', label: 'PvP', count: 4 },
    { value: 'crystal', label: 'Crystal PvP', count: 2 },
  ],
  resolutions: [{ value: '16x', label: '16X', count: 3 }, { value: '32x', label: '32X', count: 1 }],
  versions: [{ value: '1.21.4', count: 2 }, { value: '1.20.6', count: 1 }],
  tags: [{ value: 'low-fire', count: 1 }],
};

function render(template, locals) {
  return new Promise((resolve, reject) => {
    ejs.renderFile(path.join(root, 'views', template), locals, {}, (error, html) => {
      if (error) reject(error);
      else resolve(html);
    });
  });
}

function makePack(overrides = {}) {
  return {
    _id: '65f1a2b3c4d5e6f708192a3b',
    name: 'Crystal Night 32x',
    category: 'pvp',
    resolution: '32x',
    tags: ['pvp', 'crystal'],
    uploader: 'hanami',
    downloads: 20,
    views: 900,
    ratings: [],
    ratingAverage: 0,
    ratingCount: 0,
    createdAt: new Date('2026-12-20'),
    ...overrides,
  };
}

test('the library page renders filters, sort links and page links that keep every choice', async () => {
  const filters = { play: 'crystal', category: 'pvp', resolution: '16x', version: '1.21.4' };
  const sort = 'downloads';
  const makeQuery = (changes = {}) => {
    const merged = { ...filters, sort, ...changes };
    const params = new URLSearchParams();
    ['play', 'category', 'resolution', 'version'].forEach((key) => {
      if (merged[key]) params.set(key, merged[key]);
    });
    if (merged.sort && merged.sort !== 'newest') params.set('sort', merged.sort);
    if (Number(merged.page) > 1) params.set('page', String(merged.page));
    return params.toString();
  };

  const html = await render('packs/index.ejs', {
    title: 'Filtered texture packs | Sakura',
    active: 'packs',
    packs: [makePack()],
    pagination: { page: 1, limit: 24, total: 30, totalPages: 2, hasPrev: false, hasNext: true },
    total: 30,
    filters,
    sort,
    sortOptions: SORT_OPTIONS,
    playLabel: (value) => (value === 'crystal' ? 'Crystal PvP' : value),
    options: OPTIONS,
    makeQuery,
    activeFilters: [{
      key: 'play',
      label: 'Play style: Crystal PvP',
      remove: `?${makeQuery({ play: '', page: 1 })}`,
    }],
    filtered: true,
    myRatings: new Map(),
    thumbnailUrl: () => '/images/default-thumbnail.svg',
  });

  // The form posts to the library and carries the filter selects with the
  // current choices selected.
  assert.match(html, /action="\/packs" method="GET"/);
  assert.match(html, /<input type="hidden" name="sort" value="downloads">/);
  assert.match(html, /<option value="crystal" selected>Crystal PvP \(2\)<\/option>/);
  assert.match(html, /<option value="pvp" selected>PvP \(4\)<\/option>/);
  assert.match(html, /<option value="16x" selected>16X \(3\)<\/option>/);
  assert.match(html, /<option value="1\.21\.4" selected>1\.21\.4 \(2\)<\/option>/);

  // Sort chips keep the filters; the current sort is marked.
  assert.match(html, /href="\?play=crystal&amp;category=pvp&amp;resolution=16x&amp;version=1\.21\.4&amp;sort=trending"/);
  assert.match(html, /class="chip active" aria-current="page">Most downloaded/);

  // The active filter chip removes only its own filter.
  assert.match(html, /Play style: Crystal PvP ×/);
  assert.match(html, /href="\?category=pvp&amp;resolution=16x&amp;version=1\.21\.4&amp;sort=downloads"/);

  // The next link keeps filters and sort.
  assert.match(html, /href="\?play=crystal&amp;category=pvp&amp;resolution=16x&amp;version=1\.21\.4&amp;sort=downloads&amp;page=2"/);
  assert.match(html, /Crystal Night 32x/);
});

test('the library page shows a clear message when filters match nothing', async () => {
  const html = await render('packs/index.ejs', {
    title: 'Filtered texture packs | Sakura',
    active: 'packs',
    packs: [],
    pagination: { page: 1, limit: 24, total: 0, totalPages: 0, hasPrev: false, hasNext: false },
    total: 0,
    filters: { play: 'sumo', category: '', resolution: '', version: '' },
    sort: 'newest',
    sortOptions: SORT_OPTIONS,
    playLabel: () => 'Sumo',
    options: OPTIONS,
    makeQuery: () => '',
    activeFilters: [{ key: 'play', label: 'Play style: Sumo', remove: '?' }],
    filtered: true,
    myRatings: new Map(),
    thumbnailUrl: () => '/images/default-thumbnail.svg',
  });

  assert.match(html, /No packs match these filters/);
  assert.match(html, /href="\/packs" class="btn-secondary mt-6">Clear filters/);
});

test('a hub page renders its title, sorted cards, page links and other hubs', async () => {
  const makeQuery = (changes = {}) => {
    const merged = { sort: 'downloads', ...changes };
    const params = new URLSearchParams();
    if (merged.sort && merged.sort !== 'newest') params.set('sort', merged.sort);
    if (Number(merged.page) > 1) params.set('page', String(merged.page));
    return params.toString();
  };

  const html = await render('hubs/show.ejs', {
    title: 'Texture packs tagged low-fire | Sakura',
    active: 'hubs',
    hub: {
      kind: 'tag',
      value: 'low-fire',
      label: 'low-fire',
      title: 'Texture packs tagged low-fire',
      intro: 'Texture packs with the tag low-fire.',
      libraryHref: '/search?q=low-fire',
    },
    sort: 'downloads',
    sortOptions: SORT_OPTIONS,
    packs: [makePack()],
    pagination: { page: 1, limit: 24, total: 30, totalPages: 2, hasPrev: false, hasNext: true },
    total: 30,
    myRatings: new Map(),
    options: OPTIONS,
    makeQuery,
    thumbnailUrl: () => '/images/default-thumbnail.svg',
  });

  assert.match(html, /Texture packs tagged low-fire/);
  assert.match(html, /Crystal Night 32x/);
  assert.match(html, /href="\?sort=trending"/);
  assert.match(html, /class="chip active" aria-current="page">Most downloaded/);
  assert.match(html, /href="\?sort=downloads&amp;page=2"/);
  assert.match(html, /href="\/search\?q=low-fire"/);

  // Other hubs link to every hub kind.
  assert.match(html, /href="\/texture-packs\/category\/pvp"/);
  assert.match(html, /href="\/texture-packs\/resolution\/16x"/);
  assert.match(html, /href="\/texture-packs\/version\/1\.21\.4"/);
  assert.match(html, /href="\/texture-packs\/tag\/low-fire"/);
});

test('the hub index links every hub kind and the play style filter', async () => {
  const html = await render('hubs/index.ejs', {
    title: 'Texture pack hubs | Sakura',
    active: 'hubs',
    total: 42,
    options: OPTIONS,
  });

  assert.match(html, /Texture pack hubs/);
  assert.match(html, /42 packs in the library/);
  assert.match(html, /href="\/texture-packs\/bedrock"/);
  assert.match(html, /href="\/texture-packs\/category\/pvp"/);
  assert.match(html, /href="\/texture-packs\/version\/1\.21\.4"/);
  assert.match(html, /href="\/texture-packs\/resolution\/16x"/);
  assert.match(html, /href="\/texture-packs\/tag\/low-fire"/);
  assert.match(html, /href="\/packs\?play=crystal"/);
});
