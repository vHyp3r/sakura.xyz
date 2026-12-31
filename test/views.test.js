// Render tests for the rating and favorite parts of the views.
//
// These build the templates with plain locals, so a change to a template shows
// up as a failure here instead of on a live page. No database is needed.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ejs = require('ejs');

const root = path.join(__dirname, '..');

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
    name: 'Sakura Bloom 128x',
    category: 'Overlay',
    description: 'A soft pink overlay for Bedrock.',
    resolution: '128x',
    tags: ['sakura', 'pink'],
    uploader: 'hanami',
    uploaderId: 'acc-1',
    downloads: 10,
    views: 20,
    likedBy: [],
    comments: [],
    status: 'approved',
    bedrockVersion: '1.21.0',
    createdAt: new Date('2026-11-02'),
    updatedAt: new Date('2026-12-09'),
    ...overrides,
  };
}

function detailLocals(overrides = {}) {
  const pack = makePack();
  return {
    title: pack.name,
    share: { title: pack.name, description: pack.description, url: 'https://sakura.xyz/packs/x', image: 'https://sakura.xyz/i.jpg' },
    pack,
    thumbnailUrl: () => '/images/default-thumbnail.svg',
    rating: { average: 4.5, count: 2, value: 4 },
    favorited: true,
    favoriteCount: 3,
    signedIn: true,
    fileAvailable: true,
    isOwner: false,
    owner: null,
    csrfToken: 'test-token',
    ...overrides,
  };
}

test('the pack page shows the average, the count, the vote and the favorite', async () => {
  const html = await render('packs/detail.ejs', detailLocals());

  assert.match(html, /4\.5/);
  assert.match(html, /2 ratings/);
  assert.match(html, /Your vote|4/);
  assert.match(html, /♥ Favorited/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /3 favorites/);
  // The no-script form carries the token and this viewer's value.
  assert.match(html, /name="_csrf" value="test-token"/);
  assert.match(html, /<option value="4" selected>4 stars<\/option>/);
  assert.match(html, /Tap the same star again/);
});

test('the pack page invites a visitor to sign in and shows no vote', async () => {
  const html = await render('packs/detail.ejs', detailLocals({
    rating: { average: 0, count: 0, value: 0 },
    favorited: false,
    favoriteCount: 0,
    signedIn: false,
  }));

  assert.match(html, /No ratings yet/);
  assert.match(html, /Sign in<\/a> to rate this pack/);
  assert.match(html, /♡ Favorite/);
  assert.match(html, /0 favorites/);
});

test('the pack owner sees the permanent deletion control', async () => {
  const html = await render('packs/detail.ejs', detailLocals({ isOwner: true }));

  assert.match(html, /id="deletePackButton">Delete this pack/);
  assert.match(html, /This can’t be undone/);
});

test('visitors do not see the pack deletion control', async () => {
  const html = await render('packs/detail.ejs', detailLocals({ isOwner: false }));

  assert.doesNotMatch(html, /deletePackButton/);
});

test('a card shows the average, the count and the viewer vote', async () => {
  const html = await render('partials/rating-line.ejs', {
    pack: makePack({ ratingAverage: 4.9, ratingCount: 12 }),
    myVote: 5,
  });

  assert.match(html, /4\.9/);
  assert.match(html, /12 ratings/);
  assert.match(html, /your vote 5/);
});

test('the favorites page lists the saved packs with the card and a next link', async () => {
  const pack = makePack({ ratingAverage: 4.5, ratingCount: 2 });
  const html = await render('favorites/index.ejs', {
    title: 'Your favorites',
    packs: [pack],
    pagination: { page: 1, limit: 24, total: 30, totalPages: 2, hasPrev: false, hasNext: true },
    total: 30,
    myRatings: new Map([[pack._id, 5]]),
    thumbnailUrl: () => '/images/default-thumbnail.svg',
  });

  assert.match(html, /Your collection/);
  assert.match(html, /Sakura Bloom 128x/);
  assert.match(html, /4\.5/);
  assert.match(html, /your vote 5/);
  assert.match(html, /href="\/favorites\?page=2"/);
});

test('the favorites page invites an account with no favorites to browse', async () => {
  const html = await render('favorites/index.ejs', {
    title: 'Your favorites',
    packs: [],
    pagination: { page: 1, limit: 24, total: 0, totalPages: 0, hasPrev: false, hasNext: false },
    total: 0,
    myRatings: new Map(),
    thumbnailUrl: () => '/images/default-thumbnail.svg',
  });

  assert.match(html, /No favorites yet/);
  assert.match(html, /href="\/packs"/);
});

test('a card without votes says so and shows no viewer vote', async () => {
  const html = await render('partials/rating-line.ejs', {
    pack: makePack({ ratingAverage: 0, ratingCount: 0 }),
  });

  assert.match(html, /No ratings yet/);
  assert.doesNotMatch(html, /your vote/);
});
