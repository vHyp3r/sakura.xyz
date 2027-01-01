require('dotenv').config();

const express = require('express');
const path = require('path');
const compression = require('compression');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const csrf = require('csurf');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const { initFirebase, getFirebaseStatus, isFirebaseConfigured } = require('./src/config/firebase');
const { isMongoConfigured, getDataStoreStatus } = require('./src/services/dataStore');
const { requireAdmin } = require('./src/services/adminAuth');
const { requireAccount, getAccountSession } = require('./src/services/accountAuth');
const { getAccountById } = require('./src/services/accountService');
const { sendCsrfFailure } = require('./src/lib/csrfFailure');

const app = express();
app.set('trust proxy', 1); // Trust first proxy for rate limiting and secure cookies behind proxy
const PORT = process.env.PORT || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Security: Fail fast if critical secrets missing in production
if (IS_PRODUCTION) {
  const requiredSecrets = ['ADMIN_SESSION_SECRET', 'ACCOUNT_SESSION_SECRET', 'ADMIN_PASSWORD'];
  const missing = requiredSecrets.filter(s => !process.env[s]);
  if (missing.length) {
    console.error(`FATAL: Missing required environment variables: ${missing.join(', ')}`);
    process.exit(1);
  }
  const shortSecrets = ['ADMIN_SESSION_SECRET', 'ACCOUNT_SESSION_SECRET']
    .filter((name) => process.env[name].length < 32);
  if (shortSecrets.length) {
    console.error(`FATAL: Session secrets must be at least 32 characters: ${shortSecrets.join(', ')}`);
    process.exit(1);
  }
  // Ensure session secrets are different (security isolation)
  if (process.env.ADMIN_SESSION_SECRET === process.env.ACCOUNT_SESSION_SECRET) {
    console.error('FATAL: ADMIN_SESSION_SECRET and ACCOUNT_SESSION_SECRET must be different values');
    process.exit(1);
  }
}

// Helmet for security headers
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  hsts: IS_PRODUCTION ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
}));

// Compress HTML, CSS and JS before they go over the network. Phone data plans
// are the slowest path to the site, and these files shrink by most of their size.
app.use(compression());

// Rate limiting - global
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300, // limit each IP to 300 requests per windowMs
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
});
app.use(globalLimiter);

// Stricter rate limiting for auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20, // 20 attempts per 15 minutes
  message: { error: 'Too many authentication attempts, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
});

// Session middleware (required for CSRF)
// Use a dedicated secret for CSRF session (can be either admin or account secret, but not a fallback chain)
const csrfSessionSecret = process.env.ADMIN_SESSION_SECRET || process.env.ACCOUNT_SESSION_SECRET || 'dev-csrf-secret-change-in-production';
app.use(session({
  secret: csrfSessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: IS_PRODUCTION,
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
  },
}));

// Cookie parser (required for CSRF cookie-based protection)
app.use(cookieParser());

// Payment webhooks verify a signature over the raw request body, so this route
// sits before express.json() consumes the body. The handler checks the event
// signature and only grants a rank after the payment event is verified.
app.post('/api/webhooks/payments', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  try {
    const { processPaymentWebhook } = require('./src/services/rankCheckout');
    const result = await processPaymentWebhook(req.body, req.headers);
    res.json(result);
  } catch (error) {
    const status = Number(error && error.status) || 400;
    if (status >= 500) console.error('Payment webhook failed:', error.message);
    res.status(status).json({ error: status >= 500 ? 'Webhook processing failed.' : (error.message || 'Invalid webhook.') });
  }
});

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/admin-assets', express.static(path.join(__dirname, 'css')));
app.use('/admin-assets', express.static(path.join(__dirname, 'js')));
app.use('/profile-assets', express.static(path.join(__dirname, 'js')));
app.get('/shop-assets/shop.js', (req, res) => res.sendFile(path.join(__dirname, 'shop.js')));

// Theme palette for the shared site-wide theme CSS.
const { cssVariablesForCosmetic, backgroundCssForSettings } = require('./src/services/themeSite');
const { resolveCosmetic } = require('./src/services/cosmetics');

// Every palette variable the shared theme CSS reads. The same list is written
// inline into :root, so one theme paints the page background, buttons and
// surfaces on every page.
const THEME_VARIABLE_KEYS = [
  '--accent', '--accent-rgb', '--soft-rgb', '--bg-base', '--bg-base-top', '--bg-image',
  '--bg-size', '--bg-position', '--bg-repeat', '--bg-scrim-user', '--bg-blur', '--bg-blur-scale',
  '--bg-radial-stop', '--bg-linear-accent-stop', '--bg-linear-soft-stop', '--bg-linear-base-stop',
  '--btn-fill', '--btn-border', '--btn-text', '--btn-fill-hover', '--btn-border-hover',
  '--card', '--input', '--input-border', '--input-focus-border', '--input-focus-ring',
  '--muted', '--line', '--ink',
];

function themeCssFromPalette(vars) {
  if (!vars || typeof vars !== 'object') return '';
  const parts = THEME_VARIABLE_KEYS
    .filter((key) => vars[key] !== undefined && vars[key] !== null && vars[key] !== '')
    .map((key) => `${key}:${vars[key]}`);
  return parts.length ? `:root{${parts.join(';')}}` : '';
}

/**
 * Build the theme id and inline theme CSS for an account document.
 * The id must be a simple slug, because it is written into an HTML attribute.
 */
async function themeForAccount(account) {
  if (!account || typeof account !== 'object' || !account.profileTheme) {
    return { styles: '', themeId: '' };
  }
  try {
    const theme = await resolveCosmetic(account.profileTheme);
    if (!theme || theme.group !== 'profileTheme') return { styles: '', themeId: '' };
    const rawId = String(account.profileTheme || '');
    const themeId = /^[a-z0-9_-]{1,50}$/i.test(rawId) ? rawId : '';
    const vars = cssVariablesForCosmetic(theme);
    const settings = account.profileBackgroundSettings;
    if (settings && typeof settings === 'object') {
      Object.assign(vars, backgroundCssForSettings(settings, vars['--bg-image']));
    }
    return { styles: themeCssFromPalette(vars), themeId };
  } catch (error) {
    console.error('theme styles build failed:', error.message);
    return { styles: '', themeId: '' };
  }
}

// The account session is a signed cookie, so read it here and load the theme of
// the signed-in account. A theme read failure keeps the default page.
app.use(async (req, res, next) => {
  res.locals.themeStyles = '';
  res.locals.themeId = '';
  try {
    const session = getAccountSession(req);
    if (session && session.accountId) {
      const account = await getAccountById(session.accountId);
      const theme = await themeForAccount(account);
      res.locals.themeStyles = theme.styles;
      res.locals.themeId = theme.themeId;
    }
  } catch (error) {
    // Keep the default theme if the account or theme cannot be read.
  }
  next();
});

// CSRF protection middleware - applied selectively to routes that need it
// (HTML form submissions). API endpoints use token auth and get CSRF via /api/csrf-token.
const csrfProtection = csrf({ cookie: { httpOnly: true, sameSite: 'lax', secure: IS_PRODUCTION } });

// CSRF wrapper that skips the donation webhook (external service callback)
const apiCsrfProtection = (req, res, next) => {
  if (req.path === '/api/ranks/donations/webhook') {
    return next();
  }
  csrfProtection(req, res, next);
};

// Public pages that don't need CSRF (GET only)
app.get('/admin/login', authLimiter, (req, res) => res.sendFile(path.join(__dirname, 'html', 'adminLogin.html')));
app.get('/login', authLimiter, (req, res) => res.sendFile(path.join(__dirname, 'html', 'accountLogin.html')));
app.get('/privacy', (req, res) => res.render('privacy', { title: 'Privacy Policy | Sakura', active: 'privacy' }));
app.get('/validate', (req, res) => res.render('validate', { title: 'Converter | Sakura.xyz', active: 'validate' }));
app.get('/shop', (req, res) => res.render('shop', { title: 'Sakura Shop', active: 'shop' }));
app.get('/banner-maker', (req, res) => res.render('banner-maker', { title: 'Banner & Cape Maker | Sakura', active: 'banner-maker' }));
// Each mobile tab has its own URL, so Back stays on the page and a tab link can
// be shared. The page reads the tab from the path. Only the real tabs answer;
// any other path goes to the normal 404 page instead of a copy of this page.
const MOBILE_UI_VIEWS = ['home', 'discover', 'create', 'shop', 'profile'];

// The mobile page opens on a list of the newest packs, so it needs their
// images, names and tags. If the library cannot be read, the page still opens:
// the tabs, the shop and the profile work without that list. The app starts on
// this page, so the list never holds it up for long: after a few seconds the
// page goes out with the tabs alone.
const MOBILE_PACKS_WAIT_MS = 3000;

function renderMobileUi(req, res, next) {
  const { getPacks, thumbnailUrl } = require('./src/services/packService');
  let timer = null;
  const wait = new Promise((resolve) => {
    timer = setTimeout(() => resolve([]), MOBILE_PACKS_WAIT_MS);
  });
  const list = getPacks({ limit: 4 }).catch(() => []);

  return Promise.race([list, wait])
    .then((packs) => {
      clearTimeout(timer);
      const recentPacks = packs.map((pack) => ({
        id: String(pack._id),
        name: pack.name,
        uploader: pack.uploader,
        resolution: pack.resolution,
        image: thumbnailUrl(pack),
        ratingAverage: pack.ratingAverage || 0,
        ratingCount: pack.ratingCount || 0,
      }));
      const tags = [];
      packs.forEach((pack) => (pack.tags || []).forEach((tag) => {
        if (!tags.includes(tag)) tags.push(tag);
      }));
      return res.render('mobile-ui', {
        title: 'Sakura Mobile',
        recentPacks,
        tags: tags.slice(0, 5),
      });
    })
    .catch(() => {
      clearTimeout(timer);
      return res.render('mobile-ui', {
        title: 'Sakura Mobile',
        recentPacks: [],
        tags: [],
      });
    });
}

app.get('/mobile-ui', renderMobileUi);
app.get('/mobile-ui/:view', (req, res, next) => {
  if (!MOBILE_UI_VIEWS.includes(req.params.view)) return next();
  return renderMobileUi(req, res, next);
});
// The iPad app opens its local start page first, then checks this route before
// it loads the gallery. Render answers with its own waiting page while the
// server wakes up, so the check must come from this process: JSON, status 200.
// The start page runs on capacitor://localhost, so the answer must allow that
// origin. The global rate limit skips successful requests.
app.get('/healthz', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  res.set('Cache-Control', 'no-store');
  let discord = { configured: false, connected: false };
  try {
    const { getBotStatus } = require('./discord/bot');
    discord = getBotStatus();
  } catch (_) {
    // Keep the health check working if the bot code cannot load.
  }
  res.status(200).json({ ok: true, app: 'sakura', discord });
});
app.get('/redeem', (req, res) => res.render('redeem', { title: 'Redeem a rank key', active: 'redeem' }));
app.get('/donate', (req, res) => res.render('donate', { title: 'Donate for Donator', active: 'donate' }));

// Protected pages that serve HTML (need CSRF for forms)
app.get(['/admin', '/admin/overview', '/admin/collections', '/admin/activity', '/admin/balances', '/admin/orders', '/admin/shop'], requireAdmin, csrfProtection, (req, res) => res.sendFile(path.join(__dirname, 'html', 'adminPanel.html')));
app.get('/profile', requireAccount, csrfProtection, (req, res) => res.render('profile/settings', { title: 'Profile settings | Sakura', active: 'profile' }));

// Expose CSRF token to templates for routes that have CSRF protection
app.use((req, res, next) => {
  if (req.csrfToken) {
    res.locals.csrfToken = req.csrfToken();
  }
  next();
});

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
// Card and detail templates ask this helper for the pack image, so the
// "stored in GridFS or fall back to the default" decision lives in one place.
app.locals.thumbnailUrl = require('./src/services/packService').thumbnailUrl;

const mongoConfigured = isMongoConfigured();
const firebaseConfigured = isFirebaseConfigured();

if (mongoConfigured) {
  getDataStoreStatus().then(async (status) => {
    if (status.connected) {
      console.log('MongoDB connected');
    } else {
      console.warn(`MongoDB setup issue: ${status.message}`);
      return;
    }

    // A pack that got its votes before the summary fields existed shows "No
    // ratings yet" on its card. This pass writes the numbers, so a deploy
    // repairs the old packs without a separate step. It only writes the packs
    // whose numbers are missing or wrong, so a later start does no work.
    if (String(process.env.RATING_BACKFILL || '').toLowerCase() === 'off') return;
    try {
      const { rebuildPackRatings } = require('./src/services/packService');
      const report = await rebuildPackRatings({ apply: true });
      console.log(`Rating summary: checked ${report.packs} packs, fixed ${report.changed}.`);
    } catch (error) {
      console.error(`Rating summary repair failed: ${error.message}`);
    }
  });
}
if (firebaseConfigured) {
  initFirebase();
  const status = getFirebaseStatus();
  if (status.connected) {
    console.log(`Firebase connected: ${status.projectId}`);
  } else {
    console.warn(`Firebase setup issue: ${status.message}`);
  }
}
if (!mongoConfigured && !firebaseConfigured) {
  console.warn('No database configured. Add MONGODB_URI or Firebase credentials.');
}

const indexRouter = require('./routes/index');
const packsRouter = require('./routes/packs');
const hubsRouter = require('./routes/hubs');
const uploadRouter = require('./routes/upload');
const searchRouter = require('./routes/search');
const discoverRouter = require('./routes/discover');
const randomRouter = require('./routes/random');
const dashboardRouter = require('./routes/dashboard');
const apiRouter = require('./routes/api');
const converterRouter = require('./routes/converter');
const publicProfileRouter = require('./routes/publicProfile');
const favoritesRouter = require('./routes/favorites');
const discordAuthRouter = require('./routes/discordAuth');
const studioRouter = require('./routes/studio');
const checkoutRouter = require('./routes/checkout');

// Absolute origin used for canonical and social-preview URLs. Crawlers reject
// relative og:image paths, and behind Render's proxy req.protocol needs trust proxy.
app.use((req, res, next) => {
  const configured = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  res.locals.siteUrl = configured || `${req.protocol}://${req.get('host')}`;
  next();
});

app.use('/', indexRouter);
app.use('/packs', packsRouter);
app.use('/texture-packs', hubsRouter);
// The upload form is multipart, so the CSRF check must run after multer reads
// the body. routes/upload.js applies csrfProtection on its own routes.
app.use('/upload', uploadRouter);
app.use('/search', searchRouter);
app.use('/discover', discoverRouter);
app.use('/random', randomRouter);
app.use('/u', publicProfileRouter);
// The saved packs as a page, so a browser user does not need the mobile view.
app.use('/favorites', favoritesRouter);
// Links a signed-in Sakura account to a Discord account through Discord OAuth.
app.use('/auth', discordAuthRouter);
// The dashboard hosts the moderation queue, whose approve/reject forms need CSRF.
app.use('/dashboard', csrfProtection, dashboardRouter);
// Studio pages and JSON routes bring their own CSRF middleware, so the token
// is available on both the rendered page and every JSON write.
app.use('/studio', studioRouter);
app.use('/api', converterRouter);
// Apply CSRF to API routes that need it (csrf-token, login, register), but skip webhook
app.use('/api', apiCsrfProtection, apiRouter);
// Order status page and the fake provider's test checkout pages.
app.use('/', checkoutRouter);

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Not found.' });
  }

  return res.status(404).render('error', {
    title: 'Page Not Found',
    message: `We could not find ${req.path}. It may have moved or never existed.`,
    status: 404,
  });
});

app.use((err, req, res, next) => {
  console.error(err.stack);

  if (err.code === 'EBADCSRFTOKEN') {
    if (req.path.startsWith('/api/')) {
      return res.status(403).json({ error: 'Invalid CSRF token.' });
    }
    // A form left open across a restart gets a page that says how to retry.
    return sendCsrfFailure(req, res);
  }

  const status = Number.isInteger(err.status) ? err.status : 500;
  const message =
    status >= 500 && IS_PRODUCTION
      ? 'Something went wrong on our side. Please try again.'
      : err.message || 'Something went wrong.';

  if (req.path.startsWith('/api/')) {
    return res.status(status).json({ error: message });
  }

  return res.status(status).render('error', {
    title: status === 404 ? 'Page Not Found' : 'Something went wrong',
    message,
    status,
  });
});

// Render free web services spin down after 15 minutes without inbound traffic.
// A request to our own public /healthz URL leaves the process and comes back
// through Render's proxy, so Render counts it as inbound traffic. This keeps
// the site and the Discord bot awake without an external monitor. If the
// service is already asleep, this cannot run; an external ping wakes it.
const KEEP_ALIVE_MS = 10 * 60 * 1000;
const keepAliveBase = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
if (/^https?:\/\//i.test(keepAliveBase)) {
  const keepAlive = () => {
    fetch(`${keepAliveBase}/healthz`, { headers: { 'User-Agent': 'sakura-keep-alive' } })
      .then((response) => {
        if (!response.ok) console.warn(`Keep-alive ping got status ${response.status}.`);
      })
      .catch((error) => console.warn(`Keep-alive ping failed: ${error.message}`));
  };
  keepAlive();
  setInterval(keepAlive, KEEP_ALIVE_MS).unref();
}

const server = app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the other process or run with PORT=3001 npm start`);
    process.exit(1);
  }

  throw err;
});

// Start the Discord bot in the same process when its token is configured. This
// lets the free Render web service host the bot without a separate worker.
if (process.env.DISCORD_TOKEN && process.env.DISCORD_CLIENT_ID) {
  const { startBot } = require('./discord/bot');
  startBot().catch((error) => {
    console.error('Discord bot failed to start:', error);
  });
}

module.exports = app;
