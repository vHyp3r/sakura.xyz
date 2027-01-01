// Clerk sign-in support.
//
// The browser mounts Clerk's prebuilt SignIn / SignUp component (Apple, Google,
// GitHub, Microsoft, email and any other provider enabled in the Clerk
// Dashboard). After Clerk signs the user in, the browser sends Clerk's short
// session token to POST /api/account/clerk. This module verifies that token
// against Clerk's JWKS and reads the user from the Clerk Backend API. Sakura
// then keeps its own signed session cookie, so the rest of the site does not
// depend on Clerk.
//
// No SDK is needed: Node has fetch and RSA verification built in.

const crypto = require('crypto');

const JWKS_TTL_MS = 60 * 60 * 1000;
const JWKS_REFRESH_MIN_MS = 30 * 1000;
let jwksCache = { url: '', keys: new Map(), fetchedAt: 0 };

function clerkError(message, status = 401, code = '') {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

function clerkPublishableKey() {
  return String(process.env.CLERK_PUBLISHABLE_KEY || '').trim();
}

function clerkSecretKey() {
  return String(process.env.CLERK_SECRET_KEY || '').trim();
}

// A Clerk publishable key is pk_test_<base64(frontend-api-host $)>.
function frontendApiFromPublishableKey(key) {
  const match = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(String(key || '').trim());
  if (!match) return '';
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8').trim();
    const host = decoded.replace(/\$$/, '').trim();
    return /^[a-z0-9.-]+$/i.test(host) ? host : '';
  } catch (_) {
    return '';
  }
}

function clerkFrontendApi() {
  const configured = String(process.env.CLERK_FRONTEND_API || '').trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  return configured || frontendApiFromPublishableKey(clerkPublishableKey());
}

function clerkIssuer() {
  const explicit = String(process.env.CLERK_ISSUER || '').trim();
  if (explicit) return explicit;
  const api = clerkFrontendApi();
  return api ? `https://${api}` : '';
}

function clerkEnabled() {
  return Boolean(clerkPublishableKey() && clerkSecretKey() && clerkFrontendApi());
}

function clerkPublicConfig() {
  if (!clerkEnabled()) return { clerkEnabled: false, publishableKey: '', frontendApi: '' };
  return {
    clerkEnabled: true,
    publishableKey: clerkPublishableKey(),
    frontendApi: clerkFrontendApi(),
  };
}

function jwksUrl(frontendApi) {
  const explicit = String(process.env.CLERK_JWKS_URL || '').trim();
  if (explicit) return explicit;
  return `https://${frontendApi}/.well-known/jwks.json`;
}

function clerkApiBase() {
  return String(process.env.CLERK_API_BASE_URL || 'https://api.clerk.com').trim().replace(/\/+$/, '');
}

function resetClerkCacheForTests() {
  jwksCache = { url: '', keys: new Map(), fetchedAt: 0 };
}

async function getJwks(frontendApi, fetchImpl, force = false) {
  const url = jwksUrl(frontendApi);
  if (!force && jwksCache.url === url && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS) return jwksCache.keys;
  if (force && jwksCache.url === url && Date.now() - jwksCache.fetchedAt < JWKS_REFRESH_MIN_MS) return jwksCache.keys;
  let response;
  try {
    response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  } catch (_) {
    throw clerkError('Clerk could not be reached. Try again.', 502, 'clerk_unavailable');
  }
  if (!response || !response.ok) throw clerkError('Clerk could not be reached. Try again.', 502, 'clerk_unavailable');
  let body;
  try {
    body = await response.json();
  } catch (_) {
    throw clerkError('Clerk returned an invalid key set.', 502, 'clerk_unavailable');
  }
  const keys = new Map();
  for (const key of Array.isArray(body && body.keys) ? body.keys : []) {
    if (key && key.kty === 'RSA' && key.kid) keys.set(String(key.kid), key);
  }
  if (!keys.size) throw clerkError('Clerk returned an empty key set.', 502, 'clerk_unavailable');
  jwksCache = { url, keys, fetchedAt: Date.now() };
  return keys;
}

function decodeJwtPart(part, label) {
  if (!part || !/^[A-Za-z0-9_-]+$/.test(part)) throw clerkError('The Clerk session token is invalid.', 401, 'invalid_token');
  try {
    const parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
    return parsed;
  } catch (_) {
    throw clerkError(`The Clerk session token ${label} is invalid.`, 401, 'invalid_token');
  }
}

function normalizeIssuer(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

// Verifies a Clerk session token (RS256 JWT) and returns its claims.
async function verifyClerkSessionToken(token, options = {}) {
  const value = String(token || '').trim();
  const parts = value.split('.');
  if (parts.length !== 3) throw clerkError('The Clerk session token is invalid.', 401, 'invalid_token');
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeJwtPart(headerPart, 'header');
  const payload = decodeJwtPart(payloadPart, 'payload');
  if (header.alg !== 'RS256') throw clerkError('The Clerk session token uses an unsupported algorithm.', 401, 'invalid_token');

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  let keys;
  if (options.jwks) {
    const list = Array.isArray(options.jwks) ? options.jwks : (Array.isArray(options.jwks.keys) ? options.jwks.keys : []);
    keys = new Map(list.filter((key) => key && key.kty === 'RSA' && key.kid).map((key) => [String(key.kid), key]));
  } else {
    const api = options.frontendApi || clerkFrontendApi();
    if (!api) throw clerkError('Clerk is not configured.', 503, 'clerk_unavailable');
    keys = await getJwks(api, fetchImpl, false);
    if (!keys.has(String(header.kid || ''))) keys = await getJwks(api, fetchImpl, true);
  }

  const jwk = keys.get(String(header.kid || ''));
  if (!jwk) throw clerkError('The Clerk signing key was not found.', 401, 'invalid_token');
  let publicKey;
  try {
    publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch (_) {
    throw clerkError('The Clerk signing key is invalid.', 502, 'clerk_unavailable');
  }
  const signature = Buffer.from(signaturePart, 'base64url');
  const valid = crypto.verify('RSA-SHA256', Buffer.from(`${headerPart}.${payloadPart}`), publicKey, signature);
  if (!valid) throw clerkError('The Clerk session token signature is not valid.', 401, 'invalid_token');

  const nowMs = options.now ? new Date(options.now).getTime() : Date.now();
  const nowSeconds = Math.floor(nowMs / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) throw clerkError('The Clerk session has expired. Sign in again.', 401, 'token_expired');
  if (typeof payload.nbf === 'number' && payload.nbf > nowSeconds + 5) throw clerkError('The Clerk session is not active yet.', 401, 'invalid_token');
  const expectedIssuer = normalizeIssuer(options.issuer || clerkIssuer());
  if (expectedIssuer && normalizeIssuer(payload.iss) !== expectedIssuer) throw clerkError('The Clerk session token was issued by another application.', 401, 'invalid_token');
  if (!payload.sub || typeof payload.sub !== 'string' || !/^[A-Za-z0-9_-]+$/.test(payload.sub)) {
    throw clerkError('The Clerk session token has no user.', 401, 'invalid_token');
  }
  return payload;
}

// Picks the verified primary email (or the first verified email) and normal
// fields from a Clerk Backend API user object.
function normalizeClerkProfile(data) {
  if (!data || typeof data !== 'object' || !data.id) throw clerkError('Clerk returned an invalid user.', 502, 'clerk_unavailable');
  const emails = Array.isArray(data.email_addresses) ? data.email_addresses : [];
  const verified = emails.filter((entry) => (
    entry
    && typeof entry.email_address === 'string'
    && entry.verification
    && entry.verification.status === 'verified'
  ));
  const primary = verified.find((entry) => entry.id === data.primary_email_address_id) || verified[0] || null;
  const rawUsername = String(data.username || '').trim().toLowerCase();
  const username = /^[a-z0-9_]{3,24}$/.test(rawUsername) ? rawUsername : '';
  const fullName = [data.first_name, data.last_name]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, 60);
  return {
    clerkUserId: String(data.id),
    username,
    displayName: fullName || username || '',
    email: primary ? primary.email_address.trim().toLowerCase() : '',
    emailVerified: Boolean(primary),
    imageUrl: typeof data.image_url === 'string' ? data.image_url : '',
  };
}

async function fetchClerkUser(userId, options = {}) {
  const id = String(userId || '').trim();
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw clerkError('The Clerk user id is invalid.', 401, 'invalid_token');
  const secret = clerkSecretKey();
  if (!secret) throw clerkError('Clerk is not configured.', 503, 'clerk_unavailable');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  let response;
  try {
    response = await fetchImpl(`${clerkApiBase()}/v1/users/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
    });
  } catch (_) {
    throw clerkError('Clerk could not be reached. Try again.', 502, 'clerk_unavailable');
  }
  if (response.status === 404 || response.status === 401) {
    throw clerkError('Clerk sign-in could not be verified.', 401, 'invalid_token');
  }
  if (!response.ok) throw clerkError('Clerk could not be reached. Try again.', 502, 'clerk_unavailable');
  let body;
  try {
    body = await response.json();
  } catch (_) {
    throw clerkError('Clerk returned an invalid user.', 502, 'clerk_unavailable');
  }
  return normalizeClerkProfile(body);
}

// Verifies the session token and returns a Sakura-ready Clerk profile.
async function authenticateClerkSessionToken(token, options = {}) {
  const claims = await verifyClerkSessionToken(token, options);
  const profile = await fetchClerkUser(claims.sub, options);
  if (!profile.emailVerified || !profile.email) {
    throw clerkError('Verify your email address in Clerk before you continue.', 403, 'email_unverified');
  }
  return profile;
}

module.exports = {
  authenticateClerkSessionToken,
  clerkEnabled,
  clerkFrontendApi,
  clerkIssuer,
  clerkPublicConfig,
  clerkPublishableKey,
  fetchClerkUser,
  frontendApiFromPublishableKey,
  normalizeClerkProfile,
  resetClerkCacheForTests,
  verifyClerkSessionToken,
};
