![alt text](https://github.com/vHyp3r/sakura.xyz/blob/main/public/images/Group%201.png?raw=true)

A Minecraft Bedrock texture pack gallery website inspired by [texturepack.be](https://texturepack.be/).

## Current project update

The current release focuses on the working Bedrock pack gallery rather than an unfinished Java-to-Bedrock porter. The shipped flows are:

- Browse all packs, popular packs, or a random pack
- Search pack names, descriptions, categories, resolutions, uploaders, and tags
- Upload a `.mcpack` file with optional thumbnail and metadata
- Open pack details and download the original file
- Register, sign in, and manage an account profile
- Review MongoDB data through the authenticated admin dashboard

The Java-to-Bedrock converter is a planned feature, not part of the current release. It is not presented as a working feature in the homepage UI. The Discord bot runs as a separate process with `npm run bot`.

## Features

- Browse and search texture packs
- View recently uploaded packs
- Discover popular packs by category
- Upload your own texture packs (.mcpack files)
- Random pack discovery
- Responsive design for mobile and desktop
- Package download functionality

## Technology Stack

- **Backend**: Node.js with Express.js
- **Frontend**: HTML/CSS/JavaScript with EJS templating
- **File Uploads**: Multer middleware
- **Database**: MongoDB for site data and a separate MongoDB cluster for accounts
- **Styling**: Custom CSS with responsive design

## Project Structure

```
texturepack.xyz/
├── css/
│   ├── profile.css
│   └── validate.css
├── html/
│   ├── profile.html
│   └── validate.html
├── js/
│   └── profile.js
├── public/
│   ├── css/
│   │   └── style.css
│   ├── js/
│   │   └── main.js
│   ├── images/
│   │   ├── default-thumbnail.svg
│   │   └── default-avatar.svg
│   └── uploads/          (Temporary upload scratch; cleared after each save)
├── views/
│   ├── index.ejs
│   ├── upload.ejs
│   ├── upload-success.ejs
│   ├── error.ejs
│   ├── packs/
│   │   ├── index.ejs
│   │   └── detail.ejs
│   ├── search/
│   │   └── results.ejs
│   ├── discover/
│   │   └── index.ejs
│   └── partials/
│       ├── head.ejs
│       ├── nav.ejs
│       └── footer.ejs
├── routes/
│   ├── index.js
│   ├── packs.js
│   ├── upload.js
│   ├── search.js
│   ├── discover.js
│   └── random.js
├── server.js
├── package.json
└── README.md
```

## Installation

1. Clone the repository
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the server:
   ```bash
   npm start
   ```
4. Visit `http://localhost:3000` in your browser

## Development

For development with auto-restart:
```bash
npm run dev
```

## Checks and CI

The same checks run locally and in CI (`.github/workflows/ci.yml`) on every push
to `main`, every pull request and on demand:

```bash
npm ci               # install exactly what package-lock.json pins
npm test             # node --check over every server, route and service file
npm run build-css    # regenerate public/css/tailwind.css from the templates
```

`npm test` only proves the files parse; it does not boot the server or touch a
database. CI also fails when `public/css/tailwind.css` differs from a fresh
build, so run `npm run build-css` and commit the result whenever you change a
view — Tailwind only ships the utility classes it finds in the templates.

## Feature status

- [x] Basic website structure
- [x] Home page with navigation
- [x] Texture pack browsing
- [x] Individual pack detail pages
- [x] File upload functionality
- [x] Search functionality
- [x] Discover/popular packs page
- [x] Random pack redirect
- [x] MongoDB integration for packs, accounts, and the admin dashboard
- [x] User authentication/accounts
- [x] Pack rating and commenting system
- [x] Java-to-Bedrock conversion
- [x] Discord bot integration
- [x] Advanced search filters
- [x] Pagination for large result sets
- [x] Pack categorization and tagging system

## API Endpoints

Every mutating `/api` request (`POST`, `PATCH`, `DELETE`) must send the token from
`GET /api/csrf-token` back in the `X-CSRF-Token` header, using the `_csrf` cookie
that request sets. Pages load `public/js/csrf-fetch.js` to attach it automatically
for `fetch` calls. Endpoints that read or change a signed-in user's data also
require that account's session and return `401` when it is missing.

- `GET /api/csrf-token` - Issue a CSRF token
- `POST /api/account/register` - Create an account
- `POST /api/account/login` - Sign in
- `GET /api/account/me` - Read the signed-in account
- `POST /api/account/logout` - Sign out
- `GET /api/ranks/donation-info` - Read configured donation addresses
- `POST /api/ranks/donations` - Create a donation request while signed in
- `GET /api/ranks/donations/:id` - Read the signed-in user's donation status
- `POST /api/ranks/donations/webhook` - Verify a signed wallet watcher event and issue a Donator key
- `GET /api/ranks/key-status?key=...` - Check whether a rank key is available, redeemed, or invalid without consuming it
- `POST /api/ranks/purchase` - Buy VIP or MVP with coins; the key is redeemed for the buyer in the same request and the rank is applied at once
- `POST /api/ranks/redeem` - Redeem a key from a gift, giveaway, or verified donation
- `GET /api/ranks/keys` - List rank keys issued to or redeemed by the signed-in account, including redeemed status
- `GET /api/shop/catalog` - Read the built-in shop items plus the active, automatically rotated custom ones
- `POST /api/shop/purchase` - Buy a shop item with Sakura coins at the server-set price
- `GET /api/shop/purchases` - List the signed-in account's owned item and cosmetic ids
- `POST /api/shop/daily-claim` - Claim the once-per-24-hours coin reward
- `GET /api/admin/shop/items` - List custom shop items
- `POST /api/admin/ranks/giveaway-keys` - Generate unassigned rank keys for giveaways
- `POST /api/admin/shop/items` - Create a custom shop item
- `PATCH /api/admin/shop/items/:id` - Update a custom shop item
- `DELETE /api/admin/shop/items/:id` - Delete a custom shop item

### Public profiles

Every account has a read-only page at `/u/:username` showing its display name,
rank, badges, bio and the cosmetics it has equipped (avatar cosmetic, profile
background and theme). The owner sees an **Edit profile** link, plus a note when
the profile is hidden from search. `discoverable` only controls the "Find
people" listing: a shared `/u/:username` link always opens, and the settings
page says so next to the toggle and beside the public fields. The appearance
slots are stored on the account (`equippedCosmetic`,
`profileBackground`, `profileTheme`), so a purchased cosmetic follows the
account between browsers instead of living in `localStorage`. `PATCH
/api/account/profile` accepts all three slots, accepts only a cosmetic that
belongs to that slot, and requires a `userPurchases` row for it. Admin-created
items with a `cosmeticId` are equippable too: the slot is derived from the
item's `type` (avatar/cosmetic, background/cover/banner, theme/style) and the
label and colours come from the item, so a new cosmetic needs no code change.
If an item is later deleted the equipped id stops resolving, and the profile
falls back to the default look instead of failing.

### Coins and purchases

The price list lives in `src/services/shopCatalog.js` on the server, so the
browser never decides what an item costs or whether a purchase is valid. Every
account starts with 1,200 Sakura coins (`ensureBalance` writes the record on the
first balance read, which also covers accounts created before this), and the
daily button credits 400 real coins through `POST /api/shop/daily-claim` with a
24-hour cooldown instead of editing `localStorage`. A purchase writes a
`userPurchases` row and deducts the coins atomically; if the entitlement cannot
be written the coins are refunded. Cosmetics can only be equipped once that row
exists, so equipping an unbought item returns 400.

### Shop rotation

Administrators can open **Admin → Shop rotation** to create custom shop items.
Each item has a rotation period and slot count. Active items are deterministically
shuffled using the current Eastern Time period, so the same selection is shown to
everyone during that period and changes automatically at the next daily, weekly,
monthly, or seasonal boundary. Permanent items remain available. The built-in rank
items remain available alongside custom items. Buying VIP or MVP charges the
coins and marks the charge as pending in one atomic update, then issues the key,
redeems it for the buyer and applies the rank, so nobody has to paste a key after
paying. The charge comes first, so a crash can never leave a free rank, and only
one request can hold the pending marker, so a double click cannot spend twice. A
charged purchase that never applied is refunded by the next purchase attempt.
Keys still exist for gifts, admin
giveaways and verified donations, and the same purchase is refused when the
account already has that rank or a higher one. A `cosmeticId` must be unique
across items, because it decides which profile slot the item unlocks; the admin
API returns 400 when it is already taken.

- `GET /` - Home page
- `GET /packs` - List all texture packs
- `GET /packs/:id` - View specific texture pack
- `GET /packs/:id/download` - Download texture pack file
- `GET /packs/:id/thumbnail` - Stream the pack thumbnail from GridFS (redirects to the default when absent)
- `GET /upload` - Upload form
- `POST /upload` - Handle file upload
- `GET /search` - Search texture packs
- `GET /discover` - Discover popular packs
- `GET /random` - Redirect to random pack
- `GET /banner-maker` - Open the client-side banner and cape maker
- `GET /shop`, `/validate`, `/redeem`, `/donate` - Shop, pack converter, rank redemption and donation pages
- `GET /u/:username` - Read-only public creator profile (cosmetics, rank, badges)
- `GET /login`, `/profile`, `/dashboard` - Account sign in, creator profile and admin dashboard (signed-in / admin only)
- `GET /admin` - Admin panel (admin session required)

The banner maker uses the MIT-licensed 20×40 pattern masks from
[apehum/mc-banner-generator](https://github.com/apehum/mc-banner-generator).
The required license notice is included at `public/banner-patterns/LICENSE`.

### Wallet donation webhook

Configure the wallet addresses and `DONATION_WEBHOOK_SECRET` in `.env` using
the variables documented in `.env.example`. A wallet watcher must first create
a donation request through `/api/ranks/donations`, then send a signed JSON
event to `/api/ranks/donations/webhook`:

```json
{
  "id": "donation-request-id",
  "currency": "USDT",
  "destinationAddress": "configured Ethereum USDT address",
  "amountUsd": 1.25,
  "transactionId": "blockchain-transaction-id",
  "confirmations": 12
}
```

The watcher signs `${timestamp}.${JSON.stringify(body)}` with HMAC-SHA256
using `DONATION_WEBHOOK_SECRET`, then sends the hex digest in
`x-donation-signature` and the Unix timestamp in `x-donation-timestamp`.
USDT is interpreted as an Ethereum payment. The endpoint checks the configured
destination, minimum amount, confirmations, and transaction replay before
issuing a one-time Donator key.

## Account database

The account database is `accountInfo`, a separate database inside the existing MongoDB cluster. The app reuses `MONGODB_URI` and selects `accountInfo` automatically. Set `ACCOUNTINFO_DB_NAME` only if the database has a different name. Account data is stored in an `accounts` collection.

## File Uploads

Pack bodies are stored in MongoDB GridFS (the `packFiles` bucket) and streamed by
`GET /packs/:id/download`. The container disk is treated as scratch space: multer
writes a temporary file there, it is copied into GridFS, and the temp file is
removed immediately. This matters on hosts such as Render, whose filesystem is
rebuilt on every deploy. `/upload` accepts:

- One `.mcpack` pack file up to 100 MB (must contain a `manifest.json`)
- One optional thumbnail up to 2 MB, restricted to PNG, JPEG, WebP or GIF (SVG is rejected)

Uploading requires a signed-in account, and each account gets a rolling 24-hour
allowance controlled by `UPLOAD_DAILY_COUNT` (default `10` packs) and
`UPLOAD_DAILY_BYTES` (default `1073741824`, 1 GB). Requests over the limit are
rejected with a themed 403 before multer copies the file to disk, and anonymous
uploads get a themed 401. Anonymous visitors who open `/upload` are redirected
to `/login?returnTo=/upload`. Accounts listed in `ADMIN_USERNAMES` (the owners)
are exempt from the allowance on the site and in the bot.

Thumbnails are stored as image blobs in a separate `packThumbnails` GridFS bucket, and
the pack document only records the blob id. `/packs/:id/thumbnail` streams the image
with a `Cache-Control` header, so list, search and detail pages reference a URL
instead of carrying base64 data. Databases created before this change may still hold
inline thumbnails on the pack document; move them once with
`npm run migrate-thumbnails` (`-- --dry-run` first reports what would move). Until the
migration runs, the thumbnail route keeps serving those inline images. The
`POST /upload` form includes a CSRF field, and `PATCH /api/packs/:id` verifies that
the requester owns the pack before accepting an upload.

### Moderation

Uploads are created with `status: 'pending'`, so they appear in the home page,
library, search and discover feeds only after an admin approves them. A pending or
rejected pack's detail page, thumbnail and download return 404 to everyone except its
uploader and signed-in admins, which keeps a shared link from exposing unreviewed
content. Admins work the queue at `/dashboard/moderation`, which lists pending
uploads with a preview and Approve/Reject buttons; the buttons post to
`/dashboard/moderation/:id/approve|reject` behind the admin session and CSRF token.
Packs created before moderation existed have no `status` field and are treated as
approved, so enabling the queue does not empty the existing library. When a pack
came from a Discord upload, approving or rejecting it sends the uploader a Discord
direct message with the result and the pack link. A failed message does not block
the review.

### Discord bot and account linking

Run the bot with `npm run bot`. It uses `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`
and, when set, `DISCORD_GUILD_ID` for instant command updates in one guild.
Commands are `/upload`, `/account`, `/packs`, `/search`, `/random`, `/pack`,
`/top`, `/stats`, `/mypacks`, `/library`, `/favorite`, `/rate`, `/coins`,
`/daily`, `/importchannel` (owner only) and `/help`.

Uploads from Discord belong to a Sakura account instead of a separate Discord
identity. Sign in on the site, open the **Discord accounts** card on `/profile`
and link a Discord account. Linking uses Discord OAuth2 with the `identify`
scope. Set `DISCORD_CLIENT_SECRET` in the environment and add
`${PUBLIC_BASE_URL}/auth/discord/callback` (or the exact value of the optional
`DISCORD_REDIRECT_URI`) under **OAuth2 → Redirects** in the Discord Developer
Portal. If the secret is missing, the profile card says linking is not set up.

### Import a Discord channel (owner)

An owner (a linked account whose username is in `ADMIN_USERNAMES`) can run
`/importchannel channel:<#channel> [count:10] [publish:false]` in the server.
The bot reads the channel history and creates one pack for each `.mcpack`
attachment, owned by the linked Sakura account. A post with several `.mcpack`
files makes one pack per file. Forwarded posts work too: the bot reads the
files and text from the forwarded message. The pack name comes from the first
line of the message text, or from the file name when the post has no text
(`mink_by_Upwqrd_.mcpack` becomes `mink by Upwqrd`). The first image attachment
in the same post (PNG, JPEG, WebP or GIF, up to 2 MB) becomes the thumbnail for
the packs in that post; other posts get the default thumbnail. Imported packs
do not use the upload allowance. With `publish:true` they are approved at once;
otherwise they wait in the moderation queue. A pack records the Discord message
id and attachment id, so the same file is never imported twice: run the command
again to import the next older batch. Discord only sends the text and
attachments of other people's messages when **Message Content Intent** is on
under your app's **Bot** page in the Discord Developer Portal. Without it, the
command replies with that hint.

### Uploads from Discord

The bot checks the link on `/upload`. An unlinked Discord user gets the
`/auth/discord` link and no pack is stored. A linked user uploads as the linked
Sakura account: the pack carries that account's `uploaderId` and username, uses
the same 24-hour upload allowance as the site, and starts as `pending` in the
moderation queue. `/account` shows which Sakura account a Discord user uploads
to. One Discord account can link to only one Sakura account, enforced by a
unique index. One Sakura account can link up to 10 Discord accounts, and their
owner can see and unlink each of them from `/profile`.

For a free always-on bot, the site and bot run in the same Render web service.
`render.yaml` starts `node server.js`, which also starts the bot when
`DISCORD_TOKEN` and `DISCORD_CLIENT_ID` are set. Render sleeps a free web
service after 15 minutes without traffic. To keep it awake, the app sends a
request to its own public `/healthz` URL every 10 minutes when `PUBLIC_BASE_URL`
is set (the value in `render.yaml`). That request counts as inbound traffic.
The `.github/workflows/keep-awake.yml` workflow pings the same URL as a backup
wake if the service is asleep, but GitHub runs scheduled jobs late or skips
them, so it is not the main keep-awake. A free uptime monitor (for example
UptimeRobot) that pings `https://sakura-xyz.onrender.com/healthz` every 5
minutes is also a good backup. After the site is live, stop any bot process
running on this cloud server so both do not answer the same command.

`GET /healthz` returns JSON with `ok: true` and a `discord` object. The object
shows if the bot is configured (`DISCORD_TOKEN` and `DISCORD_CLIENT_ID` are set),
if the bot is connected to Discord, the bot user name, the gateway status and the
ping in milliseconds. When the bot is not connected, `lastError` shows the reason
the bot did not start, or `null` if it did not try to start. If a start fails,
the bot waits 30 seconds and tries again. A start step that runs longer than
75 seconds counts as a failed start, so a stuck request cannot keep the bot
offline without a reason in `lastError`. If command registration fails, the bot
still tries the Discord login and retries registration every 5 minutes.
`lastError` clears as soon as a start succeeds. Use it to check the hosted bot without the Render logs:

```json
{ "ok": true, "app": "sakura", "discord": { "configured": true, "connected": true, "user": "SakuraBot#0117", "wsStatus": 0, "ping": 42 } }
```

### Gallery pages

`/packs` (newest first) and `/discover` (most downloaded) show 24 packs per page with
Previous/Next navigation, so the library stays fast as it grows. The home page asks the
database for only the six cards it renders, `/random` picks a pack with a server-side
`$sample` instead of loading the collection, and search suggestions read at most 200
matching packs. The compound indexes in `models/Pack.js` (`status + createdAt`,
`status + downloads`, `status + reviewedAt`, `uploaderId + createdAt`) back those
queries; MongoDB builds them when the app connects.

### Link previews

Pack pages carry Open Graph and Twitter card metadata (title, description, canonical
URL and an absolute `og:image`), so a pack link shared in Discord or Slack renders a
card instead of a bare URL. The image comes from `/packs/:id/thumbnail`; packs without
a stored thumbnail use the branded `public/images/social-default.jpg`. Set
`PUBLIC_BASE_URL` to the public origin (for example `https://sakura-xyz.onrender.com`)
so those absolute URLs never depend on the request's `Host` header.

## Sakura.hook client

`sakura-hook/` holds the desktop client: a single `.jar` built with JDK 17 and no
other dependency. It reads the public catalog with `GET /api/packs`, downloads a
pack and writes it to the folder the game reads, for Java Edition (`.zip`) or
Bedrock on Windows (`.mcpack`). `sakura-hook/README.md` lists the targets, the
plugin hook and the limits. The client is a pack manager: it does not touch a
running game, has no injection, and has no console proxy.

## iOS app

`ios/` holds a small native WebKit shell that opens the mobile gallery on iPhone
and iPad. It targets iOS 9 and later. It does not use Capacitor (Capacitor 9
needs iOS 16), so the shell uses `WKWebView` directly and guards the APIs that
are newer than iOS 9 (SF Symbols, safe-area guides, `FileManager.temporaryDirectory`,
and the scene delegate on iOS 13+).
`.github/workflows/ios.yml` builds an ad-hoc signed `Sakura.ipa` on a macOS runner;
install it with TrollStore or AppSync Unified. The app adds a native message handler
(`ios/App/App/SakuraPackShare.swift`, name `sakuraImport`): a download in the app
saves the file, then gives it to Minecraft. On a TrollStore install the IPA carries
`ios/App/App/App.entitlements` (no filesystem sandbox), so
`ios/App/App/SakuraMinecraftImport.swift` unpacks the `.mcpack` straight into
Minecraft's `games/com.mojang/resource_packs` or `behavior_packs` folder. If the app
cannot reach that folder, it opens the iOS share sheet as before, where Minecraft
imports the pack. In both paths the pack only lands in the game; turn it on in
Settings, then Global Resources.
`public/js/native-pack.js` makes the handoff and does nothing in a browser. The app
marks each page with `window.sakuraApp`; when the handler is absent in the app, the
page says so under the download button.

## License

This project is licensed under the ISC License.

## Acknowledgments

- Inspired by [texturepack.be](https://texturepack.be/)
- Built with Node.js and Express.js
- Credits to Apehum for the original banner resources
- Credits to PacksMC for webpage inspiration!

## Goals

Create a discord bot to handle in-server requests.
Add support members to help with support tickets and requests
Revamp the old rating system to be up to date
Continue working on fixing errors ie: "Dashboard"
Create a texture porter
