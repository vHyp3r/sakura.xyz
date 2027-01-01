// Shared rank perks and limits. This is the one place that knows what a rank
// can do: upload size, bundle size, saved searches, members' picks, API calls,
// mod sync packs and profile perks. Pages, routes, tests and the API must read
// their numbers from here so two features cannot drift apart.
//
// A value of null means "no limit" for that plan. A caller that builds a file
// or a list still needs a hard cap: use BUNDLE_HARD_CAP for bundles.

const { getRank } = require('./ranks');

const PAID_TIERS = Object.freeze(['donator', 'vip', 'vip+', 'mvp', 'mvp+', 'gold', 'gold+']);
// Ranks the shop sells for real money. Donator stays a crypto donation.
const CHECKOUT_TIERS = Object.freeze(['vip', 'vip+', 'mvp', 'mvp+', 'gold', 'gold+']);

// Paid ranks in upgrade order. Staff ranks are not on this ladder: a staff
// account gets member limits unless an admin sets planOverride.
const RANK_ORDER = Object.freeze({
  member: 0,
  donator: 1,
  vip: 2,
  'vip+': 3,
  mvp: 4,
  'mvp+': 5,
  gold: 6,
  'gold+': 7,
});

// One-time prices in US cents (USD). The shop reads these prices from here.
const RANK_PRICES_USD_MINOR = Object.freeze({
  vip: 400,
  'vip+': 800,
  mvp: 1200,
  'mvp+': 1800,
  gold: 3000,
  'gold+': 4500,
});
const CURRENCY = 'USD';

const BUNDLE_HARD_CAP = 100;

// Profile name fonts are CSS font stacks, so no extra font file is needed.
const NAME_FONTS = Object.freeze([
  { id: 'serif', label: 'Elegant Serif', css: "Georgia, 'Times New Roman', serif" },
  { id: 'mono', label: 'Mono', css: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
  { id: 'rounded', label: 'Rounded', css: "'Trebuchet MS', 'DM Sans', sans-serif" },
]);
const NAME_FONT_IDS = NAME_FONTS.map((font) => font.id);

// The rank-only profile theme. It needs no shop purchase for a rank that
// includes the rank theme perk.
const RANK_THEME_ID = 'rank-blossom';

const TIER_LIMITS = Object.freeze({
  member: {
    uploadMaxMb: 100,
    bundlePacks: 12,
    savedSearches: 3,
    apiDailyCalls: 1000,
    modSyncPacks: 10,
    memberPicksPerWeek: 0,
    vaultAccess: false,
    profile: { rankTheme: false, nameFont: false, banner: false, allThemes: false },
    seller: false,
  },
  donator: {
    uploadMaxMb: 150,
    bundlePacks: 13,
    savedSearches: 3,
    apiDailyCalls: 2000,
    modSyncPacks: 25,
    memberPicksPerWeek: 2,
    vaultAccess: false,
    profile: { rankTheme: false, nameFont: false, banner: false, allThemes: false },
    seller: false,
  },
  vip: {
    uploadMaxMb: 200,
    bundlePacks: 16,
    savedSearches: 5,
    apiDailyCalls: 5000,
    modSyncPacks: 25,
    memberPicksPerWeek: 5,
    vaultAccess: false,
    profile: { rankTheme: true, nameFont: false, banner: false, allThemes: false },
    seller: false,
  },
  'vip+': {
    uploadMaxMb: 250,
    bundlePacks: 20,
    savedSearches: 8,
    apiDailyCalls: 10000,
    modSyncPacks: 25,
    memberPicksPerWeek: 10,
    vaultAccess: true,
    profile: { rankTheme: true, nameFont: true, banner: false, allThemes: false },
    seller: false,
  },
  mvp: {
    uploadMaxMb: 300,
    bundlePacks: 30,
    savedSearches: 10,
    apiDailyCalls: 20000,
    modSyncPacks: 25,
    memberPicksPerWeek: 15,
    vaultAccess: true,
    profile: { rankTheme: true, nameFont: true, banner: true, allThemes: false },
    seller: false,
  },
  'mvp+': {
    uploadMaxMb: 400,
    bundlePacks: null,
    savedSearches: 15,
    apiDailyCalls: 30000,
    modSyncPacks: 25,
    memberPicksPerWeek: 20,
    vaultAccess: true,
    profile: { rankTheme: true, nameFont: true, banner: true, allThemes: false },
    seller: false,
  },
  gold: {
    uploadMaxMb: 500,
    bundlePacks: null,
    savedSearches: 20,
    apiDailyCalls: 40000,
    modSyncPacks: 50,
    memberPicksPerWeek: 25,
    vaultAccess: true,
    profile: { rankTheme: true, nameFont: true, banner: true, allThemes: false },
    seller: true,
  },
  'gold+': {
    uploadMaxMb: 600,
    bundlePacks: null,
    savedSearches: null,
    apiDailyCalls: 50000,
    modSyncPacks: null,
    memberPicksPerWeek: 25,
    vaultAccess: true,
    profile: { rankTheme: true, nameFont: true, banner: true, allThemes: true },
    seller: true,
  },
});

// The time crown levels, in months of paid membership. Day 1 is Bronze.
const CROWN_LEVELS = Object.freeze([
  { id: 'bronze', label: 'Bronze', months: 0 },
  { id: 'silver', label: 'Silver', months: 3 },
  { id: 'gem', label: 'Gem', months: 6 },
  { id: 'emerald', label: 'Emerald', months: 12 },
  { id: 'gold', label: 'Gold', months: 24 },
]);

function cleanValue(value) {
  return String(value === undefined || value === null ? '' : value).trim().toLowerCase();
}

function isPaidTier(value) {
  return PAID_TIERS.includes(cleanValue(value));
}

function isCheckoutTier(value) {
  return CHECKOUT_TIERS.includes(cleanValue(value));
}

// A plan override is empty, "member", or a paid tier. Anything else is ignored.
function normalizePlan(value) {
  const plan = cleanValue(value);
  if (!plan) return '';
  if (plan === 'member' || PAID_TIERS.includes(plan)) return plan;
  return '';
}

// The effective plan for an account. Paid ranks map to themselves. Staff ranks
// and member accounts map to member, unless an admin set planOverride.
function rawRank(account) {
  // publicAccount() replaces `rank` with the display object {label, color} and
  // keeps the raw id in `rankId`, so accept both shapes here.
  if (account && account.rank && typeof account.rank === 'object') return account.rankId;
  return account ? account.rank : '';
}

function planFor(account) {
  if (!account || typeof account !== 'object') return 'member';
  const override = normalizePlan(account.planOverride);
  if (override) return override;
  const rank = cleanValue(rawRank(account));
  return PAID_TIERS.includes(rank) ? rank : 'member';
}

function cloneLimits(tier) {
  const base = TIER_LIMITS[tier] || TIER_LIMITS.member;
  return { ...base, profile: { ...base.profile } };
}

function limitsFor(plan) {
  const tier = cleanValue(plan);
  return cloneLimits(TIER_LIMITS[tier] ? tier : 'member');
}

function uploadMaxBytes(plan) {
  return limitsFor(plan).uploadMaxMb * 1024 * 1024;
}

// What a plan allows for a paid pack bundle. No limit becomes the hard cap, so
// one request still cannot build an endless ZIP.
function bundleLimitFor(plan) {
  const value = limitsFor(plan).bundlePacks;
  if (value === null || value === undefined) return BUNDLE_HARD_CAP;
  return Math.max(1, Math.min(Number(value) || BUNDLE_HARD_CAP, BUNDLE_HARD_CAP));
}

function nameFontCss(id) {
  const wanted = cleanValue(id);
  const found = NAME_FONTS.find((font) => font.id === wanted);
  return found ? found.css : '';
}

function formatUsdMinor(minor) {
  const amount = Number(minor);
  if (!Number.isFinite(amount)) return '$0.00';
  return `$${(amount / 100).toFixed(2)}`;
}

// Whole months between two dates, counting calendar months. A day earlier in
// the month than the start date is not a full month yet.
function wholeMonthsSince(since, now = new Date()) {
  const start = since instanceof Date ? since : new Date(since);
  const end = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + (end.getUTCMonth() - start.getUTCMonth());
  if (end.getUTCDate() < start.getUTCDate()) months -= 1;
  return Math.max(0, months);
}

// The time crown comes from rankSince. Only paid ranks have a crown: staff ranks
// keep their own badge, and member accounts have no crown.
function crownFor(account, now = new Date()) {
  if (!account || typeof account !== 'object') return null;
  const rank = cleanValue(rawRank(account));
  if (!PAID_TIERS.includes(rank)) return null;
  if (!account.rankSince) return null;
  const since = account.rankSince instanceof Date ? account.rankSince : new Date(account.rankSince);
  if (Number.isNaN(since.getTime())) return null;
  const months = wholeMonthsSince(since, now);
  let level = CROWN_LEVELS[0];
  CROWN_LEVELS.forEach((entry) => {
    if (months >= entry.months) level = entry;
  });
  return { tier: level.id, label: level.label, months };
}

// Step 1b: only Gold and Gold+ owners can put a pack in the Members' vault.
function canPublishToVault(account) {
  const plan = planFor(account);
  return plan === 'gold' || plan === 'gold+';
}

function packAccessType(pack) {
  const value = cleanValue(pack && pack.access) || 'free';
  return ['free', 'members', 'paid'].includes(value) ? value : 'free';
}

// One download check for every path: the pack page, the file route, bundles and
// (later) the API and mod. viewer may carry:
//   accountId, isAdmin, memberClaimPackIds, entitlementPackIds.
function canDownload(pack, viewer = {}) {
  if (!pack) return { allowed: false, reason: 'not_found' };
  const viewerId = viewer && viewer.accountId ? String(viewer.accountId) : '';
  const owner = Boolean(viewerId && pack.uploaderId && String(pack.uploaderId) === viewerId);
  const admin = Boolean(viewer && viewer.isAdmin);
  const status = pack.status || 'approved';
  const access = packAccessType(pack);

  if (status === 'rejected') return { allowed: false, reason: 'rejected' };
  if (status === 'pending') {
    if (owner || admin) return { allowed: true, reason: 'owner_pending' };
    return { allowed: false, reason: 'not_approved' };
  }
  if (access === 'free') return { allowed: true, reason: 'free' };
  if (owner || admin) return { allowed: true, reason: 'owner' };

  const packId = String(pack._id || '');
  if (access === 'members') {
    const claimIds = viewer && Array.isArray(viewer.memberClaimPackIds)
      ? viewer.memberClaimPackIds.map(String)
      : [];
    if (packId && claimIds.includes(packId)) return { allowed: true, reason: 'claim' };
    return { allowed: false, reason: 'members_only' };
  }

  const entitlementIds = viewer && Array.isArray(viewer.entitlementPackIds)
    ? viewer.entitlementPackIds.map(String)
    : [];
  if (packId && entitlementIds.includes(packId)) return { allowed: true, reason: 'entitled' };
  return { allowed: false, reason: 'purchase_required' };
}

function planLabel(plan) {
  return getRank(plan).label;
}

module.exports = {
  BUNDLE_HARD_CAP,
  CHECKOUT_TIERS,
  CROWN_LEVELS,
  CURRENCY,
  NAME_FONTS,
  NAME_FONT_IDS,
  PAID_TIERS,
  RANK_ORDER,
  RANK_PRICES_USD_MINOR,
  RANK_THEME_ID,
  TIER_LIMITS,
  bundleLimitFor,
  canDownload,
  canPublishToVault,
  crownFor,
  formatUsdMinor,
  isCheckoutTier,
  isPaidTier,
  limitsFor,
  nameFontCss,
  normalizePlan,
  packAccessType,
  planFor,
  planLabel,
  uploadMaxBytes,
  wholeMonthsSince,
};
