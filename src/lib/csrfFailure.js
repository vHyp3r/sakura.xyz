// A form that was left open can carry a token the server no longer accepts:
// the cookie was cleared, the page came from the browser cache, or the app was
// restarted. The raw "Invalid CSRF token." reply is a dead end, so a stale form
// gets a short page with a link back to the form it came from.

// Only known pages are offered as a retry target. The request path is never
// echoed back, so the link cannot point at an attacker-supplied URL.
const RETRY_PAGES = [
  { prefix: '/dashboard/moderation', url: '/dashboard/moderation', label: 'Reload the moderation queue' },
  { prefix: '/dashboard', url: '/dashboard', label: 'Reload the dashboard' },
  { prefix: '/upload', url: '/upload', label: 'Reload the upload page' },
  { prefix: '/profile', url: '/profile', label: 'Reload your profile' },
  { prefix: '/admin', url: '/admin', label: 'Reload the admin panel' },
];

function retryPageFor(req) {
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  return RETRY_PAGES.find((page) => path === page.prefix || path.startsWith(`${page.prefix}/`))
    || { url: '/', label: 'Go to home' };
}

function sendCsrfFailure(req, res) {
  const retry = retryPageFor(req);
  return res.status(403).render('form-expired', {
    title: 'Page expired',
    retryUrl: retry.url,
    retryLabel: retry.label,
  });
}

module.exports = { retryPageFor, sendCsrfFailure };
