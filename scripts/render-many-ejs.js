process.env.PORT = '3993';
process.env.NODE_OPTIONS = '--max-old-space-size=256';
const ejs = require('ejs');
const fs = require('fs');
const views = fs.readdirSync(process.cwd() + '/views');
const ejsViews = views.filter((f) => f.endsWith('.ejs') && f !== 'partials/head.ejs');
const headTemplate = fs.readFileSync(process.cwd() + '/views/partials/head.ejs', 'utf8');

const cases = [
  { title: 'Test', locals: { appearance: { theme: { accent: '#d765e6' } } } },
  { title: 'Test', locals: { appearance: null } },
  { title: 'Test', themeColor: '#ffffff' },
  { title: 'Test', themeColor: 'rgba(236,72,153,.12)' },
  { title: 'Test', themeColor: '#fff' },
  { title: 'Test', themeColor: '#0b0b10' },
  { title: 'Test', locals: { appearance: {} } },
  { title: 'Test', locals: {} },
  { title: 'Test' },
];

const htmlMatchThemeColor = (html) => {
  const m = html.match(/<meta name="theme-color" content="([^"]+)"/);
  return m ? m[1] : null;
};

let passed = 0;
let failed = 0;
const includes = {
  'partials/nav': fs.readFileSync(process.cwd() + '/views/partials/nav.ejs', 'utf8'),
  'partials/head': fs.readFileSync(process.cwd() + '/views/partials/head.ejs', 'utf8'),
};
const THEME_STYLES_PLACEHOLDER = ':root{--accent:#ec4899;--accent-rgb:236,72,153;--soft-rgb:255,228,240;--bg-base:#0b0b10;--bg-base-top:#0b0b10;--btn-fill:rgba(236,72,153,0.12);--btn-border:rgba(236,72,153,0.45);--btn-text:#f9a8d4;--btn-fill-hover:rgba(236,72,153,0.20);--btn-border-hover:rgba(236,72,153,0.7);--card:rgba(15,14,22,0.88);--input:rgba(255,255,255,0.04);--input-border:rgba(255,255,255,0.10);--input-focus-border:rgba(236,72,153,0.6);--input-focus-ring:rgba(236,72,153,0.15);--muted:#9ca3af;--line:rgba(255,255,255,0.08);--ink:#f9fafb}';


const render = (templatePath, locals, optsOverrides) => {
  const template = fs.readFileSync(templatePath, 'utf8');
  const opts = Object.assign({}, locals, {
    csrfToken: 'tok',
    account: { username: 'testuser' },
    quota: { remainingCount: 10, maxCount: 10, usedMb: 1, maxMb: 100 },
    packName: 'test pack',
    fileName: 'test.zip',
    thumbnail: true,
    title: 'Test',
    active: 'upload',
    tags: ['all'],
    recentPacks: [],
    packs: [],
    retryUrl: '/',
    retryLabel: 'Try again',
    message: 'Not found',
    themeStyles: THEME_STYLES_PLACEHOLDER,
  }, includes, optsOverrides || {});
  return ejs.render(template, opts, { views: process.cwd() + '/views', filename: templatePath });

};

const perFileResults = ejsViews.map((file) => {
  const templatePath = process.cwd() + '/views/' + file;
  const results = [];
  try {
    cases.forEach((c, i) => {
      try {
        const html = render(templatePath, c);
        const expected = c.locals?.appearance?.theme?.accent || c.themeColor || null;
        const actual = htmlMatchThemeColor(html);
        const ok = expected ? actual === expected : actual === '#0b0b10';
        results.push({ case: i, expected, actual, ok });
        if (ok) passed += 1; else failed += 1;
      } catch (e) {
        results.push({ case: i, expected: null, actual: null, ok: false, err: e.message });
        failed += 1;
      }
    });
  } catch (e) {
    results.push({ case: null, expected: null, actual: null, ok: false, skip: e.message });
    failed += 1;
  }
  return { file, results };
});

const failurePretty = (x, brief) => {
  if (brief) {
    if (x.err) return 'ejs err';
    if (x.skip) return 'ejs skip';
    if (x.expected === null && x.actual === '#0b0b10') return 'default';
    if (x.expected === null && !x.actual) return 'no theme-color';
    if (x.expected === null) return 'actual=' + x.actual;
    if (x.actual === null) return 'null actual';
    if (x.actual === x.expected) return 'ok';
    return 'mismatch';
  }
  if (x.err) return 'ERR:' + x.err;
  if (x.skip) return 'SKIP:' + x.skip;
  if (!x.expected && !x.actual) return 'MISSING';
  if (x.expected === null && x.actual === '#0b0b10') return 'OK_DEFAULT';
  if (x.expected === null && !x.actual) return 'NO_THEME_COLOR';
  if (x.expected === null) return 'ACTUAL=' + x.actual;
  if (x.actual === null) return 'NULL_ACTUAL';
  if (x.actual === x.expected) return 'OK';
  return 'MISMATCH expected=' + x.expected + ' actual=' + x.actual;
};

console.log('passed=' + passed + ' failed=' + failed);
perFileResults.forEach((r) => {
  const anyFailure = r.results.some((x) => !x.ok);
  if (anyFailure) {
    console.log('FILE_FAILURES', r.file);
    r.results.forEach((x) => {
      if (!x.ok) console.log('  CASE', x.case, failurePretty(x, true));
    });
  }
});
