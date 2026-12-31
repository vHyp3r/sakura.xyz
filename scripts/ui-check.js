const fs = require('fs');
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const http = require('http');
const mongoose = require('mongoose');
require('dotenv').config();
const PORT = 3118;
const BASE = `http://127.0.0.1:${PORT}`;
const USER = 'uicheck';
const PASS = 'uicheck123';
const UI_PACK_NAME = 'Sakura UI Check Pack';

function waitForServer(timeoutMs = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(`${BASE}/healthz`, (res) => { res.resume(); if (res.statusCode === 200) return resolve(); retry(); });
      req.on('error', retry);
      req.setTimeout(1500, () => { req.destroy(); retry(); });
    };
    const retry = () => { if (Date.now() - started > timeoutMs) reject(new Error('server did not start')); else setTimeout(attempt, 300); };
    attempt();
  });
}

async function cleanup(conn) {
  await conn.client.db('accountInfo_ci_test').collection('accounts').deleteMany({ username: USER });
  await conn.client.db('accountInfo_ci_test').collection('userPurchases').deleteMany({ username: USER });
  await conn.db.collection('userBalances').deleteMany({ username: USER });
  await conn.db.collection('packs').deleteMany({ name: UI_PACK_NAME, uploader: USER });
}

(async () => {
  let conn, server, browser;
  fs.mkdirSync('tmp', { recursive: true });
  const checks = [];
  const errors = [];
  const badResponses = [];
  const check = (name, ok, detail = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`); };
  try {
    const mongoUri = process.env.TEST_MONGODB_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/sakura_ci_test';
    const databaseName = decodeURIComponent(new URL(mongoUri).pathname.replace(/^\/+/, ''));
    if (!/test/i.test(databaseName)) {
      throw new Error(`UI checks require a test database, got "${databaseName}".`);
    }
    conn = await mongoose.createConnection(mongoUri, { serverSelectionTimeoutMS: 15000 }).asPromise();
    await cleanup(conn);
    await conn.db.collection('userBalances').updateOne(
      { username: USER },
      { $set: { username: USER, balance: 6000, updatedAt: new Date() } },
      { upsert: true }
    );

    server = spawn(process.execPath, ['server.js'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        MONGODB_URI: mongoUri,
        ACCOUNTINFO_DB_NAME: 'accountInfo_ci_test',
        PORT: String(PORT),
        ACCOUNT_SESSION_SECRET: 'test-account-secret-0123456789abcdef',
        ADMIN_SESSION_SECRET: 'test-admin-secret-0123456789abcdef',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    server.stdout.on('data', (d) => logs += d);
    server.stderr.on('data', (d) => logs += d);
    await waitForServer();

    browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(BASE)) badResponses.push(`${r.status()} ${r.request().method()} ${r.url()}`); });

    const api = async (method, url, body) => page.evaluate(async ({ method, url, body }) => {
      const tokenRes = await fetch('/api/csrf-token', { credentials: 'same-origin' });
      const { csrfToken } = await tokenRes.json();
      const res = await fetch(url, {
        method, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: body ? JSON.stringify(body) : undefined,
      });
      let data = null;
      try { data = await res.json(); } catch (_) {}
      return { status: res.status, data };
    }, { method, url, body });

    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    const reg = await api('POST', '/api/account/register', { username: USER, email: `${USER}@example.com`, password: PASS });
    const buy = await api('POST', '/api/shop/purchase', { itemId: 'lemon-drop' });
    const equip = await api('PATCH', '/api/account/profile', { profileTheme: 'lemon-drop' });
    check('temp account set up with electric theme', reg.status === 201 && buy.status === 200 && equip.status === 200, `${reg.status}/${buy.status}/${equip.status}`);

    const testAccount = await conn.client.db('accountInfo_ci_test').collection('accounts').findOne({ username: USER });
    if (!testAccount) throw new Error('The UI-check account was not created.');
    const testPackId = new mongoose.Types.ObjectId();
    await conn.db.collection('packs').insertOne({
      _id: testPackId,
      name: UI_PACK_NAME,
      file: 'gridfs:missing',
      uploader: USER,
      uploaderId: String(testAccount._id),
      thumbnail: '/images/default-thumbnail.svg',
      status: 'approved',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const packHref = `/packs/${testPackId}`;

    const pages = ['/', '/packs', packHref, '/discover', '/shop', '/validate', '/profile', `/u/${USER}`, '/mobile-ui', '/privacy', '/favorites', '/search?q=a', '/upload', '/redeem', '/donate', '/banner-maker'];

    for (const [label, width, height] of [['desktop', 1366, 900], ['mobile', 390, 844]]) {
      await page.setViewportSize({ width, height });
      for (const url of pages) {
        const res = await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(400);
        const info = await page.evaluate(() => {
          const nav = document.querySelector('.site-nav');
          const navText = nav ? nav.innerText.replace(/\s+/g, ' ').trim() : '';
          const links = nav ? [...nav.querySelectorAll('a')].map((a) => a.textContent.replace(/\s+/g, ' ').trim()) : [];
          const theme = document.documentElement.getAttribute('data-theme');
          const before = getComputedStyle(document.body, '::before').backgroundImage;
          const bodyBg = getComputedStyle(document.body).backgroundImage;
          const htmlBg = getComputedStyle(document.documentElement).backgroundImage;
          const hasTheme = (before + bodyBg + htmlBg).includes('/images/themes/lemon-drop.webp');
          const main = document.querySelector('main');
          const mr = main ? main.getBoundingClientRect() : null;
          const article = document.querySelector('main article');
          const ar = article ? article.getBoundingClientRect() : null;
          return {
            status: document.title,
            hasNav: Boolean(nav),
            navText,
            links,
            theme,
            hasTheme,
            main: mr ? { x: Math.round(mr.x), w: Math.round(mr.width), off: Math.round(mr.x + mr.width / 2 - innerWidth / 2) } : null,
            article: ar ? { x: Math.round(ar.x), w: Math.round(ar.width), off: Math.round(ar.x + ar.width / 2 - innerWidth / 2) } : null,
            mobileNav: (() => { const el = document.querySelector('.mobile-nav'); if (!el) return null; const r = el.getBoundingClientRect(); return { h: Math.round(r.height) }; })(),
          };
        });
        const linkText = info.links.join(' ');
        const okNav = info.hasNav && /Library/.test(linkText) && /Discover/.test(linkText) && !/Communities/i.test(linkText);
        const okBg = info.theme === 'lemon-drop' && info.hasTheme;
        const okStatus = res.status() < 400;
        const isProfile = url.startsWith('/u/');
        const centered = !isProfile || !info.article || Math.abs(info.article.off) <= 2;
        check(`${label} ${url} nav+background`, okStatus && okNav && okBg && centered, `status=${res.status()} hasNav=${info.hasNav} theme=${info.theme} bg=${info.hasTheme} articleOff=${info.article ? info.article.off : 'n/a'}${info.mobileNav ? ' bottomBar=' + info.mobileNav.h : ''}`);
        if (!okNav) console.log('   navText:', info.navText.slice(0, 140), 'links:', JSON.stringify(info.links.slice(0, 20)));
        if (url === '/mobile-ui' && label === 'mobile') {
          check('mobile bottom bar is small', info.mobileNav && info.mobileNav.h <= 60, info.mobileNav ? `${info.mobileNav.h}px` : 'missing');
        }
        const shot = `tmp/ui-${label}-${url.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'}.png`;
        await page.screenshot({ path: shot, fullPage: false });
      }
    }

    // Mobile menu opens and shows the same links.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.click('#mobile-menu-toggle');
    const menuOpen = await page.evaluate(() => {
      const menu = document.querySelector('#mobile-menu');
      return menu && !menu.hidden && getComputedStyle(menu).display !== 'none' && /Discover/.test(menu.innerText) && !/Communities/i.test(menu.innerText);
    });
    check('mobile menu opens with shared links', menuOpen);
    await page.screenshot({ path: 'tmp/ui-mobile-menu-open.png', fullPage: false });

    await page.goto(`${BASE}${packHref}`, { waitUntil: 'domcontentloaded' });
    const deleteButton = page.locator('#deletePackButton');
    if (await deleteButton.isVisible().catch(() => false)) {
      page.once('dialog', (dialog) => dialog.accept());
      await deleteButton.click();
      await page.waitForURL(`${BASE}/packs`, { timeout: 10000 }).catch(() => {});
      const remainingPack = await conn.db.collection('packs').findOne({ _id: testPackId });
      check('pack owner can delete a pack from its detail page', !remainingPack, remainingPack ? 'pack still exists' : '');
    } else {
      check('pack owner can delete a pack from its detail page', false, 'delete control is missing');
    }

    // No broken responses or browser errors.
    check('no HTTP errors', badResponses.length === 0, badResponses.slice(0, 5).join(' | '));
    check('no browser errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    const serverErrors = logs.split('\n').filter((line) => /Error|TypeError|ReferenceError|failed/i.test(line));
    check('no server errors', serverErrors.length === 0, serverErrors.slice(0, 5).join(' | '));
    console.log(`\nSUMMARY ${checks.filter(Boolean).length}/${checks.length} checks passed`);
  } catch (e) {
    console.log('CHECK ERROR', e.message);
  } finally {
    if (browser) await browser.close();
    if (server) server.kill('SIGKILL');
    if (conn) await cleanup(conn).catch(() => {});
    process.exit(checks.length > 0 && checks.every(Boolean) && errors.length === 0 && badResponses.length === 0 ? 0 : 1);
  }
})();
