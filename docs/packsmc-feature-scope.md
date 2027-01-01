# PacksMC feature scope for Sakura

Reference: [packsmc.com](https://packsmc.com). Checked on 21 December 2026.

This page lists every PacksMC feature I could find. For each one it says:

- **Have**: Sakura already has it.
- **Partial**: Sakura has part of it.
- **Missing**: Sakura does not have it.
- **Match**: how close the feature is. *Same* = same job, same form. *Similar* = same job, other form. *None* = no match.

Rank ideas use the ranks Sakura already has: **Donator, VIP, VIP+, MVP, MVP+, Gold, Gold+**.
A rank idea is a suggestion only. The current shop sets its own prices.

---

## 1. Short summary

- Sakura matches PacksMC on the core: browse, search, pack pages, upload, accounts, ratings, comments, favorites, collections, 3D preview, 3D compare, converter and pack check.
- Sakura has some things PacksMC does not: 3D preview with real textures, 3D compare with a split slider, Studio tools (collections, alerts, request board, bundle download, cover studio), a coin shop, rank keys and crypto donations.
- PacksMC is far ahead on money and scale: paid packs, Packs+ membership, commissions, payouts, ads, referrals, challenges, a public API, a Fabric mod, auto screenshots and auto builds for many versions, and 15 browser tools.
- PacksMC also has a full content side: skins, capes, clips, articles, help center, communities, leaderboards and six languages.

---

## 2. Library, search and discovery

| # | PacksMC feature | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 2.1 | Pack library with cards (name, author, resolution, downloads, tags) | Have | Home page, `/packs` with cards and pagination | Same | - |
| 2.2 | Full-text search | Have | `/search` over name, description, category, resolution, tags, creator | Same | - |
| 2.3 | Filter by play style (PvP, Bedwars, Skywars, UHC, Crystal, Sword, Mace, Spear, Pot, SMP, etc.) | Missing | Upload has 5 categories; no filter list | None | - |
| 2.4 | Filter by resolution (16x, 32x, 64x, 128x) | Partial | `resolution` field on packs; search by text only | Similar | - |
| 2.5 | Filter by Minecraft version (1.8 to 26.3, Bedrock) | Partial | `bedrockVersion` / `javaVersion` fields; no filter | Similar | - |
| 2.6 | Filter by category | Partial | `category` shown on pack; search by text only | Similar | - |
| 2.7 | Sort: Trending (7-day and 48-hour real views, downloads, likes, impressions), most viewed, most downloaded, most liked, newest | Partial | Newest, Top rated (3+ votes), Popular page, Downloads; no view/like sorts and no time-window trending score | Similar | - |
| 2.8 | Hub pages for each category, version, Bedrock, resolution and tag | Missing | No hub pages | None | - |
| 2.9 | Seasonal hubs (for example Christmas packs) | Missing | No seasonal hubs | None | Event later |
| 2.10 | "What YouTubers use" and YouTubers' packs | Missing | No YouTuber section | None | - |
| 2.11 | Packs by client (Lunar, Badlion, Feather, etc.) | Missing | No client list | None | - |
| 2.12 | Sponsored pack cards in the ranking | Missing | No sponsored slots | None | Sell slots later |
| 2.13 | Creator leaderboards (followers, downloads) and a plaque for the first to 10k followers | Missing | No public creator board | None | Event later |
| 2.14 | Trending award badge (best rank ever) | Missing | No award badge | None | Show in profile |
| 2.15 | Random pack | Have | `/random` | Same | - |
| 2.16 | Popular packs page | Have | `/discover` | Similar | - |
| 2.17 | FAQ and question blocks on library pages | Missing | No FAQ blocks | None | - |
| 2.18 | Multi-select filters, search in "General" vs PvP | Missing | Text search only | None | - |

---

## 3. Pack page

| # | PacksMC feature | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 3.1 | Screenshot gallery (several images) | Have | Studio gallery page: up to 8 pictures per pack; owner picks the main image for the pack page | Same | More images for VIP+ |
| 3.2 | Members-only vault (paid-rank weekly picks) | Missing | Members' vault page planned under `/texture-packs`; vault access is a VIP+ perk for now, VIP later | Same base | VIP+: vault access |
| 3.3 | Pack textures next to vanilla before download | Partial | 3D preview page with real textures and sample textures; not side by side on the pack page | Similar | - |
| 3.4 | Name, description, tags, resolution, category | Have | All present | Same | - |
| 3.5 | Version list with build status (Beta, Unstable) | Partial | Bedrock version and optional Java file; no per-version builds or status flags | Similar | - |
| 3.6 | Author, credits with roles, verified mark | Partial | Author and public profile; no credits list or verified mark | Similar | - |
| 3.7 | License terms (rights, redistribution, credit required) | Missing | No license fields | None | Set on upload |
| 3.8 | Video link | Missing | No video field | None | - |
| 3.9 | Stats: downloads, views, likes | Have | Downloads, views, likes, favorites, ratings, super reactions | Same + extra | - |
| 3.10 | Comments with "Bought it" mark for buyers | Partial | Comments; no buyer mark | Similar | Needs paid packs |
| 3.11 | Free download (no account), paid packs, Packs+ only packs, download gate (5 s wait) | Partial | Free download; no paid packs, no members-only, no gate | Similar base | Gate-free for VIP+ |
| 3.12 | Version picker and download any version | Partial | Bedrock `.mcpack`; Java `.zip` if the owner added it | Similar | All versions for MVP+ |
| 3.13 | Pack updates / changelog, notify buyers | Have (site), Partial (buyers) | Changelog posts by owner; no buyer alerts | Same | Notify followers (MVP) |
| 3.14 | Follow creator, follower count | Have | Follow button, follower count, Following feed | Same | - |
| 3.15 | Followers told when a creator publishes | Missing | No notification | None | VIP+ or MVP |
| 3.16 | Report an issue (broken texture, wrong version, stolen work, broken file) | Have | Report form with those categories; owner and moderators can resolve | Same | - |
| 3.17 | "This is my pack" claim and takedown | Missing | No claim flow; reports go to moderators | None | Core for trust |
| 3.18 | Add to favorites and collections | Have | Favorites, collections, add to bundle | Same + extra | - |
| 3.19 | 1-5 rating with voter age weight | Have (only Sakura) | Weighted ratings, top rated list | Extra | - |

---

## 4. Downloads, versions and converter

| # | PacksMC feature | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 4.1 | Any Java version 1.8 to 26.3, or Bedrock `.mcpack` | Partial | Bedrock `.mcpack`; optional Java `.zip`; separate converter | Similar | - |
| 4.2 | Convert on download when a build is missing | Missing | Download returns the stored file | None | Core build |
| 4.3 | Auto build for every version at upload | Missing | One Bedrock file plus optional Java file | None | Packs+ style limit |
| 4.4 | Converter tool (Java ↔ Bedrock, target versions) | Have | `/validate` + `/api/convert`; 100 MB; 10 per 15 min | Similar | Bigger file for VIP |
| 4.5 | Converter endpoint in a public API | Missing | No public API | None | MVP+ |
| 4.6 | Version hub pages ("packs for 1.8.9") | Missing | No version hubs | None | - |
| 4.7 | Multi-pack bundle download | Have (only Sakura) | Studio Download List, ZIP of up to 12 packs | Extra | More packs for VIP |
| 4.8 | Beta / Unstable flags on converted builds | Missing | No build flags | None | - |
| 4.9 | Converter progress and X-ray warning pages | Partial | Converter works; no extra landing pages | Similar | - |

---

## 5. Preview, viewer and compare

| # | PacksMC feature | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 5.1 | "Try one on" 3D viewer (skin, armour, held item, turn, angle) | Have | Studio Preview: scene, skin, armour, held item, angle, auto-rotate; URL state; drag and arrow keys | Same / Similar | - |
| 5.2 | Viewer: browse every texture in your own pack | Partial | Studio Preview lists real and sample textures and shows coverage; no local ZIP viewer | Similar | - |
| 5.3 | Compare: 5 packs, one seat, in-game shots, same spot | Partial | Compare 2-4 packs; two-sided 3D view; split reveal; picker and swap; real texture coverage; Copy link; Save PNG; angle and reveal in URL | Similar goal, other form | Compare 5 for VIP+ |
| 5.4 | Texture coverage: real vs sample | Have (only Sakura) | "x of y textures are real (z%)" on Compare; per-side texture chips | Extra | - |
| 5.5 | Hero sword / hotbar preview on cards and pack pages | Partial | Studio Preview page; cards show thumbnail only | Similar | - |

---

## 6. Upload and creator publishing

| # | PacksMC feature | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 6.1 | Free account upload | Have | `/upload` needs sign-in | Same | - |
| 6.2 | Upload Java `.zip` or Bedrock `.mcpack` | Partial | `.mcpack` only at upload; owner can add a Java `.zip` later on the pack page | Similar | Java upload at upload |
| 6.3 | Upload size: 300 MB free, 600 MB Packs+ | Partial | 100 MB max | Similar | 300 MB base; 400/500/600 MB by rank |
| 6.4 | Upload count and size allowance (Packs+ has no count limit) | Have (only Sakura) | Rolling per-account count and MB quota | Extra | Extra slots by rank |
| 6.5 | Auto in-game screenshots (1 to 5) | Missing | Thumbnail upload by creator | None | Big build (needs render server) |
| 6.6 | Auto build for every version and Bedrock | Missing | One file | None | Big build |
| 6.7 | Auto checks: file, duplicate by hash, content | Partial | `.mcpack` validation, zip bomb limits, moderation queue; no duplicate hash check | Similar | Core for trust |
| 6.8 | Review before the pack goes live | Have | `pending` → `approved` / `rejected`; moderator dashboard | Same | - |
| 6.9 | Rejection reason and re-upload | Partial | Status shown on page; no reason field or retry | Similar | - |
| 6.10 | Import from Modrinth, CurseForge or Ko-fi | Missing | No import | None | - |
| 6.11 | Page under your name; packs on your profile | Have | Public profile `/u/...` with packs | Same | - |
| 6.12 | Enrol to earn from ads and sales | Missing | No enrol or earnings | None | Later |
| 6.13 | Cloud projects (Designer: 3 free, 10 Packs+) | Missing | No Designer | None | Paid limit |
| 6.14 | Draft / publish with buyer preview limit | Missing | Uploads go to moderation; no draft stage | None | - |
| 6.15 | Make a cover picture for your pack | Have (only Sakura) | Studio Cover: upload or build a 1280×720 cover | Extra | - |
| 6.16 | Pack edit (name, description, tags, versions, file) | Have | Owner edit form on pack page | Same | - |

---

## 7. Creator tools (PacksMC lists 15 plus extras)

| # | Tool | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 7.1 | Converter: move a pack to any version or Bedrock | Have | `/validate`, `/api/convert` | Same | - |
| 7.2 | Pack Check: find and fix what breaks a pack | Have | Studio pack check on pack page and `/studio/api/packs/:id/check`; report categories | Same | - |
| 7.3 | Pack Shrinker: shrink a pack without a look change | Missing | No tool | None | - |
| 7.4 | Designer: pixel editor for packs in the browser | Missing | No tool | None | Paid projects |
| 7.5 | PvP Tweaks: low fire, small totem, small swords | Missing | No tool | None | - |
| 7.6 | Pack Mixer: combine packs and overlays | Missing | No tool | None | - |
| 7.7 | Mashup: mix parts of different packs | Missing | No tool | None | - |
| 7.8 | Recolor: recolor a pack to one colour with a before/after split | Missing | No tool | None | - |
| 7.9 | Sky Maker: turn an image into a Minecraft sky | Missing | No tool | None | - |
| 7.10 | Find a pack: drop a screenshot, find the pack in it | Missing | No tool | None | - |
| 7.11 | Viewer: browse every texture in your own pack | Partial | Studio Preview lists textures and coverage | Similar | - |
| 7.12 | Skin Editor: paint a skin on a turnable player | Missing | No skin tool | None | - |
| 7.13 | Skin generator: describe a skin in words | Missing | No tool | None | AI cost, rank only |
| 7.14 | Totem Maker: turn a skin into a totem | Missing | No tool | None | - |
| 7.15 | Avatar Maker: profile picture from a skin | Missing | Shop avatar cosmetics only | None | - |
| 7.16 | Pack Creator: presets and tick off each texture, then build | Missing | No tool | None | - |
| 7.17 | Banner and cape maker | Have (only Sakura) | `/banner-maker`: layered colours and patterns, copy command | Extra | - |
| 7.18 | Studio tools (preview, compare, collections, analytics, following, alerts, updates, reports, requests, bundle, cover) | Have (only Sakura) | 12 Studio pages under `/studio` | Extra | - |

---

## 8. Accounts, profiles and social

| # | PacksMC feature | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 8.1 | Sign in: Microsoft, Discord, GitHub | Partial | Local account (username and password) and Discord auth/link; no Microsoft or GitHub | Similar | - |
| 8.2 | Link and verify a Minecraft account | Missing | Only Discord link | None | Needed for crowns, skins, payouts |
| 8.3 | Public profile with avatar, theme, banner, follow counts, badges | Have | `/u/...`: avatar, bio, themes, backgrounds, followers, rank, badges, packs, comments | Same / Similar | - |
| 8.4 | Profile theme, name font and banner as a paid feature | Partial | Profile themes, backgrounds and avatar cosmetics from the shop; no name font, no profile banner | Similar | VIP: theme; MVP: font; MVP+: banner |
| 8.5 | Follow creators and get new-pack alerts | Partial | Follow and Following feed; no alerts | Similar | VIP+ |
| 8.6 | Notifications (new packs, updates, orders) | Missing | Saved searches page only; no notification delivery | None | VIP+ |
| 8.7 | Likes, comments, ratings | Have | Likes, 1-5 ratings, comments, super reactions | Same + extra | - |
| 8.8 | Favorites | Have | `/favorites` | Same | - |
| 8.9 | Collections, public list, view count, "most viewed" | Partial | Private or public collections by slug; no browse page, no view count | Similar | Public collections for VIP |
| 8.10 | Communities: members, join, verified mark, packs in members' game | Missing | No communities | None | Later |
| 8.11 | Users search page | Partial | Search by creator name in pack search; no user search page | Similar | - |
| 8.12 | Saved searches and alerts | Have (only Sakura) | Studio Alerts | Extra | More for VIP |
| 8.13 | Account library of saved or owned items | Have | Library, favorites, ratings, comments on profile | Similar | - |
| 8.14 | Referral link and rewards | Missing | No referrals | None | Referral rank points |
| 8.15 | Badges, rank colours, cosmetic coins | Have (only Sakura) | Ranks, badges, coins, daily claim, shop | Extra | - |

---

## 9. Money, ranks and paid features

This is the part where PacksMC is most ahead. Each item is a candidate for a Sakura rank perk.

| # | PacksMC paid feature | Status | What Sakura has now | Rank idea |
|---|---|---|---|---|
| 9.1 | Packs+ subscription (intro 2 days for £0.75, then weekly) | Missing | No subscription | Add a membership tied to ranks |
| 9.2 | Crown levels by time: Bronze (day 1), Silver (3 months), Gem (6), Emerald (12), Gold (24) | Missing | One-time ranks, no time levels | Rank + time badge on site; in-game crown needs the mod |
| 9.3 | Members-only weekly packs: 10 a week, up to 25 by level; a vault of 79 packs | Missing | No members-only packs | VIP: 5 a week; VIP+: 10; MVP: 15; MVP+: 20; Gold: 25 |
| 9.27 | Members-only vault as a VIP+ perk | Missing | Vault page planned; access is a VIP+ perk, VIP gets it later | Same | VIP+: vault access; VIP: later |
| 9.4 | No ad-network ads and no download gate (free users wait 5 s) | Missing | No ads and no gate at all | VIP+: no gate if gates are added; MVP+: no ads |
| 9.5 | Upload size 600 MB (free 300 MB) | Partial | 100 MB for all | Donator: 150 MB; VIP: 200; VIP+: 250; MVP: 300; MVP+: 400; Gold: 500; Gold+: 600 |
| 9.6 | Designer cloud projects: 10 paid, 3 free | Missing | No Designer | Same tier split later |
| 9.7 | Mod sync: unlimited paid, 10 newest free | Missing | No mod | Same tier split later |
| 9.8 | API calls: 50,000 a day paid, 1,000 free | Missing | No public API | Same tier split later |
| 9.9 | Profile theme, name font, banner | Partial | Shop themes and backgrounds | VIP: extra theme; MVP: name font; MVP+: banner; Gold+: all |
| 9.10 | Sell packs: price £2.50 to £150, guest checkout, seller keeps most | Missing | No paid packs | Gold sellers |
| 9.11 | Sale price for up to 60 days, own discount codes | Missing | No discounts | Gold / Gold+ |
| 9.12 | Buy links with per-link sales stats | Missing | No links | Gold |
| 9.13 | "Bought it" comment badge, buyers told about updates | Missing | No paid packs | With paid packs |
| 9.14 | Copy protection levels Low, Medium, High; copy marking; ban from paid packs | Missing | No DRM | With paid packs |
| 9.15 | Refunds and chargebacks take the pack back | Missing | No paid packs | With paid packs |
| 9.16 | Trusted buyers get early or cheaper access | Missing | No paid packs | With paid packs |
| 9.17 | Commissions: creators take orders from $5, tiers, held payment, revisions, reviews, tips | Missing | Request board only (wishes, votes, claims, fulfil) | MVP+: apply as creator; Gold: priority |
| 9.18 | Partner packs and partner store deal | Missing | No partner deals | Gold+ |
| 9.19 | Ad revenue share for enrolled creators | Missing | No ads | Later |
| 9.20 | Referral: 5% for a year, reward ladder (points, cape, fonts, Packs+ days, badge) | Missing | No referrals | Points, rank days, cosmetics |
| 9.21 | Weekly and 90-day leaderboard challenges with cash or Packs+ prizes | Missing | No challenges | Rank and cosmetic prizes |
| 9.22 | Payout by PayPal or crypto, from $25, 7-day hold (30 days for first sale) | Missing | No seller balance or payouts | With paid packs |
| 9.23 | Ads on free pages and download gates | Missing | No ads | Adds revenue; rank can skip |
| 9.24 | Crypto donate -> Donator key | Have (only Sakura) | `/donate`, `/redeem`, rank keys, admin approval | Extra |
| 9.25 | Coins, daily claim, shop, ranks for coins, giveaway keys | Have (only Sakura) | `/shop`, `/api/shop/*`, `/api/ranks/*`, admin | Extra |
| 9.26 | Shop discount on cosmetics | Have (only Sakura) | Cosmetics, themes, backgrounds | Extra |

---

## 10. Mod, client, mobile and clips

| # | PacksMC feature | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 10.1 | PacksMC Fabric mod: add a pack on the site, it shows in your game | Missing | No mod | None | Unlimited sync for Gold+ |
| 10.2 | Mod builds for 5 versions (1.21.10 to 26.3) | Missing | No mod | None | - |
| 10.3 | In-game crown on nametag, seen by mod users | Missing | Ranks and badges on site only | None | Site crown now; in-game later |
| 10.4 | Mod directory (8 mods: reach, HUD, hitboxes, etc.) | Missing | No mod directory | None | - |
| 10.5 | Pip Client (PvP client, "coming") | Missing | No client | None | - |
| 10.6 | Player clips page, each clip shows its pack | Missing | No clips | None | Rank upload slot |
| 10.7 | Mobile app | Have (similar) | iOS app (Capacitor), mobile UI, PWA manifest | Similar | - |
| 10.8 | "Link your game" flow | Missing | No game link | None | - |

---

## 11. API and developers

| # | PacksMC feature | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 11.1 | Public read API with keys: `/me`, pack list, pack detail, download link | Missing | Internal `/api/*` with session and CSRF only; no keys | None | Build first |
| 11.2 | API access request and approval, key list and revoke | Missing | No API keys | None | Core |
| 11.3 | Limits: 60/min per key, 120/min per IP, 1,000/day free, 50,000/day paid | Missing | General rate limits only | None | 1k free; 5k VIP; 10k VIP+; 20k MVP; 30k MVP+; 50k Gold+ |
| 11.4 | Convert endpoint (POST `/convert`), paid only | Missing | Converter is a web form, not a keyed API | None | MVP+ |
| 11.5 | Download link always points back to the site; repost rules | Missing | No API | None | Core |
| 11.6 | API docs page | Missing | No docs page | None | Core |

---

## 12. Content, help, trust and legal

| # | PacksMC feature | Status | What Sakura has | Match | Rank idea |
|---|---|---|---|---|---|
| 12.1 | Articles and guides (SEO and news) | Missing | No articles | None | - |
| 12.2 | Help center | Missing | No help pages | None | - |
| 12.3 | Support tickets | Missing | Pack issue reports only | None | - |
| 12.4 | Report a pack issue / bug report form | Have | Report form on pack pages | Similar | - |
| 12.5 | Contact and DMCA pages | Missing | Privacy link and report form | None | Core legal |
| 12.6 | Protection program: DMCA agent, monitoring, takedown filing | Missing | No protection program | None | Core trust |
| 12.7 | Terms, purchases and refunds, creators and partners terms, cookies | Partial | Only a privacy policy page | Similar | Add before selling |
| 12.8 | About page | Missing | No about page | None | - |
| 12.9 | Site changelog | Partial | Pack changelog only; no site changelog | Similar | - |
| 12.10 | Brand assets page | Missing | No brand page | None | - |
| 12.11 | Cookie consent banner with reject/accept | Missing | No cookie banner | None | Legal |
| 12.12 | Six languages (EN, DE, RU, ES, VI, TR) | Missing | English only | None | Later |
| 12.13 | Snow toggle and seasonal effects | Missing | No toggle | None | Event |
| 12.14 | Public Discord invite | Partial | Discord login and bot; no invite shown | Similar | - |
| 12.15 | Share cards for pack links (Open Graph, Twitter, canonical) | Have | Pack share meta tags | Same | - |
| 12.16 | Conversion status page for API jobs | Missing | No API jobs | None | With API |

---

## 13. What we have

Core site and library:

1. Home page with search, popular tags, recent packs.
2. Browse all packs, newest and top rated, with pages.
3. Full-text search over name, description, category, resolution, tags and creator.
4. Popular page, random pack, favorites, pagination and share cards.
5. Pack page with stats, weighted 1-5 ratings, comments, likes, super reactions, favorites, tags, description and reports.
6. Pack page tools: 3D preview, compare, add to bundle, add to collection, follow creator, owner edit, changelog, pack check, report issue.
7. Bedrock `.mcpack` download and optional Java `.zip` download.

Accounts and growth:

8. Local accounts, Discord sign-in and link, profile settings and public profiles.
9. Profile themes, backgrounds, avatar cosmetics, ranks and badges.
10. Follow creators and a Following feed.
11. Collections (private or public by link) and favorites.
12. Studio: Preview, Check, Collections, Compare, Analytics, Following, Alerts, Updates, Reports, Request board, Download List, Cover.
13. Bundle download of up to 12 packs in one ZIP.
14. Saved searches page and request board with votes, claims and fulfil.
15. Creator analytics for the last 7 days.

Money and operations:

16. Upload with moderation queue, rolling upload quota, `.mcpack` check and thumbnail.
17. Converter (Java ↔ Bedrock, target versions) at `/validate` and `/api/convert`.
18. Coin shop, daily claim, cosmetics, ranks for coins, rank keys.
19. Redeem page, key status check, crypto donate flow, admin approval.
20. Admin panel: moderation, balances, ranks, shop items, accounts, activity.
21. iOS app and mobile UI shell, PWA manifest, Discord bot files.

Extras that PacksMC does not show:

22. 3D Compare with real texture coverage, split reveal, pair picker, Copy link, Save PNG, angle and reveal in URL.
23. 3D Preview with skin, armour, held item, angle, auto-rotate and URL state.
24. Cover Studio, Banner and Cape Maker, weighted ratings, super reactions.

---

## 14. What we do not have

High-impact library gaps:

1. Filters and sorts by play style, resolution, version and category.
2. Hub pages for category, version, resolution, tags and Bedrock.
3. Trending score with time windows; sorts for views and likes.
4. Multiple screenshots per pack; license, credits and video fields.
5. FAQ blocks, articles, help center, support tickets and legal pages.

Creator gaps:

6. Java `.zip` upload at upload time; 300 to 600 MB size by plan.
7. Auto in-game screenshots and auto build for all Java versions plus Bedrock.
8. Duplicate hash check, rejection reasons, import from other sites.
9. Notifications for followers and pack updates.
10. Public collection browse with view counts; communities.
11. Creator leaderboards, referral program, challenges.

Tool gaps:

12. Pack Shrinker, Designer, PvP Tweaks, Pack Mixer, Mashup, Recolor, Sky Maker, Find a pack, Pack Creator.
13. Skin Editor, Skin generator, Totem Maker, Avatar Maker, skin library, cape library and cape shop.
14. Local pack Viewer for your own ZIP file.

Money gaps:

15. Paid packs, checkout, guest buying, sales, discount codes, buy links, buyer badges.
16. Copy protection, refunds, payouts, trusted buyers, seller balances.
17. Commissions with held payment, tiers, revisions and reviews.
18. Partner deals, ad revenue share, ads, download gates.
19. Membership: members-only gallery, level crown, no-ad and no-gate perks, higher limits by level.

Platform gaps:

20. Public API with keys, quotas, catalog, download link and convert endpoint.
21. Fabric mod, in-game pack sync, in-game crown, mod directory.
22. Pip Client, player clips, "link your game".
23. Multi-language UI, cookie banner, snow and seasonal effects, public Discord invite.
24. Microsoft and GitHub sign-in, Minecraft account link and verify.

---

## 15. Similarities shown

| Area | PacksMC | Sakura | How close |
|---|---|---|---|
| Library | Cards, search, downloads, likes, views, collections | Cards, search, downloads, likes, views, favorites, collections | Same core |
| Pack page | Shots, textures, stats, comments, updates, follow, report | Thumb, 3D preview, stats, ratings, comments, updates, follow, report | Same core; Sakura adds ratings and reactions |
| Download | Any version, Bedrock and Java | Bedrock, optional Java, separate converter | Similar; PacksMC is automatic |
| Preview | 3D try-on and 3D viewer | 3D Preview with skin, armour, held item and angle | Same idea; Sakura is deeper |
| Compare | 5 packs, same seat, in-game shots | 2-4 packs, split 3D view, real coverage | Similar goal; other form |
| Converter | One tool, Java ↔ Bedrock and versions | `/validate` and `/api/convert` | Same |
| Pack check | One tool, find what breaks | Studio check and pack page check card | Same |
| Upload | ZIP or mcpack, checks, review, builds | mcpack, checks, moderation, owner edit | Similar; PacksMC automates more |
| Creator page | Profile, followers, packs, themes | Profile, followers, packs, themes, backgrounds, badges, ranks | Same idea |
| Collections | Public collections, most viewed | Private or public by link, no browse | Partial match |
| Upload tools | Studio with earnings and limits | Studio with 12 tools | Same name, different purpose |
| Mod / app | Fabric mod, mobile app | iOS app, mobile UI, no mod | Partial match |
| Money | Packs+ membership, paid packs, commissions, ads, referrals | Shop with coins, ranks, rank keys, donate | Both have paid perks; different model |
| Social | Likes, comments, follows, communities, leaderboards | Likes, ratings, comments, follows, super reactions | Similar but no communities or boards |

---

## 16. Suggested rank model

These ideas copy the PacksMC paid limits into Sakura ranks. Keep every free feature free. Add limits as packs grow.

| Rank | Idea |
|---|---|
| Member (free) | Current features. 100 MB upload. 3 saved searches. 10 newest packs in mod sync (later). 1,000 API calls a day (later). |
| Donator | Entry tier from crypto donation. No download gate (if gates are added). 150 MB upload. 1 extra bundle slot. Donator badge (already exists). |
| VIP | 200 MB upload. 5 saved searches. Profile theme from shop pool. 5 members-only pack picks a week. 5,000 API calls a day. |
| VIP+ | 250 MB upload. No ads (if ads are added). 10 members-only picks a week. Name font on profile. Follower new-pack alerts. 10,000 API calls. |
| MVP | 300 MB upload. Profile banner. 15 members-only picks a week. 20,000 API calls. Apply for commissions. |
| MVP+ | 400 MB upload. 20,000 API calls a day. 20 members-only picks a week. Unlimited bundle packs. Creator tool beta access. |
| Gold | Seller tier: paid packs, scheduled sales, discount codes, buy-link stats, lower fee. 500 MB upload. Larger vault share. |
| Gold+ | Top tier: partner deals, highest limits (600 MB, 50,000 API calls a day, unlimited mod sync later), all profile themes, fonts and banners, priority commission listing. |

Notes:

- PacksMC gives its crown level by time (1, 3, 6, 12, 24 months). Sakura can do the same with a time badge next to the rank.
- The in-game crown needs the Fabric mod. On the site, show a crown badge now.
- Do not sell limits before the free site is strong. Start with profile cosmetics and upload size.

---

## 17. Suggested order of work

### Phase 1 - Make discovery match PacksMC

1. Filters and sorts on `/packs`: play style, category, resolution, version, downloads, views, likes, newest.
2. Trending score: last 7 days and 48 hours of real views, downloads, likes and impressions.
3. Hub pages: `/texture-packs/:category`, `/texture-packs/:version`, `/texture-packs/:resolution`, `/texture-packs/bedrock`, `/texture-packs/:tag`.
4. Pack page: several screenshots, license, credits, video link.
5. FAQ blocks, about page, terms, cookie banner, help pages.

### Phase 2 - Close the creator gap

6. Java `.zip` at upload; bigger upload by rank.
7. Duplicate hash check, rejection reason, re-upload.
8. Auto build for Java versions at upload or on download; reuse the converter.
9. Followers and buyer notifications; public collections browse with views.
10. Creator leaderboards, referral program, challenges.

### Phase 3 - Build the membership and rank perks

11. Packs+ style membership tied to VIP, VIP+, MVP, MVP+.
12. Members-only pack list (creator opts in), then the Members' vault page. Open the vault to VIP+ first, then VIP. See 4.6b of the paid-ranks plan.
13. Rank limits: upload size, API quota later, saved searches, bundle size, profile theme, name font, banner.
14. Optional ads or download gate with a "no gate" rank perk.

### Phase 4 - Add creator tools

15. Pack Shrinker, Recolor, Sky Maker, PvP Tweaks, Mashup, Pack Mixer.
16. Designer pixel editor with cloud projects; Pack Creator presets.
17. Find a pack by screenshot.
18. Skins and capes: library, Skin Editor, Skin generator, Totem Maker, Avatar Maker, cape shop.

### Phase 5 - Add money for creators

19. Paid packs: price, guest checkout, hold, refunds.
20. Seller Studio: balance, sales, payout method, tax details.
21. Discounts, sale timers, buy links, buyer badges, update alerts.
22. Copy protection levels, "This is my pack" claim and takedown.
23. Commissions with tiers, held payment, revisions, reviews and tips.
24. Partner packs and private deals.

This phase needs a payment provider, tax and legal pages, and refund rules. Plan it before building.

### Phase 6 - Platform

25. Public API: keys, approval, catalog, pack detail, download link, convert endpoint, docs.
26. Fabric mod, package sync, in-game crown, "link your game".
27. Mobile parity, player clips, Pip Client (only if wanted).
28. Multi-language, seasonal hubs, snow toggle, public Discord invite.

---

## 18. Sources checked

- Public site pages: `/`, `/explore`, `/tools`, `/packs-plus`, `/mods`, `/communities`, `/custom-packs`, `/sell`, `/upload`, `/collections`, `/skins`, `/clips`, `/challenges`, `/create`, `/protection`, `/docs`, `/terms/creators`, `/referrals`, `/texture-packs/1-8-9`, `/api-access`, and the footer link list.
- Sakura code: `routes/*.js`, `models/*.js`, `views/**/*.ejs`, `public/js/*.js`, `src/services/*.js`, `src/config/limits.js`, `README.md`.

Limits of this scope:

- PacksMC pages behind sign-in were not opened: seller earnings, Studio dashboard, API access page, admin and checkout pages.
- Prices and plan names for Sakura ranks come from the current shop code, not from this document.
- The counts of PacksMC packs, tools and users change often. Treat them as examples, not fixed numbers.
