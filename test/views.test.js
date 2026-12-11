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

test('a card shows the average, the count and the viewer vote', async () => {
  const html = await render('partials/rating-line.ejs', {
    pack: makePack({ ratingAverage: 4.9, ratingCount: 12 }),
    myVote: 5,
  });

  assert.match(html, /4\.9/);
  assert.match(html, /12 ratings/);
  assert.match(html, /your vote 5/);
});

test('a card without votes says so and shows no viewer vote', async () => {
  const html = await render('partials/rating-line.ejs', {
    pack: makePack({ ratingAverage: 0, ratingCount: 0 }),
  });

  assert.match(html, /No ratings yet/);
  assert.doesNotMatch(html, /your vote/);
});
