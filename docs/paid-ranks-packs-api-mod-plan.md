# Paid ranks, paid packs, public API and the mod: build plan

This plan covers four parts of Sakura that depend on each other:

1. **Paid ranks**: real-money ranks and the perks that come with them.
2. **Paid packs**: Gold sellers sell pack files, with checkout, refunds and payouts.
3. **Public API**: keys, quotas, catalog, download links and the convert endpoint.
4. **The mod**: a Fabric client mod plus an account link for the existing Sakura.hook desktop app.

Status: **plan only**. No code for these parts is written yet.
Code facts were checked on 21 December 2026. Payment provider terms were checked on the same day.

Most numbers in this plan come from `docs/packsmc-feature-scope.md` (sections 9, 10, 11 and 16).
Numbers marked **proposal** fill a gap in that document. Section 9 lists the points to confirm before work starts.

Related: [PacksMC feature scope](packsmc-feature-scope.md).

---

## 1. Short summary

| Part | What it gives Sakura | Main risk | Depends on |
| --- | --- | --- | --- |
| Paid ranks | Steady income, and limits that make ranks worth buying | Perks promised before they exist | Legal pages, one shared limits table |
| Paid packs | Creators earn from packs; Sakura takes a fee | Tax, refunds, chargebacks, file copying | Paid ranks (Gold seller tier), a payment provider |
| Public API | Tools and mods read the catalog and use Sakura downloads | Abuse, leaked keys, paid file leaks | Ranks (quota per rank) |
| The mod | Packs from the site appear in the game; rank crown in game | Minecraft version churn, token theft | Public API, ranks (sync limit) |

How the four parts fit:

- **Ranks** set the limits: upload size, API calls per day, mod sync packs, members' picks, profile perks and seller rights.
- **Paid packs** use the same download access check as free packs and members' packs.
- **The API** gives each account the same limits its rank has on the site.
- **The mod** uses the API with a mod token, not an API key. The mod token has its own limits and does not use the account's API daily quota.

Build order (see section 8): foundations, paid ranks, paid packs, public API, mod.
The API is planned after paid packs because paid packs need signed download links first. The API then reuses them.

---

## 2. What exists today

These facts shape the plan.

**Ranks and money**

- `src/services/ranks.js` lists 20 ranks. The customer ranks are `member`, `donator`, `vip`, `vip+`, `mvp`, `mvp+`, `gold`, `gold+`. The others are staff ranks: `dev`, `vip++`, `sr-admin`, `tester`, `admin`, `trainee`, `overlord`, `co-owner`, `mod`, `owner`, `mvp++`, `sr-mod`.
- Ranks are permanent. Accounts have no `rankSince` date, no source, and no expiry.
- Coin shop: VIP costs 2,500 coins and MVP costs 5,000 coins (`routes/api.js`). Donator comes from a crypto donation (`/donate`).
- Rank keys (`src/services/rankKeyService.js`) exist only for `donator`, `vip` and `mvp`.
- Three separate rank lists exist: display in `ranks.js`, purchase order `RANK_POWER` in `routes/api.js`, and the key set in `rankKeyService.js`. They must become one list.
- The only real-money path today is the crypto donation webhook. There is no card checkout, no order model and no payment provider.
- Coins, purchases and rank keys live in the accounts database (`accountInfo`), which is a separate connection from the pack database. The rank purchase code uses conditional updates and pending markers, not database transactions. New money code must use the same pattern.

**Upload, bundle and profile**

- Upload limit is 100 MB everywhere: `routes/upload.js` (`MAX_FILE_SIZE`), `public/js/upload.js` (`MAX_PACK_BYTES`), `routes/api.js` (`packEditUpload`), `discord/bot.js` and `src/config/limits.js`. Multer sets the limit when the upload starts, so a per-rank limit needs a check before multer reads the file and a top multer limit of 600 MB.
- The 24-hour allowance is 10 packs and 1 GB for every account (`src/config/limits.js`).
- Bundle download is capped at 12 packs in two places in `routes/studio.js` (lines 420 and 440).
- Saved searches have no cap today (`src/services/studioService.js`).
- Profile themes and backgrounds come from the coin shop and need a purchase (`hasCosmetic`). Name fonts and profile banners do not exist.

**Packs and downloads**

- `models/Pack.js` has no price, access type or file hash.
- `GET /packs/:id/download` is public. It streams the file from GridFS and counts a download. It has no access check.
- Every pack is a ZIP archive (`.mcpack` or `.zip`). Paid files will be plain ZIP files too.

**Existing JSON routes**

- `GET /api/packs` and `GET /api/packs/:id` are public JSON for Sakura.hook. They have no key and only the site-wide rate limit (300 requests per 15 minutes per IP, successful requests are skipped).
- `POST /api/convert` is public, 10 conversions per 15 minutes per IP, maximum 100 MB. It is mounted before the CSRF-wrapped API router in `server.js`.
- The site uses cookie sessions and CSRF for browser writes. There is no token authentication of any kind.
- `express.json({ limit: '2mb' })` runs for all routes in `server.js`, so a payment webhook that needs the raw body must be mounted before it or use the `verify` option.

**Legal pages**

- Only `/privacy` exists. There are no terms, refund, seller or API terms pages, and no cookie banner.
- There is no email sender in the project.

**The mod**

- `sakura-hook/` is a Java 17 desktop app and CLI. It uses only the JDK, has a stub-catalog test script, and talks to `/api/packs`, `/api/packs/:id` and `/packs/:id/download`. It has no sign-in, no token, no in-game part and no crown.
- Its README says Java client features belong in a Fabric or NeoForge mod.
- There is no Fabric mod, no Minecraft account link and no device link flow.
- CI (`.github/workflows/ci.yml`) runs Node checks and tests, Playwright UI checks, the CSS build and a Render deploy. It has no Java job.

---

## 3. Shared foundations

These pieces are built first because all four parts use them.

### 3.1 One limits table

Add `src/services/entitlements.js`. It is the only place that knows what a rank can do.

- `PAID_TIERS`: `donator`, `vip`, `vip+`, `mvp`, `mvp+`, `gold`, `gold+`, in that order.
- `RANK_ORDER`: `member` = 0, then the tiers in order (1 to 7).
- `planFor(account)`: returns the account's plan. Paid ranks map to themselves. Staff ranks map to `member`, unless the account has `planOverride` set by an admin. This keeps staff badges and paid perks separate.
- `limitsFor(plan)`: returns the full perk table in section 4.2 as numbers.
- `canDownload(pack, viewer)`: the one access check for free, paid and members-only packs. It returns `{ allowed, reason }`.

The browser, the JSON routes, the public API and the mod all read the same table.
Send the current account's limits to the page (`GET /api/account/me`, upload page and shop page), so the browser never keeps its own copy of a limit.

Replace the three rank lists with this module:

- `RANK_POWER` in `routes/api.js` becomes `RANK_ORDER`.
- The key set in `rankKeyService.js` becomes `PAID_TIERS`.
- `ranks.js` keeps the display labels and colours for all ranks, including staff ranks.

### 3.2 Account fields

Add to accounts in the accounts database:

| Field | Use |
| --- | --- |
| `rankSince` | Date the account first got a paid rank. Used for the time crown. Kept on upgrade. |
| `rankSource` | `admin`, `coins`, `key`, `donation` or `checkout`. |
| `rankOrderId` | Order that granted the current rank, when it came from checkout. Used for refunds. |
| `planOverride` | Staff-only plan override. Empty by default. |
| `modSync` | List of `{ packId, addedAt }` for the mod. Limit by plan. |

Backfill: for accounts that already hold a paid rank, set `rankSince` to `updatedAt` once and note this in the release. The plan does not claim to know the real date.

### 3.3 Feature flags

Add `FEATURE_PAID_RANKS`, `FEATURE_PAID_PACKS`, `FEATURE_PUBLIC_API` and `FEATURE_MOD`. Each is off by default. A half-built money feature must not show on the live site. Routes return the normal 404 page when a flag is off.

### 3.4 Payment provider boundary

Do not call a provider directly from routes. Add `src/services/payments/`:

- `provider.js`: the interface.
- `fakeProvider.js`: a local test provider. It creates a test checkout page, sends signed webhook events and supports refunds.
- `stripeProvider.js` or `paddleProvider.js`: written only after the provider is chosen (section 5.2).

Interface:

```text
createCheckout({ kind, orderId, amountMinor, currency, description, successUrl, cancelUrl })
refund({ paymentId, amountMinor })
verifyWebhook(rawBody, headers)
getPayment(paymentId)
```

Rules for all money code:

- Store money as whole numbers in minor units (cents) with a currency code. All money in this plan is USD. Never store money as a float.
- Prices come from the server. Never read a price from the browser.
- Grant access only from a verified webhook, never from a browser redirect.
- Save each webhook event id before acting on it. A repeated event must change nothing.
- Round each fee to the nearest cent. Seller net = amount minus fees.

### 3.5 Legal pages before money

Build these pages before the first real payment: terms, refund policy, seller terms, API terms (including the no-repost rule), and a cookie banner. A privacy policy page already exists and needs an update for payment data.

If a provider acts as merchant of record, name it as the seller on the terms page. If Sakura is the seller, the tax section needs advice before launch.

---

## 4. Paid ranks

A rank is Sakura's membership. There is no separate subscription at launch.

### 4.1 Rank rules

- All ranks stay **permanent** at launch. No renewals and no expiry. Accounts get optional `rankExpiresAt` later if a subscription is added.
- Keep the current coin prices: VIP 2,500 coins, MVP 5,000 coins. Add real-money checkout for every tier.
- A buyer pays the full price of the higher rank. There is no credit for the lower rank.
- A purchase of the same or a lower rank is refused, as it is today.
- Rank keys and admin grants work for every tier in `PAID_TIERS`.
- Staff ranks keep their badge and colour. Staff get `member` perks unless an admin sets `planOverride`.

### 4.2 Perk table

| Perk | Member | Donator | VIP | VIP+ | MVP | MVP+ | Gold | Gold+ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Upload file size | 100 MB | 150 MB | 200 MB | 250 MB | 300 MB | 400 MB | 500 MB | 600 MB |
| 24-hour upload allowance | 10 packs / 1 GB | same | same | same | same | same | same | same |
| Bundle download packs | 12 | 13 | 16 | 20 | 30 | No limit | No limit | No limit |
| Saved searches | 3 | 3 | 5 | 8 | 10 | 15 | 20 | No limit |
| API calls per day (after access is approved) | 1,000 | 2,000 | 5,000 | 10,000 | 20,000 | 30,000 | 40,000 | 50,000 |
| Packs in the mod sync list | 10 newest | 25 | 25 | 25 | 25 | 25 | 50 | No limit |
| Members-only picks per week | 0 | 2 | 5 | 10 | 15 | 20 | 25 | 25 |
| Rank profile theme (rank pool) | No | No | Yes | Yes | Yes | Yes | Yes | Yes |
| Profile name font | No | No | No | Yes | Yes | Yes | Yes | Yes |
| Profile banner | No | No | No | No | Yes | Yes | Yes | Yes |
| All shop themes, fonts and banners without buying them | No | No | No | No | No | No | No | Yes |
| Sell paid packs | No | No | No | No | No | No | Yes | Yes |
| Commissions: apply as creator / priority listing | No | No | No | No | No | Apply | Priority | Priority |
| Seller fee | - | - | - | - | - | - | 15% | 10% |
| Download gate skip (only if gates are added) | No | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| No ads (only if ads are added) | No | No | No | No | Yes | Yes | Yes | Yes |

Numbers that come from the scope document: upload size, API calls, members' picks, bundle slot for Donator, seller rights. Numbers marked **proposal**: bundle sizes above Donator, saved-search caps above Member and VIP, Donator picks (2), Donator and Gold API calls, the mod sync split, profile theme/font/banner split, and the 15% / 10% seller fee. Section 9 asks for a yes on these.

Scope conflicts this table settles:

- Scope item 9.4 says VIP+ skips the gate; section 16 says Donator skips it. This plan follows section 16 (Donator and up). There are no ads or gates today; the rows are kept only as future hooks.
- Scope item 9.7 says "unlimited sync for paid"; item 10.1 says "unlimited sync for Gold+". This plan gives 25 packs to Donator through MVP+, 50 to Gold and no limit to Gold+.

### 4.3 Rank prices (proposal)

| Rank | Today | Real money, one-time |
| --- | --- | --- |
| Donator | Crypto donation from $1 | Crypto donation, as today |
| VIP | 2,500 coins | $4 |
| VIP+ | Not sold | $8 |
| MVP | 5,000 coins | $12 |
| MVP+ | Not sold | $18 |
| Gold | Not sold | $30 |
| Gold+ | Not sold | $45 |

Prices live in one server table. The shop page reads them from the server.
Coin purchases stay as they are. Coin and key upgrades keep working with the new order check.

### 4.4 Time crown levels

- Levels: Bronze (day 1), Silver (3 months), Gem (6 months), Emerald (12 months), Gold (24 months).
- Count calendar months, not 30-day steps.
- The level comes from `rankSince`. Upgrades keep the first date. Removing a rank clears the date.
- Show the crown next to the rank on profiles, comments, the shop success page and the pack page. The in-game crown comes with the mod (section 7.4).

### 4.5 How a real-money rank purchase works

1. A signed-in user picks a rank and clicks the card button on the shop page.
2. The server reads the price from its own table and creates an `orders` row: `kind: 'rank'`, status `pending_payment`, with the rank and price snapshot.
3. The server calls `createCheckout` and redirects the browser to the provider's hosted page. No card data touches Sakura.
4. The provider sends a signed webhook to `POST /api/webhooks/payments`. The server saves the event id, checks the signature and checks the amount and currency against the order.
5. On a paid event, the server applies the rank in one conditional update: the account must not already hold the same or a higher rank. It sets `rank`, `rankSince` (if empty), `rankSource: 'checkout'` and `rankOrderId`, marks the order `paid`, and writes an audit log line.
6. The user returns to `/shop/success?order=...`. That page only reads the order. It never grants a rank.
7. If the account already has that rank or higher when the webhook arrives, try an automatic provider refund. If that fails, mark the order `needs_review` and show it to an admin.
8. Pending orders older than the provider checkout lifetime are marked `expired` by a small cleanup on read or on a timer.

Refunds of rank orders are manual at first. A refund removes the rank only when the account still holds that exact rank and `rankOrderId` matches the order. It never lowers a higher rank.

### 4.6 Members-only packs (rank perk)

- Add pack access type `members` (section 5.1). Owners can opt a pack in.
- Add a "Members' vault" page under `/texture-packs` listing members-only packs.
- A rank holder claims a pack from the vault. A claim saves a `memberClaims` row (unique per account and pack) and grants download access like an order.
- The weekly allowance is the table in section 4.2. Weeks start Monday 00:00 UTC. The weekly count comes from `memberClaims` for that account and week.
- Claims stay valid if the owner later changes the pack's access type. New claims stop.
- The pack page shows the members' claim state and the weekly allowance for the viewer.

### 4.6b Members-only vault as a rank perk

This row is a candidate to add to the perk table in section 4.2, scoped to VIP and VIP+ for now.

| Perk | VIP | VIP+ |
| --- | --- | --- |
| Members-only vault access | Later | Yes |

The vault is the same members-only pick mechanic from section 4.6: a rank holder claims a pack from the Members' vault, and the claim counts against the weekly allowance. This row does not add a new claim pool; it only names the vault as a perk so the shop card can list "Members' vault" for VIP and VIP+.

Decision: give the members-only vault to VIP+ first. VIP gets it later. The build step is Step 1b in section 8.

### 4.7 Server changes for ranks

- **Upload size**: `enforceUploadAllowance` in `routes/upload.js` checks the account plan before multer runs and reads the maximum from `limitsFor`. Set multer's hard limit to 600 MB. Re-check the real file size after upload. Send `maxFileMb` in the upload page quota so `public/js/upload.js` stops using its own 100 MB constant. Update the pack edit upload in `routes/api.js` and the Discord bot limit to use the plan limit too.
- **Bundle**: both slices in `routes/studio.js` use `limitsFor(plan).bundlePacks`. "No limit" still needs a sane top limit, for example 100 packs, so one request cannot build a huge ZIP.
- **Saved searches**: add a server-side count check in `studioService` when a user saves a search.
- **Profile**: gate the rank theme, name font and banner by plan in `updateAccount`. A banner is resized with `sharp` like the cover studio and stored in GridFS. `hasCosmetic` treats a Gold+ account as owning built-in themes, fonts and banners.
- **Shop page**: show coin price and money price side by side. Show "Owned", the upgrade rule and the current limits for the viewer.
- **Admin panel**: grant or remove a rank with a source and a note; set `planOverride`; see rank orders and refunds.
- **Account responses**: `publicAccount` and `GET /api/account/me` include `plan`, `rankSince`, the crown level and `limits`.

### 4.8 Tests for ranks

- Unit tests for `limitsFor`, `planFor` (paid, member and staff ranks) and crown levels (calendar months, day 1, upgrade keeps date).
- Upload tests: each rank's maximum size; a file over the plan limit gets a clear 413; the 24-hour allowance still applies.
- Rank order tests with the fake provider: paid event applies once; a repeated event changes nothing; wrong amount is refused; buying a lower rank is refused; an automatic refund path when the rank is already held.
- Coin and key tests still pass after the shared rank order is in place.
- Render tests for shop, upload, profile and vault pages.

---

## 5. Paid packs

### 5.1 Access types and pack fields

Add to `models/Pack.js`:

| Field | Values | Notes |
| --- | --- | --- |
| `access` | `free`, `paid`, `members` | Packs with no value are `free`, like packs with no `status`. |
| `priceMinor` | Whole cents | Only for `paid`. Minimum $4.99, maximum $150.00 at launch (see section 5.5). |
| `currency` | `USD` | One currency at launch. |
| `fileSha256`, `javaFileSha256` | Hex string | For the mod and API download checks. A script backfills old packs. |

Rules:

- Only accounts with the Gold or Gold+ plan, an approved seller profile and a completed ownership declaration can set `access` to `paid` or `members`.
- The pack owner is `uploaderId`. A pack with no owner cannot be sold.
- A price change applies to new orders only. Past orders keep their price and access.
- Moving a free pack to `paid` keeps access for people who already hold a claim or order. New buyers pay.
- The owner and admins can always download their pack, as today. A rejected pack stays unavailable to everyone.
- `access: 'members'` packs need no price.

### 5.2 Payment provider

Needed for: hosted checkout, signed webhooks, refunds and later subscriptions. No card data on Sakura servers.

Checked on 21 December 2026:

| Provider | Model | Fee on the provider page | Fit for Sakura |
| --- | --- | --- | --- |
| Lemon Squeezy | Merchant of record | Not open to new stores; stops payments 31 March 2027 | No |
| Paddle | Merchant of record | 5% + $0.50 per transaction | Good if it allows Sakura to sell creator packs and pay creators |
| Stripe Managed Payments | Merchant of record | 3.5% on top of normal Stripe processing fees | Good if Sakura is eligible |
| Stripe Checkout + Connect | Sakura is the seller; Connect pays sellers | Standard card fees plus Connect fees | Real marketplace payouts, but every seller needs KYC and a bank account, and Sakura handles tax |

**Proposal**: use a merchant-of-record provider (Stripe Managed Payments if eligible, otherwise Paddle), and pay sellers by PayPal or crypto by hand at first, as the scope says. A merchant of record collects and remits VAT and sales tax. That removes tax registration and filing from Sakura at launch.

Before building paid packs, confirm three things with the provider:

1. Sakura's country and business type are accepted.
2. The provider allows Sakura to sell packs made by other people and pay those creators itself.
3. Refund and chargeback handling matches Sakura's refund policy.

If no merchant-of-record provider allows creator sales, the fallback is Stripe direct with Stripe Tax. That needs tax advice first. Paid packs do not launch until this is settled.

Fees change. The example table in section 5.5 uses a fee of about 5% + $0.50 per sale. Replace it with the real provider fee before launch.

### 5.3 Checkout, orders and entitlements

Collections live in the accounts database, next to coins and rank keys. The pack file stays in the main database. Use idempotent updates, not cross-database transactions.

- **`orders`**: `{ kind: 'pack', accountId, username, sellerUsername, packId, packName, amountMinor, currency, platformFeeMinor, providerFeeMinor, sellerNetMinor, status, provider, providerRef, providerPaymentId, createdAt, paidAt, refundedAt }`.
  Statuses: `pending_payment`, `paid`, `needs_review`, `refund_pending`, `refunded`, `disputed`, `cancelled`, `expired`.
- **`paymentEvents`**: `{ provider, eventId (unique), type, orderId, receivedAt, payload }`.
- **`entitlements`**: `{ accountId, packId, source: 'order' | 'member_claim' | 'admin', orderId, active, grantedAt, revokedAt, reason }`.
  One active entitlement per account and pack (partial unique index).
- **`ledger`**: `{ sellerUsername, orderId, type: 'sale' | 'refund' | 'payout' | 'adjustment', amountMinor, availableAt, note, createdAt }`.
- **`payouts`**: `{ sellerUsername, amountMinor, method, address, status: 'requested' | 'paid' | 'rejected', requestedAt, paidAt, reference, handledBy }`.
- **`sellerProfiles`**: `{ username, displayName, country, payoutMethod, paypalEmail, cryptoNetwork, cryptoAddress, approved, approvedBy, approvedAt, rightsAcceptedAt, sellerTermsAcceptedAt, updatedAt }`.

Flow:

1. On a paid pack page, a signed-in buyer clicks **Buy**. The server creates an order with server-side price and fee snapshots and calls `createCheckout`.
2. The provider webhook marks the order `paid` and creates the entitlement in the same action (order status changes `pending_payment` to `paid` first; a repeated event sees `paid` and stops).
3. With the entitlement, the server writes ledger rows: a sale credit for the seller (with `availableAt` for the hold) and the platform fee. The provider fee comes from the payment record.
4. The buyer returns to the pack page. The page reads the entitlement from the database.
5. The buyer can download right away. Refunds and chargebacks revoke the entitlement and add a negative ledger row.

Guest checkout is **not** in the first release. It needs an email sender for receipts and claim links, and there is none today. Accounts are free and take a minute. Add guest checkout later with an email provider.

### 5.4 Download access

One function, `canDownload(pack, viewer)`, answers every download path:

| Pack state | Who can download |
| --- | --- |
| Approved, `free` | Anyone |
| Approved, `paid` | Owner, admins, and accounts with an active entitlement |
| Approved, `members` | Owner, admins, and accounts with a claim |
| Pending | Owner only |
| Rejected | Nobody |

Paths that use it:

- `GET /packs/:id/download` (web page and current Sakura.hook). It requires a signed-in session for paid and members packs. A signed-out visitor gets the login redirect with a return link.
- The public API and the mod get a signed download grant (section 6.5). The grant records the account, pack and edition, lasts 10 minutes and can be used once. Access is checked again when the grant is made and when it is used.

Other points:

- The catalog rows (`/api/packs`, `/api/v1/packs`) show that a pack is paid and its price. They never return file ids or file bytes for a paid pack.
- Members-only and paid packs do not show in the public library by default. Members-only packs show on the Members' vault page. Paid packs can show in the library with a price label, or stay hidden until bought; **proposal**: show them with a price label and keep them out of search until the paid pack feature is on.
- Download counting and the `PackSignal` rows stay as they are. A download counts when the file stream starts.
- Add `GET /api/account/library` items for purchased packs: name, seller, last update and download link.

### 5.5 Seller fees, holds and payouts (proposal)

- Price range: $4.99 to $150.00. See the fee check below for why the minimum is not $2.50.
- Seller fee: 15% for Gold, 10% for Gold+. The provider fee comes off the gross amount before the split.
- Hold: 7 days after payment. The seller's first sale: 30 days.
- Payout minimum: $25. Method: PayPal or crypto, paid by an admin at first. The admin sees only the amount that is available, pays it, then marks the payout paid with a reference.
- A seller with a payout request that is paid and later gets a refund gets a negative balance, taken from later sales.

Example with an assumed provider fee of 5% + $0.50:

| Price | Provider fee | Gold fee (15%) | Gold seller gets | Gold+ fee (10%) | Gold+ seller gets |
| --- | --- | --- | --- | --- | --- |
| $4.99 | $0.75 | $0.75 | $3.49 (70%) | $0.50 | $3.74 (75%) |
| $9.99 | $1.00 | $1.50 | $7.49 (75%) | $1.00 | $7.99 (80%) |
| $24.99 | $1.75 | $3.75 | $19.49 (78%) | $2.50 | $20.74 (83%) |

Why the minimum is $4.99: at $2.50 the provider fee is about $0.63 and a 15% fee is only $0.38. The platform would lose about $0.25 on every sale.

Payout data (PayPal address or crypto address) is visible only to the owner and admins. It is never returned on public profiles or catalog responses.

### 5.6 Refunds and disputes

- A buyer asks for a refund through the pack report form or contact page. Admin decides. Seller terms and the refund policy say when refunds are given: file not as described, duplicate purchase, broken file the seller does not fix. Digital goods are otherwise final.
- A refund calls the provider refund API. A refund webhook (or the api answer) marks the order `refunded`, revokes the entitlement, adds a negative ledger row, removes the "Bought it" mark and keeps the order for records.
- A chargeback webhook marks the order `disputed`; when it is lost, it becomes `refunded` with reason `chargeback`. Admin can also revoke entitlements for fraud.
- Refunded buyers lose the download. Files they already downloaded stay on their disk. The plan says this plainly and does not promise copy protection.

### 5.7 Seller and buyer pages

Seller:

- Seller settings page: payout method, payout address, country, ownership declaration, seller terms. Shows `pending` until an admin approves.
- Pack edit form gets **Access** (free, paid, members) and **Price**, with a fee preview and the current plan's fee.
- New Studio page **Sales**: gross, fees, refunds, pending balance, available balance, sales list, payout requests and payout history.
- Pack price changes and the access change show a short warning about existing buyers.

Buyer:

- Pack page: price, **Buy**, **Owned** state, download button for allowed editions, seller badge.
- **Owned** list in the account library.
- Comment mark **Bought it** for accounts with an active entitlement. It is computed when the page is read, so a refund removes it.
- Pack update notice for buyers on their library page when the owner posts a changelog or replaces a file. No email at launch.

Admin:

- Seller approvals, orders, refunds, disputes, payout queue, ledger by seller, and a seller balance view.

### 5.8 Copy protection reality

Paid packs are ZIP files that a buyer can open. A download gate, a per-buyer download page and a signed link stop casual sharing of links. They do not stop a buyer from re-uploading the file.

Plan:

- At launch: no DRM promise. Paid downloads need the buyer's account, links expire, and refunds remove access. The API terms forbid rehosting and scraping.
- Medium option later: put the buyer's order id in the archive as a comment or a small note file, so a leaked copy points to the source. This must be tested so the pack still loads in Minecraft.
- "High" protection is not planned. The scope lists copy protection levels; this plan offers only the two steps above and says clearly that copying is limited, not prevented.

### 5.9 Tests for paid packs

- Fee maths: examples from section 5.5, rounding, net = gross minus fees.
- Checkout with the fake provider: paid event grants once; repeated event does nothing; amount or currency mismatch refuses and flags the order; unknown order id does nothing.
- Access: free downloads unchanged; paid pack needs an entitlement for page, API grant and mod; owner and admin always allowed; refund revokes; pending and rejected behave as today.
- Ledger: sale credit with hold date, refund reversal, payout debit, negative balance carry.
- Seller rights: a non-Gold account cannot set a price; an unapproved seller cannot publish a paid pack; changing price does not change an old order.
- Grant: expires in 10 minutes, single use, wrong account cannot use another account's grant.
- Webhook route: works without CSRF and with a raw body; signature failure returns 4xx and changes nothing.

---

## 6. Public API

### 6.1 Shape and versioning

- Public API lives at `/api/v1`. It answers JSON only.
- Existing `/api/packs` and `/api/packs/:id` stay for Sakura.hook browsing and are marked legacy in the docs. They never return paid files.
- Error shape: `{ "error": "message", "code": "machine_code" }`, with proper HTTP status codes. Examples: `401 invalid_key`, `403 purchase_required`, `403 plan_required`, `404 not_found`, `429 rate_limited`, `429 daily_quota_exceeded`, `413 file_too_large`, `422 conversion_failed`.
- Auth is an `Authorization: Bearer <key>` header. No cookies and no CSRF. Mount `app.use('/api/v1', publicApiRouter)` before the CSRF-wrapped `/api` router in `server.js`, the same way the converter router is mounted now.
- Every response sends quota headers when a key is used: `X-Quota-Limit`, `X-Quota-Remaining`, `X-Quota-Reset` (ISO time of the next 00:00 UTC).
- API requests do not depend on the session cookie. A key stands for its account for read and download calls only.

### 6.2 Access requests, keys and scopes

- A signed-in user opens `/docs/api` and asks for API access: project name, description, website (optional). This writes an `apiAccessRequests` row.
- An admin approves or denies the request in the admin panel. Approved accounts can create keys.
- Account page `/profile/api` lists keys: label, prefix, created, last used, revoke. A new key is shown once; only a hash is stored.
- Key format: `sk_<keyId>_<secret>`. Look up by `keyId`, then compare the SHA-256 hash of the full key in constant time. Store `keyId`, `prefix` (for display) and `keyHash`.
- Limit: 5 active keys per account. Revoked keys stay in the list for the audit trail.
- Scopes: `read` (catalog, detail, download grants, `/me`) and `convert` (conversion jobs). A key can have both. The create form offers both, with convert disabled when the plan is below MVP+.
- All key create, revoke and access decisions write an audit log row.

An unauthenticated or revoked key gets `401` with no quota headers. Failed auth does not count against the daily quota.

### 6.3 Limits and quotas

- Per minute: 60 requests per key; 120 requests per IP. Use `express-rate-limit` with the key id as the key function for the keyed limit. Keep the site-wide limiter out of the way of `/api/v1` successful calls; add a test that a key can make its normal calls without hitting the site limiter.
- Per day: the plan limit from section 4.2. Store a row in `apiUsage` per key and UTC day (`{ keyId, day: 'YYYY-MM-DD', count }`, unique index, TTL 3 days). Increment for every authenticated request, including requests that later fail validation. Reset at 00:00 UTC.
- Over the daily limit: `429 daily_quota_exceeded` with `X-Quota-Reset`.
- Per-minute counters are in memory. That is fine for one Render instance. If Sakura runs more than one instance, move them to MongoDB or a shared store.
- Conversion jobs: same 100 MB limit as the web converter, 10 jobs per 15 minutes per key, and each job counts as one API call. Plan gate: MVP+ and above. This matches scope item 11.4.
- Mod tokens have their own limits (section 7), not the API quota.

### 6.4 Endpoints

| Method and path | Auth | What it does |
| --- | --- | --- |
| `GET /api/v1/me` | Key (`read`) | Account name, rank, plan, limits, today's usage and remaining calls. No email. |
| `GET /api/v1/packs` | Key (`read`) | List packs. Query: `q`, `play`, `category`, `resolution`, `version`, `sort`, `limit` (1 to 100, default 20), `skip` (up to 10,000). Reuses `readLibraryFilters`, `buildPackFilter`, `browsePacks` and `countBrowsePacks`. |
| `GET /api/v1/packs/:id` | Key (`read`) | One pack: name, description, resolution, category, tags, uploader, thumbnail URL, stats (downloads, views, likes, rating), editions (Java yes/no, Bedrock yes/no), versions, file sizes, `access` and price when paid, `updatedAt`. |
| `GET /api/v1/packs/:id/download?edition=bedrock\|java` | Key (`read`) | Returns `{ downloadUrl, expiresAt, fileName, sizeBytes, sha256 }`. `403 purchase_required` or `members_only` when the account has no access. |
| `GET /api/v1/downloads/:token` | Token only | Streams the file once from GridFS, counts the download and logs the signal. Expired or used token: `410`. |
| `POST /api/v1/convert` | Key (`convert`) | Multipart `.zip` or `.mcpack` plus `targetVersion` and optional `preserveFormat`. Plan MVP+ or higher. Returns `202` with a job id. |
| `GET /api/v1/convert/:jobId` | Key (`convert`) | Job state: `queued`, `working`, `done` or `failed`, plus a signed result link for 1 hour when done. |

Response row for a pack:

```json
{
  "id": "...",
  "name": "Pxrple 16x",
  "description": "...",
  "resolution": "16x",
  "category": "pvp",
  "tags": ["low-fire"],
  "uploader": "Sakura",
  "thumbnailUrl": "https://sakura.xyz/packs/.../thumbnail",
  "downloads": 120,
  "views": 400,
  "likes": 12,
  "rating": { "average": 4.6, "count": 9 },
  "editions": { "bedrock": true, "java": true },
  "versions": { "bedrockVersion": "1.21.11", "javaVersion": "1.21.11" },
  "fileSize": 2048000,
  "access": { "type": "paid", "priceMinor": 999, "currency": "USD" },
  "createdAt": "2026-12-01T10:00:00.000Z",
  "updatedAt": "2026-12-20T09:00:00.000Z"
}
```

`owned` is added when the key's account has an entitlement or claim.

### 6.5 Signed download grants

- A grant row: `{ tokenHash, kind: 'api' | 'mod', accountId, packId, edition, expiresAt, usedAt }`. The token is random, at least 32 bytes, from a URL-safe generator. Store only its hash.
- Lifetime: 10 minutes. One use. The first successful stream marks it used. If the stream fails before any bytes are sent, the grant stays usable.
- The grant is re-checked against `canDownload` when it is created and when it is used. A refund inside the 10 minutes blocks the download.
- The link host is always sakura.xyz. The API terms forbid rehosting files, sharing keys, and hiding the link behind another download host.
- The file name comes from the pack's stored original name, cleaned as it is today. `Content-Type: application/octet-stream`. `Content-Disposition: attachment`.

### 6.6 Conversion jobs

- `POST /api/v1/convert` saves an `apiJobs` row, buffers the file in memory through multer (same 100 MB cap and validators as `routes/converter.js`), and returns `202` with the job id.
- The job runs in the same process with `convertPack` and saves the result in GridFS bucket `apiConvertResults`. The job row stores only the result file id, not the input.
- A restart marks `working` jobs `failed` with "server restarted, send the file again". This is honest for a small single-instance deployment.
- Jobs and result blobs are deleted after 24 hours by a cleanup on read or a timer. Result links expire after 1 hour and can be used once.

### 6.7 Docs, admin and tests

- `/docs/api` is a public EJS page: quick start, key header, each endpoint with a curl example, response fields, errors, quotas per rank, convert gate, and links to API terms and the no-repost rule. Add a footer link.
- Admin gets an **API** section: access requests, keys with owner and last used, revoke, and today's usage per key.
- Tests (real MongoDB):
  - Key lifecycle: request, approve, create (secret shown once), list, revoke; revoked and malformed keys get 401.
  - Quotas: count per day, limit from plan, 429 with reset header, next UTC day resets.
  - Per-minute limit per key.
  - Grants: expire, single use, wrong pack or account refused, paid pack without entitlement refused, refund blocks.
  - Convert: plan gate, file checks, job states, cleanup, restart marks jobs failed.
  - Legacy `/api/packs` still works and leaks no paid file ids.
  - Docs page renders.

---

## 7. The mod

There are two pieces:

- **Sakura.hook** (exists): Java desktop app and CLI for Java and Bedrock folders. It gains an optional account link, the mod sync list, and paid/members downloads.
- **Sakura Fabric mod** (new): a client-side mod that shows synced packs inside Minecraft, installs and updates them, and draws the rank crown on nametags for other mod users.

The Fabric mod is not a cheat, a HUD, a client or a mod directory. It only reads the account's sync list, writes pack files to the game's resource pack folder, and draws a cosmetic crown.

### 7.1 Link your game

Use a device link. The player never types a Sakura password into the mod.

1. In the mod (or Sakura.hook), press **Link account**. The client calls `POST /api/v1/mod/link/start` with `{ client: 'fabric-mod' | 'hook', minecraftName, minecraftUuid }`. The server returns `{ code, verificationUrl, expiresAt }` (code like `ABCD-EFGH`, 10 minutes).
2. The mod shows the code and a button that opens `https://sakura.xyz/link`.
3. The player signs in on the site, enters the code, sees what is being linked (client, Minecraft name if sent) and presses **Approve**.
4. The mod polls `POST /api/v1/mod/link/poll` every 3 seconds. On approval it gets `{ token: 'mt_...', account, limits }`. It stores the token in its config file with owner-only permissions where the system allows it.
5. Codes are single use and expire in 10 minutes. A denied code returns `denied` and stops.

Tokens:

- Format `mt_<linkId>_<secret>`, hash stored in `linkedGames`. Scopes: `sync`, `download`, `report`, `crowns`.
- A token does not expire, but the player sees it under **Linked apps** on the profile page: client, Minecraft name, created, last seen, revoke. Revoked tokens get `401` at once.
- The mod never sends the session cookie. A token gives no access to purchases, payment data, email or account settings.
- Poll and start are rate limited per IP.

### 7.2 Sync list and downloads

- On the site, signed-in users get **Add to my game** on pack pages. It adds `{ packId, addedAt }` to `modSync`. The same button removes it. A full list shows the plan limit and an upgrade link.
- `GET /api/v1/mod/sync` returns the account's list, newest first, with a row per pack: id, name, `updatedAt`, access type, `allowed`, editions with size and SHA-256, and the pack page URL. Packs with no access (paid not bought, members not claimed) are marked `locked` with the reason. A members' pack with no access still shows as locked, with a "Claim on site" link.
- `GET /api/v1/mod/packs/:id/download?edition=java` returns a signed grant (section 6.5) when the account has access.
- Free accounts also get the 10 newest approved free packs in the sync feed, even with an empty list. Their own list is capped at 10 packs.
- Limits by plan are the table in section 4.2. Gold+ has no cap.

The mod gets the file, checks it, and keeps one copy:

- Checks: ZIP signature, archive opens, `pack.mcmeta` at the top for Java or `manifest.json` at the top for Bedrock, byte count matches `Content-Length`, size matches the sync row, SHA-256 matches the sync row. The SHA-256 check is new and stronger than Sakura.hook's current checks.
- Write to a temp file in the same folder, then move it into place. On update, remove the old file so the game cannot load two copies. Keep the install list and config safe from a half-written state, as Sakura.hook does now.
- The site's pack file is replaced through the existing owner edit and moderation flow. `updatedAt` changes, so the mod shows "Newer file".

Enabling packs in the game:

- First release target: put the files in `resourcepacks/` and enable them with the client resource pack API for the supported game version.
- Do a short spike on the chosen Minecraft version first. If enabling from code is not reliable, the first release copies the files and opens or points to the Resource Packs screen once. The plan does not promise automatic switching until the spike passes.

Installed report (optional, on by default with a setting):

- `POST /api/v1/mod/sync/installed` sends `{ packs: [{ id, edition, updatedAt, sha256, fileName }] }`.
- The site stores it on `linkedGames` and shows **Installed in game** / **Update available** in the account library.

### 7.3 In-game crown

- Linking from the Fabric mod stores the Minecraft name and UUID from the running game session on the linked game. The player can turn **Show my crown** off on the site.
- `GET /api/v1/mod/crowns?uuid=...&uuid=...` (up to 100 UUIDs per call) returns `{ crowns: [{ uuid, rank, label, color, tier }] }`. Only linked games with the crown turned on are returned. No usernames, emails or account ids.
- The mod asks once for the UUIDs of players in the current server tab list and caches the answer for 10 minutes. It draws a small crown above the nametag of matching players. Only clients with the mod see it.
- Rate limit: 60 calls per minute per token.
- The UUID is self-reported by the mod at link time. This is enough for a cosmetic crown. Changing the linked Minecraft name or UUID is limited to once every 7 days. A player can revoke the link at any time.

### 7.4 Fabric mod build

- New folder `mod/` with its own Gradle build and Fabric Loom. It is client-only and uses the Fabric API. The mod id is `sakura`.
- Minecraft needs Java 21 on current versions. The mod uses Java 21. Sakura.hook stays on Java 17 with its JDK-only build.
- Share plain Java code between Sakura.hook and the mod in one source folder (no Swing, no Fabric imports): pack row parsing, archive and size checks, SHA-256 check, install list logic. Both builds compile it, and the existing `sakura-hook/test.sh` checks keep covering it.
- Support **one current Minecraft Java version** first (pick it at build time). Add versions only when players ask; the scope lists PacksMC building five versions, and Sakura does not promise five at launch.
- Screens: a **Sakura** button on the title screen and in the pause menu; tabs for Sync list, Installed, Updates and Link. A link code button, copy button, open-site button, and a show-crown setting.
- Version check: `GET /api/v1/mod/version?mc=<version>` returns the latest mod version, download URL for the jar and release notes. The mod shows a notice, not an automatic update.
- Distribution: a `/mod` page with the jar link, install steps, link steps, supported versions and changelog. Jars come from GitHub Releases. CI gets a Java job for Sakura.hook tests, the shared core tests and the mod build.

### 7.5 Mod tests and checks

- Server tests: link start, approve, poll, single use, expiry, deny, revoke; token scope checks; sync list cap by plan and locked rows; free feed of 10 newest; installed report; crown batch, hidden crown and unknown UUID; version feed.
- Shared Java tests: SHA-256 mismatch refused, size mismatch refused, update replaces one file and keeps one history line, failed update leaves files byte-identical.
- Sakura.hook stub-catalog tests extended with: link flow, sync list download, locked pack refused, paid pack grant download.
- Fabric mod: Gradle unit tests for the download and install logic. Manual in-game checks with two clients on one server: crown visible only to the modded client; linked pack appears and loads; revoked link stops sync. The plan does not call the mod verified until these checks pass in a real game.

### 7.6 Mod safety and privacy

- Client-side only. Works on any server. No packets to servers, no gameplay change, no knockback or reach changes, no injection.
- Files touched: the game's `resourcepacks/` folder and the mod's own config folder. Nothing else in the game folder.
- No passwords in the mod. Tokens are revocable on the site.
- Crown data is public in game already (name and UUID are sent to clients). The API returns only rank and crown data for linked games.
- The mod is a separate download from the site; no Mojang code and no launcher files are copied or repackaged.

---

## 8. Build order

These steps match the scope document's phases 3, 5 and 6. They are separate from the discovery Phase 1 already done.

### Step 0: foundations

- Legal pages (terms, refunds, seller terms, API terms), cookie banner, privacy update.
- `src/services/entitlements.js` with the full table and tests.
- Account fields and the `rankSince` backfill.
- `src/services/payments/` with the fake provider; new collections and indexes created on demand like the current account collections.
- Feature flags, off by default.
- CI gets a Java job for Sakura.hook.

Exit check: tests pass, flags off changes no current page, and the limits table is the only source of limits.

### Step 1: paid ranks

- Rank ladder and limits in upload, bundle, saved searches, profile perks and Members' vault.
- Real-money rank checkout with the fake provider; provider chosen and wired for test mode.
- Rank keys for all tiers; admin grant, plan override and rank refund; time crown.
- Shop and upload page copy.

Exit check: in test mode, a rank purchase changes the account's limits; a repeated webhook changes nothing; a refund removes the rank only when it matches.

### Step 1b: Members' vault (VIP+ first, VIP later)

Most of this step is already in the working tree: `src/services/vaultService.js`, `views/hubs/members.ejs` and the claim routes. What is missing is the VIP+ gate. Today Donator and VIP can claim because their row in section 4.2 has a picks number above zero.

Pages:

- `/texture-packs/members`: vault list, "Your vault picks" summary and a Claim button. The list stays visible to everyone, like the public library; only the claim needs access.
- Pack page (`views/packs/detail.ejs`): "Members' vault" badge, "Claim in Members' vault" link and the owner access picker (`free` or `members`).
- `/texture-packs` hub card, the plan line in `shop.js` and the link on `views/shop-success.ejs`.

Models:

- Account database, next to coins: `memberClaims` `{ accountId, username, packId, weekKey, claimedAt }` with a unique index on `{ accountId, packId }` and an index on `{ accountId, weekKey }`. `vaultWeeklyCounters` `{ accountId, weekKey, count }` with a unique index on `{ accountId, weekKey }`, so two claims in one week cannot both pass the limit.
- Pack: `access` in `models/Pack.js` (`free`, `members`; `paid` comes in Step 2).

Routes:

- `GET /texture-packs/members` and `POST /texture-packs/members/:id/claim` in `routes/hubs.js`.
- `GET /packs/:id/download` in `routes/packs.js` and bundles in `routes/studio.js` call `canDownload(pack, viewer)`. A members' pack without a claim gets `members_only`.
- Public catalog `routes/api.js`: leave `members` packs out of `/api/packs` lists and detail, as today.
- `PATCH /api/packs/:id` owner opt-in to `members`: require the Gold or Gold+ plan now. Seller approval and the ownership declaration arrive with Step 2.

Limits:

- Add `vaultAccess` to `TIER_LIMITS` in `entitlements.js`: false for `member`, `donator` and `vip`; true for `vip+`, `mvp`, `mvp+`, `gold` and `gold+`.
- Keep `memberPicksPerWeek` as the weekly number: `vip+` 10, `mvp` 15, `mvp+` 20, `gold` 25, `gold+` 25. Weeks start Monday 00:00 UTC.
- The vault page, `getVaultSummary` and `claimPack` read `vaultAccess`. Without it: a summary of 0 picks, no Claim button, and `claimPack` returns 403 `plan_required` with a link to `/shop`.
- `shop.js` and `js/adminPanel.js`: show "Vault: VIP+ only" when `vaultAccess` is false, and the picks number when it is true.
- To open the vault for VIP later: set `vip.vaultAccess` to true in `TIER_LIMITS`. Keep Donator on false until a later decision. No route or view changes are needed.

Exit check: tests in `test/paid-ranks.test.js` cover it. Donator and VIP get 403 `plan_required` and see no Claim button. VIP+ claims up to 10 packs in one week and the 11th is refused with `weekly_limit`. The next Monday resets the count. A claimed pack downloads for the claimant and returns `members_only` for others. The current vault test uses a Donator account and must change to VIP+.

### Step 2: paid packs

- Seller profile and approval; pack access, price and hashes.
- Orders, webhooks, entitlements, ledger, refunds and disputes.
- Gated downloads and signed grants; owned library; "Bought it" mark; buyer update notice.
- Seller Sales page; admin seller, order, refund and payout pages; manual payouts.

Exit check: in test mode, a buyer pays, downloads, gets a refund and loses the link. No paid file is reachable through `/api/packs` or without an entitlement.

### Step 3: public API

- API access requests, keys, scopes and admin pages.
- `/api/v1` endpoints, limits, usage, docs page.
- Signed grants shared with paid packs; conversion jobs.
- Sakura.hook switches its catalog calls to `/api/v1` (with a key) or keeps the legacy catalog; it gains key auth for download grants.

Exit check: the API tests pass; a paid pack download through the API follows the same access rules as the website.

### Step 4: mod

- Linked games, device link, mod tokens, sync, installed report, crowns, version feed.
- Sakura.hook account link and sync list.
- Fabric mod for one game version: link, sync, download, verify, install, update, crown; `/mod` page.

Exit check: the server and Java tests pass; manual in-game checks pass with two clients.

---

## 9. Decisions to confirm before build

Each line gives the plan's default. Change a line before the step that needs it.

1. **Rank prices** in section 4.3 and one-time ranks (no subscription). Default: one-time, prices as proposed.
2. **Rank gaps** marked proposal in section 4.2: bundle sizes, saved-search caps, Donator picks, Donator and Gold API calls, mod sync split, profile perk split, seller fee 15% / 10%.
3. **Payment provider**: Stripe Managed Payments or Paddle as merchant of record, with manual PayPal/crypto payouts. Confirm the provider accepts Sakura and creator payouts before Step 2.
4. **Paid pack minimum price**: $4.99. A $2.50 minimum loses money at the proposed fees.
5. **Hold and payout rules**: 7 days (30 days for a first sale), $25 minimum, PayPal or crypto, admin-paid at first.
6. **Guest checkout**: not in the first release; it needs an email sender.
7. **Existing ranked accounts**: set `rankSince` to `updatedAt` once for the time crown.
8. **Minecraft version for the first Fabric mod build**, and the mod name shown in game ("Sakura").
9. **Staff ranks and paid perks**: staff get `member` limits unless an admin sets `planOverride`.

---

## 10. Not in this plan

- Subscriptions or weekly membership billing, renewals and failed-payment grace periods.
- Ads, download gates and ad revenue share (only the rank rows are reserved).
- Scheduled sales, discount codes and buy-link stats.
- Commissions with held payment, partner deals and seller leaderboards.
- Automated provider payouts (Stripe Connect or similar).
- Guest checkout and email receipts.
- Mod directory (HUD, reach and other client tools), Pip Client, player clips.
- Microsoft or GitHub sign-in.
- Multi-currency prices.
- Changes to the coin shop economy, daily claim or donation flow, beyond adding the new rank tiers to the ladder.

---

## 11. Risks and limits

| Risk | Effect | What the plan does |
| --- | --- | --- |
| Tax and seller rules | Paid packs cannot launch, or launch wrong | Merchant-of-record provider; legal pages first; confirm provider rules; no launch until settled |
| Chargebacks and refunds | Lost money, angry sellers | Hold before payout, ledger with negative carry, admin review, clear refund policy |
| File copying | Paid files spread | Honest copy rules, signed links, optional buyer mark later; no false DRM promise |
| Cross-database money state | Rank or entitlement written twice or lost | Idempotent webhooks, conditional order status updates, signed grants re-check access, no distributed transactions |
| Large uploads | Disk, memory and database cost at 600 MB | Pre-multer check, GridFS streaming, measure storage before raising the top limit, daily allowance stays 10 packs / 1 GB |
| CSRF and rate limit traps | API clients blocked, or API bypasses site protection | Mount `/api/v1` and the webhook before the CSRF router; own per-key limits; tests |
| Paid file leaks | Free paid files through an old route | One access check; tests on every download path and legacy JSON route |
| Minecraft version churn | Mod breaks every game update | One version first, small mod, shared plain Java core, version feed |
| Token or key theft | Someone downloads with a stolen token | Hash at rest, revocable lists, last seen, scoped mod tokens, short-lived download grants |
| Perks promised too early | Trust loss | Ship limits only when the feature behind them exists; the limits table and shop copy ship together |
