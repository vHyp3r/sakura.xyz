const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const { getAccountSession } = require('../src/services/accountAuth');
const { linkDiscordAccount } = require('../src/services/discordLink');

const DISCORD_API = 'https://discord.com/api';
const STATE_TTL_MS = 10 * 60 * 1000;

function getStateSecret() {
  const secret = process.env.ACCOUNT_SESSION_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('ACCOUNT_SESSION_SECRET must be set in production.');
  }
  return 'change-this-development-secret';
}

function signPayload(payload) {
  return crypto.createHmac('sha256', getStateSecret()).update(payload).digest('base64url');
}

function createState(accountId) {
  const payload = Buffer.from(JSON.stringify({
    accountId: String(accountId),
    nonce: crypto.randomBytes(16).toString('hex'),
    expiresAt: Date.now() + STATE_TTL_MS,
  })).toString('base64url');
  return `${payload}.${signPayload(payload)}`;
}

function verifyState(token) {
  const [payload, signature] = String(token || '').split('.');
  if (!payload || !signature) return null;
  const expected = signPayload(payload);
  if (signature.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const state = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return state && state.accountId && state.expiresAt > Date.now() ? state : null;
  } catch (_) {
    return null;
  }
}

function oauthConfig(req) {
  const clientId = String(process.env.DISCORD_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.DISCORD_CLIENT_SECRET || '').trim();
  const configuredRedirect = String(process.env.DISCORD_REDIRECT_URI || '').trim();
  const base = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const redirectUri = configuredRedirect
    || (base ? `${base}/auth/discord/callback` : `${req.protocol}://${req.get('host')}/auth/discord/callback`);
  return { clientId, clientSecret, redirectUri };
}

function profileRedirect(res, result) {
  return res.redirect(`/profile?discord=${encodeURIComponent(result)}#discord-links`);
}

// Start linking the signed-in Sakura account to a Discord account.
router.get('/discord', (req, res) => {
  const session = getAccountSession(req);
  if (!session) return res.redirect(`/login?returnTo=${encodeURIComponent('/auth/discord')}`);

  const { clientId, clientSecret, redirectUri } = oauthConfig(req);
  if (!clientId || !clientSecret) return profileRedirect(res, 'not-configured');

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: 'identify',
    state: createState(session.accountId),
    prompt: 'consent',
  });
  return res.redirect(`${DISCORD_API}/oauth2/authorize?${params.toString()}`);
});

// Discord sends the user back here after they approve the request.
router.get('/discord/callback', async (req, res) => {
  try {
    const session = getAccountSession(req);
    if (!session) return res.redirect(`/login?returnTo=${encodeURIComponent('/profile')}`);

    if (req.query.error) return profileRedirect(res, 'cancelled');
    if (!req.query.code) return profileRedirect(res, 'error');

    const state = verifyState(req.query.state);
    if (!state || String(state.accountId) !== String(session.accountId)) {
      return profileRedirect(res, 'state');
    }

    const { clientId, clientSecret, redirectUri } = oauthConfig(req);
    if (!clientId || !clientSecret) return profileRedirect(res, 'not-configured');

    const tokenResponse = await fetch(`${DISCORD_API}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code: String(req.query.code),
        redirect_uri: redirectUri,
      }),
    });
    if (!tokenResponse.ok) {
      console.error(`Discord OAuth token exchange failed: ${tokenResponse.status}`);
      return profileRedirect(res, 'error');
    }
    const token = await tokenResponse.json();
    if (!token || !token.access_token) return profileRedirect(res, 'error');

    const userResponse = await fetch(`${DISCORD_API}/users/@me`, {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!userResponse.ok) {
      console.error(`Discord OAuth user lookup failed: ${userResponse.status}`);
      return profileRedirect(res, 'error');
    }
    const user = await userResponse.json();

    await linkDiscordAccount(session.accountId, {
      id: user.id,
      username: user.username,
      displayName: user.global_name || user.username,
    });
    return profileRedirect(res, 'linked');
  } catch (error) {
    if (error && error.code === 'DISCORD_ALREADY_LINKED') {
      return profileRedirect(res, 'already-linked');
    }
    console.error('Discord link failed:', error && error.message ? error.message : error);
    return profileRedirect(res, 'error');
  }
});

module.exports = router;
