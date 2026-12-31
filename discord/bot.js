require('dotenv').config();

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  Client,
  GatewayIntentBits,
  MessageFlags,
  REST,
  Routes,
  SlashCommandBuilder,
  ChannelType,
} = require('discord.js');

const mongoose = require('mongoose');

const { connectMongo } = require('../src/services/dataStore');
const {
  createPack,
  storePackFile,
  storeThumbnailBuffer,
  deletePackFile,
  deleteThumbnail,
  getUploadUsage,
  getImportedDiscordAttachments,
  getPacks,
  getPackById,
  getPacksByIds,
  getPacksByUploader,
  searchPacks,
  getRandomPack,
  getTopRatedPacks,
  getPackStatusCounts,
  countPacks,
  isPackApproved,
  setPackRating,
} = require('../src/services/packService');
const { validateMcpack } = require('../src/services/mcpackValidator');
const { findAccountByDiscordId } = require('../src/services/discordLink');
const { countPackFavorites, getAccountById, toggleAccountPack } = require('../src/services/accountService');
const { claimDailyCoins, getBalance } = require('../src/services/coinService');
const { isAdminUsername } = require('../src/services/adminAuth');
const { UPLOAD } = require('../src/config/limits');

const MAX_FILE_SIZE = 100 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

// Use the public site URL for links in Discord. A localhost link is not useful
// to a Discord user, so the live site is the fallback when PUBLIC_BASE_URL is
// not set. Set PUBLIC_BASE_URL to override it on another host.
const DEFAULT_SITE_BASE = 'https://sakura-xyz.onrender.com';

function siteBase() {
  const configured = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  return configured || DEFAULT_SITE_BASE;
}

async function downloadAttachment(url, dest) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download attachment (${response.status}).`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(dest, buffer);
  return buffer.length;
}

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (_) {
    // Ignore cleanup errors.
  }
}

const commands = [
  new SlashCommandBuilder()
    .setName('upload')
    .setDescription('Upload a .mcpack texture pack to the gallery')
    .addStringOption((option) =>
      option.setName('name').setDescription('Pack name').setRequired(true)
    )
    .addAttachmentOption((option) =>
      option.setName('pack').setDescription('.mcpack file').setRequired(true)
    )
    .addStringOption((option) =>
      option.setName('description').setDescription('Pack description')
    )
    .addStringOption((option) => option.setName('category').setDescription('Category'))
    .addStringOption((option) =>
      option.setName('tags').setDescription('Comma-separated tags')
    )
    .addStringOption((option) =>
      option.setName('resolution').setDescription('Resolution, e.g. 16x')
    )
    .addAttachmentOption((option) =>
      option.setName('thumbnail').setDescription('Optional thumbnail image')
    ),
  new SlashCommandBuilder().setName('packs').setDescription('List recent texture packs'),
  new SlashCommandBuilder()
    .setName('search')
    .setDescription('Search texture packs')
    .addStringOption((option) =>
      option.setName('query').setDescription('Search text').setRequired(true)
    ),
  new SlashCommandBuilder().setName('random').setDescription('Get a random texture pack'),
  new SlashCommandBuilder()
    .setName('pack')
    .setDescription('Show a texture pack by id')
    .addStringOption((option) => option.setName('id').setDescription('Pack id').setRequired(true)),
  new SlashCommandBuilder().setName('top').setDescription('Top rated texture packs'),
  new SlashCommandBuilder().setName('stats').setDescription('Gallery stats'),
  new SlashCommandBuilder()
    .setName('account')
    .setDescription('Show the Sakura account linked to this Discord account'),
  new SlashCommandBuilder()
    .setName('mypacks')
    .setDescription('List the packs on your linked Sakura account'),
  new SlashCommandBuilder()
    .setName('library')
    .setDescription('List the packs you saved to your library'),
  new SlashCommandBuilder()
    .setName('favorite')
    .setDescription('Add a pack to your library, or remove it')
    .addStringOption((option) => option.setName('id').setDescription('Pack id').setRequired(true)),
  new SlashCommandBuilder()
    .setName('rate')
    .setDescription('Rate a pack from 1 to 5 stars')
    .addStringOption((option) => option.setName('id').setDescription('Pack id').setRequired(true))
    .addIntegerOption((option) =>
      option
        .setName('value')
        .setDescription('Stars, 1 to 5')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(5)
    ),
  new SlashCommandBuilder().setName('coins').setDescription('Show your Sakura coin balance'),
  new SlashCommandBuilder().setName('daily').setDescription('Claim your daily Sakura coins'),
  new SlashCommandBuilder()
    .setName('importchannel')
    .setDescription('Owner: import .mcpack posts from a Discord channel')
    .addChannelOption((option) =>
      option
        .setName('channel')
        .setDescription('Text channel with .mcpack posts')
        .setRequired(true)
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    )
    .addIntegerOption((option) =>
      option
        .setName('count')
        .setDescription('How many packs to import in this run (1-50, default 10)')
        .setMinValue(1)
        .setMaxValue(50)
    )
    .addBooleanOption((option) =>
      option.setName('publish').setDescription('Publish right away without review')
    ),
  new SlashCommandBuilder().setName('help').setDescription('Show bot help'),
];

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.on('error', (error) => console.error('Discord client error:', error));
client.on('warn', (message) => console.warn('Discord client warning:', message));
client.on('shardError', (error, shardId) => console.error(`Shard ${shardId} error:`, error));
client.on('shardDisconnect', (event, shardId) => {
  console.warn(`Shard ${shardId} disconnected: ${event.code} ${event.reason || ''}`);
});
client.on('shardReconnecting', (shardId) => console.warn(`Shard ${shardId} reconnecting.`));
client.on('shardResume', (shardId, replayed) => {
  console.log(`Shard ${shardId} resumed (${replayed} events replayed).`);
});
client.on('clientReady', () => {
  console.log(`Discord bot ready as ${client.user.tag}`);
});
setInterval(() => {
  console.log(
    `Bot status ${new Date().toISOString()} ws=${client.ws.status} ping=${client.ws.ping}ms`
  );
}, 60_000);

async function handleUpload(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const name = String(interaction.options.getString('name') || '').trim();
  if (!name) throw new Error('Choose a name for your pack.');
  if (name.length > 80) throw new Error('Pack names must be 80 characters or fewer.');

  const packAttachment = interaction.options.getAttachment('pack');
  if (!packAttachment) throw new Error('Attach a .mcpack file to the pack option.');
  console.log(
    `Upload attempt from Discord user ${interaction.user.id}: ${packAttachment.name || 'unnamed'} ` +
    `(${packAttachment.size} bytes, ${packAttachment.contentType || 'unknown type'})`
  );
  if (packAttachment.size > MAX_FILE_SIZE) {
    throw new Error('That file is too large. The maximum size is 100 MB.');
  }

  // The upload belongs to the Sakura account linked to this Discord user, so
  // the bot and the site share one allowance and one owner.
  const linkedAccount = await findAccountByDiscordId(interaction.user.id);
  if (!linkedAccount) {
    const base = siteBase();
    await interaction.editReply(
      `This Discord account is not linked to a Sakura account yet.\n` +
      `Open ${base}/auth/discord, sign in, and link Discord. Then run /upload again.`
    );
    return;
  }

  const thumbnailAttachment = interaction.options.getAttachment('thumbnail');

  const accountId = String(linkedAccount.accountId);
  // Site owners (ADMIN_USERNAMES) upload without the 24-hour allowance.
  if (!isAdminUsername(linkedAccount.username)) {
    const usage = await getUploadUsage(accountId, new Date(Date.now() - UPLOAD.WINDOW_MS));
    if (usage.count >= UPLOAD.DAILY_COUNT) {
      throw new Error(`The Sakura account @${linkedAccount.username} has used all ${UPLOAD.DAILY_COUNT} uploads in its 24-hour allowance.`);
    }
    const remainingBytes = Math.max(0, UPLOAD.DAILY_BYTES - usage.bytes);
    if (packAttachment.size > remainingBytes + 64 * 1024) {
      throw new Error(`That file is larger than the upload allowance left for @${linkedAccount.username} today.`);
    }
  }

  if (thumbnailAttachment) {
    if (thumbnailAttachment.size > MAX_THUMBNAIL_BYTES) {
      throw new Error('That thumbnail is too large. The maximum size is 2 MB.');
    }
    const type = String(thumbnailAttachment.contentType || '').toLowerCase();
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(type)) {
      throw new Error('Thumbnails must be a PNG, JPEG, WebP or GIF image.');
    }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sakura-discord-'));
  const packPath = path.join(tmpDir, 'pack.mcpack');

  try {
    await downloadAttachment(packAttachment.url, packPath);

    const validation = validateMcpack(packPath);
    if (!validation.valid) {
      throw new Error(`Invalid pack file: ${validation.error}`);
    }

    let thumbnailBuffer = null;
    let thumbnailName = null;
    let thumbnailType = null;
    if (thumbnailAttachment) {
      const response = await fetch(thumbnailAttachment.url);
      if (!response.ok) throw new Error('Could not download the thumbnail.');
      thumbnailBuffer = Buffer.from(await response.arrayBuffer());
      thumbnailName = thumbnailAttachment.name;
      thumbnailType = thumbnailAttachment.contentType;
    }

    const fileStorageId = await storePackFile(
      packPath,
      packAttachment.name,
      packAttachment.contentType || 'application/octet-stream'
    );

    let thumbnailStorageId = null;
    try {
      if (thumbnailBuffer && thumbnailBuffer.length) {
        thumbnailStorageId = await storeThumbnailBuffer(
          thumbnailBuffer,
          thumbnailName,
          thumbnailType || 'image/png'
        );
      }

      const pack = await createPack({
        name,
        description: interaction.options.getString('description') || '',
        category: interaction.options.getString('category') || '',
        tags: interaction.options.getString('tags') || '',
        resolution: interaction.options.getString('resolution') || '',
        uploader: linkedAccount.username,
        uploaderId: accountId,
        source: 'discord',
        discordUserId: interaction.user.id,
        status: 'pending',
        file: `gridfs:${fileStorageId}`,
        fileStorageId,
        fileSize: packAttachment.size,
        originalFileName: packAttachment.name,
        thumbnail: thumbnailAttachment ? thumbnailAttachment.name : '/images/default-thumbnail.svg',
        thumbnailStorageId,
      });

      const base = siteBase();
      await interaction.editReply(
        `Uploaded **${pack.name}** as @${linkedAccount.username} (id: \`${pack._id}\`). It will appear after review.\n${base}/packs/${pack._id}`
      );
    } catch (error) {
      await deletePackFile(fileStorageId).catch(() => {});
      if (thumbnailStorageId) await deleteThumbnail(thumbnailStorageId).catch(() => {});
      throw error;
    }
  } finally {
    cleanupDir(tmpDir);
  }
}

function formatPackLine(pack) {
  return `• **${pack.name}** — ${siteBase()}/packs/${pack._id}`;
}

async function handlePacks(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const packs = await getPacks({ limit: 10 });
  if (!packs.length) {
    await interaction.editReply('No packs yet.');
    return;
  }
  await interaction.editReply(`Recent packs:\n${packs.map(formatPackLine).join('\n')}`);
}

async function handleSearch(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const query = String(interaction.options.getString('query') || '').trim();
  if (!query) throw new Error('Enter search text.');
  const packs = await searchPacks(query, { limit: 10 });
  if (!packs.length) {
    await interaction.editReply(`No packs found for "${query}".`);
    return;
  }
  await interaction.editReply(`Results for "${query}":\n${packs.map(formatPackLine).join('\n')}`);
}

async function handleRandom(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const pick = await getRandomPack();
  // getRandomPack returns only the id, so load the fields the reply needs.
  const pack = pick ? await getPackById(pick._id) : null;
  if (!pack) {
    await interaction.editReply('No packs yet.');
    return;
  }
  await interaction.editReply(
    `**${pack.name}** by ${pack.uploader}\n${siteBase()}/packs/${pack._id}`
  );
}

async function handlePack(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const id = String(interaction.options.getString('id') || '').trim();
  const pack = await getPackById(id);
  const linkedAccount = await findAccountByDiscordId(interaction.user.id);
  const isOwner = Boolean(pack && (
    (linkedAccount && String(pack.uploaderId) === String(linkedAccount.accountId))
    || pack.uploaderId === `discord:${interaction.user.id}`
  ));
  if (!pack || (!isPackApproved(pack) && !isOwner)) {
    await interaction.editReply('Pack not found.');
    return;
  }
  const base = siteBase();
  const lines = [
    `**${pack.name}**`,
    pack.status && pack.status !== 'approved' ? `Status: ${pack.status}` : null,
    `Uploader: ${pack.uploader}`,
    pack.resolution ? `Resolution: ${pack.resolution}` : null,
    pack.category ? `Category: ${pack.category}` : null,
    pack.tags && pack.tags.length ? `Tags: ${pack.tags.join(', ')}` : null,
    `Downloads: ${pack.downloads || 0}`,
    `Page: ${base}/packs/${pack._id}`,
    `Download: ${base}/packs/${pack._id}/download`,
  ].filter(Boolean);
  await interaction.editReply(lines.join('\n'));
}

async function handleTop(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const packs = await getTopRatedPacks({ limit: 10 });
  if (!packs.length) {
    await interaction.editReply('No rated packs yet.');
    return;
  }
  await interaction.editReply(`Top rated:\n${packs.map(formatPackLine).join('\n')}`);
}

async function handleStats(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const [total, counts] = await Promise.all([countPacks(), getPackStatusCounts()]);
  await interaction.editReply(
    `Total public packs: ${total}\nPending: ${counts.pending} | Approved: ${counts.public} | Rejected: ${counts.rejected}`
  );
}

async function handleAccount(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const base = siteBase();
  const account = await findAccountByDiscordId(interaction.user.id);
  if (!account) {
    await interaction.editReply(
      `This Discord account is not linked to a Sakura account yet.\n` +
      `Open ${base}/auth/discord to sign in and link Discord.`
    );
    return;
  }
  const linkCount = Array.isArray(account.discordLinks) ? account.discordLinks.length : 1;
  const lines = [
    `This Discord account is linked to Sakura account **@${account.username}**.`,
    'Uploads from this Discord account go to this Sakura account and use its upload allowance.',
    isAdminUsername(account.username) ? 'This account is an admin, so it has no upload limit.' : null,
    linkCount > 1 ? `This Sakura account has ${linkCount} linked Discord accounts.` : null,
    `Manage linked Discord accounts: ${base}/profile#discord-links`,
  ].filter(Boolean);
  await interaction.editReply(lines.join('\n'));
}

async function linkedAccountOrReply(interaction) {
  const account = await findAccountByDiscordId(interaction.user.id);
  if (!account) {
    await interaction.editReply(
      `This Discord account is not linked to a Sakura account yet.\n` +
      `Open ${siteBase()}/auth/discord to sign in and link Discord.`
    );
    return null;
  }
  return account;
}

// Discord renders this as a live relative time such as "in 5 hours".
function discordTimestamp(iso) {
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? `<t:${Math.floor(ms / 1000)}:R>` : 'later';
}

const MY_LIST_LIMIT = 10;

function isPackOwner(pack, account) {
  return Boolean(pack && pack.uploaderId && String(pack.uploaderId) === String(account.accountId));
}

async function handleMyPacks(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const account = await linkedAccountOrReply(interaction);
  if (!account) return;
  const packs = await getPacksByUploader(account.accountId, account.username, { limit: 200 });
  if (!packs.length) {
    await interaction.editReply(`@${account.username} has no packs yet. Use /upload to add one.`);
    return;
  }
  const shown = packs.slice(0, MY_LIST_LIMIT);
  const lines = shown.map((pack) => {
    const status = pack.status || 'approved';
    const rating = pack.ratingCount ? `, rating ${pack.ratingAverage}/5 (${pack.ratingCount})` : '';
    return `• **${pack.name}** (${status}${rating}) — ${siteBase()}/packs/${pack._id}`;
  });
  const more = packs.length > shown.length ? `\n…and ${packs.length - shown.length} more.` : '';
  await interaction.editReply(`Packs from **@${account.username}** (${packs.length}):\n${lines.join('\n')}${more}`);
}

async function handleLibrary(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const account = await linkedAccountOrReply(interaction);
  if (!account) return;
  const full = await getAccountById(account.accountId);
  if (!full) {
    await interaction.editReply('Sakura account not found.');
    return;
  }
  // The newest save is at the end of the stored list.
  const savedIds = (Array.isArray(full.savedPacks) ? full.savedPacks : []).map(String).reverse();
  if (!savedIds.length) {
    await interaction.editReply('Your library is empty. Use /favorite id:<pack> to save a pack.');
    return;
  }
  const pageIds = savedIds.slice(0, MY_LIST_LIMIT);
  const found = await getPacksByIds(pageIds);
  const byId = new Map(found.map((pack) => [String(pack._id), pack]));
  const packs = pageIds.map((id) => byId.get(id)).filter(Boolean);
  if (!packs.length) {
    await interaction.editReply('No saved packs are public right now.');
    return;
  }
  const more = savedIds.length > pageIds.length ? `\n…and ${savedIds.length - pageIds.length} more saved.` : '';
  await interaction.editReply(`Your library (${savedIds.length}):\n${packs.map(formatPackLine).join('\n')}${more}`);
}

async function handleFavorite(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const account = await linkedAccountOrReply(interaction);
  if (!account) return;
  const id = String(interaction.options.getString('id') || '').trim();
  const pack = await getPackById(id);
  if (!pack || (!isPackApproved(pack) && !isPackOwner(pack, account))) {
    await interaction.editReply('Pack not found.');
    return;
  }
  const result = await toggleAccountPack(account.accountId, 'savedPacks', pack._id);
  if (!result) {
    await interaction.editReply('Sakura account not found.');
    return;
  }
  if (result.active) {
    const favorites = await countPackFavorites(pack._id).catch(() => result.values.length);
    const saves = favorites === 1 ? '1 save' : `${favorites} saves`;
    await interaction.editReply(
      `Added **${pack.name}** to your library (${saves}).\nUse /library to see your saved packs.`
    );
  } else {
    await interaction.editReply(`Removed **${pack.name}** from your library.`);
  }
}

async function handleRate(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const account = await linkedAccountOrReply(interaction);
  if (!account) return;
  const id = String(interaction.options.getString('id') || '').trim();
  const value = interaction.options.getInteger('value');
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    throw new Error('Choose a rating from 1 to 5 stars.');
  }
  const pack = await getPackById(id);
  if (!pack || (!isPackApproved(pack) && !isPackOwner(pack, account))) {
    await interaction.editReply('Pack not found.');
    return;
  }
  // An owner could push their own pack up the list, so their vote is refused.
  if (isPackOwner(pack, account)) {
    await interaction.editReply('You cannot rate your own pack.');
    return;
  }
  // The age of the voter sets how much the vote counts, as on the site.
  const voter = await getAccountById(account.accountId);
  const rating = await setPackRating(pack._id, account.accountId, value, {
    voterCreatedAt: voter && voter.createdAt,
  });
  if (!rating) {
    await interaction.editReply('Pack not found.');
    return;
  }
  const votes = rating.count === 1 ? '1 rating' : `${rating.count} ratings`;
  await interaction.editReply(
    `You rated **${pack.name}** ${value}/5.\nAverage: ${rating.average}/5 from ${votes}.\n${siteBase()}/packs/${pack._id}`
  );
}

async function handleCoins(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const account = await linkedAccountOrReply(interaction);
  if (!account) return;
  const balance = await getBalance(account.username);
  if (!balance) {
    await interaction.editReply('Your coin balance is not available right now. Try again later.');
    return;
  }
  const next = balance.nextDailyClaimAt ? new Date(balance.nextDailyClaimAt) : null;
  const claimLine = next && next.getTime() > Date.now()
    ? `Next daily claim: ${discordTimestamp(next.toISOString())}. Use /daily to claim.`
    : 'You can claim your daily coins now. Use /daily to claim.';
  await interaction.editReply(`**@${account.username}** has **${balance.balance}** Sakura coins.\n${claimLine}`);
}

async function handleDaily(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const account = await linkedAccountOrReply(interaction);
  if (!account) return;
  try {
    const result = await claimDailyCoins(account.username);
    await interaction.editReply(
      `You claimed **${result.amount}** Sakura coins.\nBalance: **${result.balance}** coins.\nNext claim: ${discordTimestamp(result.nextClaimAt)}.`
    );
  } catch (error) {
    if (error && error.code === 'CLAIM_COOLDOWN') {
      const retryAt = new Date(Date.now() + (Number(error.retryAfterSeconds) || 0) * 1000).toISOString();
      await interaction.editReply(`You already claimed today's coins. Try again ${discordTimestamp(retryAt)}.`);
      return;
    }
    throw error;
  }
}

// Send a direct message to the Discord user who uploaded a pack after a
// moderator approves or rejects it. The pack stores that user's Discord id.
// A missing id (site upload), a closed DM inbox or an offline bot must never
// block the moderation action, so failures are only logged.
async function notifyPackReviewed(pack, dmClient = client) {
  if (!pack || !['approved', 'rejected'].includes(pack.status)) return false;
  const discordId = String(pack.discordUserId || '').trim();
  if (!/^\d{5,25}$/.test(discordId)) return false;

  const line = pack.status === 'approved'
    ? `Your pack **${pack.name}** was approved and is now public on Sakura.`
    : `Your pack **${pack.name}** was not approved, so it will not show in the public gallery.`;
  const content = `${line}\n${siteBase()}/packs/${pack._id}`;

  if (!dmClient || !dmClient.isReady || !dmClient.isReady()) {
    console.warn(`Skipped review DM for pack ${pack._id}: Discord bot is not connected.`);
    return false;
  }
  try {
    const user = await dmClient.users.fetch(discordId);
    await user.send(content);
    return true;
  } catch (error) {
    console.warn(
      `Could not send review DM for pack ${pack._id} to Discord user ${discordId}: ` +
      `${(error && error.message) || error}`
    );
    return false;
  }
}

// ---- Bulk import from a Discord channel (owner only) ----
// Each post in the channel holds one or more .mcpack attachments. An image in
// the same post becomes the thumbnail for the packs in that post. A channel
// post is often a forwarded message: the files and the text then sit in a
// message snapshot, not on the top-level message. Discord only sends the text
// and the attachments of other people's messages when the app has the Message
// Content intent turned on in the Discord Developer Portal. This check happens
// on the Discord side, so the bot can read the channel with this REST call
// without asking for the intent at login.
const IMPORT_DEFAULT_COUNT = 10;
const IMPORT_SCAN_MAX = 2000;
const IMPORT_IMAGE_TYPES = /^image\/(png|jpe?g|webp|gif)$/i;

function plainMessageLine(line) {
  return String(line || '').replace(/[*_`~>#]+/g, '').replace(/\s+/g, ' ').trim();
}

// The message text. A forwarded post keeps its text in the snapshot.
function messageText(message) {
  const sources = [message];
  if (message.messageSnapshots) {
    const snapshots = typeof message.messageSnapshots.values === 'function'
      ? Array.from(message.messageSnapshots.values())
      : (Array.isArray(message.messageSnapshots) ? message.messageSnapshots : []);
    for (const snapshot of snapshots) {
      const inner = snapshot && snapshot.message ? snapshot.message : snapshot;
      if (inner) sources.push(inner);
    }
  }
  for (const source of sources) {
    const text = String(source.content || '').trim();
    if (text) return text;
  }
  return '';
}

// All attachments of the post, from the message itself and from any forwarded
// snapshot it carries.
function messageAttachments(message) {
  const sources = [message];
  if (message.messageSnapshots) {
    const snapshots = typeof message.messageSnapshots.values === 'function'
      ? Array.from(message.messageSnapshots.values())
      : (Array.isArray(message.messageSnapshots) ? message.messageSnapshots : []);
    for (const snapshot of snapshots) {
      const inner = snapshot && snapshot.message ? snapshot.message : snapshot;
      if (inner) sources.push(inner);
    }
  }
  const seen = new Set();
  const files = [];
  for (const source of sources) {
    const list = source.attachments
      ? (typeof source.attachments.values === 'function' ? Array.from(source.attachments.values()) : source.attachments)
      : [];
    for (const file of list) {
      const key = file.id || `${file.name}:${file.size}:${file.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      files.push(file);
    }
  }
  return files;
}

// The pack name comes from the first line of the text, or from the file name
// when the post has no text. A file name such as "mink_by_Upwqrd_.mcpack"
// becomes "mink by Upwqrd".
function importPackName(content, fileName) {
  const firstLine = String(content || '').split(/\r?\n/).map(plainMessageLine).find(Boolean) || '';
  const fallback = plainMessageLine(String(fileName || 'pack').replace(/\.mcpack$/i, '').replace(/_+/g, ' '));
  return (firstLine || fallback || 'Untitled pack').slice(0, 80);
}

function importDescription(content, name) {
  const lines = String(content || '').split(/\r?\n/).map(plainMessageLine).filter(Boolean);
  const rest = lines.length && name && lines[0].slice(0, 80) === name ? lines.slice(1) : lines;
  return rest.join('\n').slice(0, 500);
}

// One post can hold several .mcpack files (a pack batch). Each one becomes a
// pack of its own. The first image in the post is the thumbnail for all of
// them; a post without an image gets the default thumbnail.
function messagePackInfos(message) {
  const files = messageAttachments(message);
  const packAttachments = files.filter(
    (file) => /\.mcpack$/i.test(file.name || '') && file.size <= MAX_FILE_SIZE
  );
  if (!packAttachments.length) return [];
  const thumbAttachment = files.find((file) => {
    const type = String(file.contentType || '').toLowerCase();
    return IMPORT_IMAGE_TYPES.test(type)
      && /\.(png|jpe?g|webp|gif)$/i.test(file.name || '')
      && file.size <= MAX_THUMBNAIL_BYTES;
  }) || null;
  const text = messageText(message);
  const name = importPackName(text, '');
  const description = importDescription(text, name);
  return packAttachments.map((packAttachment) => ({
    packAttachment,
    thumbAttachment,
    name: importPackName(text, packAttachment.name),
    description,
  }));
}

async function handleImportChannel(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const account = await linkedAccountOrReply(interaction);
  if (!account) return;
  if (!isAdminUsername(account.username)) {
    await interaction.editReply('Only a site owner (an ADMIN_USERNAMES account) can import from a channel.');
    return;
  }

  const channel = interaction.options.getChannel('channel');
  if (!channel || !channel.guildId || String(channel.guildId) !== String(interaction.guildId)) {
    await interaction.editReply('Choose a text channel in this server.');
    return;
  }
  const count = interaction.options.getInteger('count') || IMPORT_DEFAULT_COUNT;
  const publish = Boolean(interaction.options.getBoolean('publish'));

  const candidates = [];
  let before = null;
  let scanned = 0;
  let sawReadableContent = false;
  try {
    while (scanned < IMPORT_SCAN_MAX && candidates.length < count) {
      const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
      if (!batch.size) break;
      const infos = [];
      for (const message of batch.values()) {
        scanned += 1;
        if (messageText(message) || messageAttachments(message).length) {
          sawReadableContent = true;
        }
        for (const info of messagePackInfos(message)) infos.push({ message, ...info });
      }
      // One query per page finds the posts that are already on the site.
      const known = await getImportedDiscordAttachments(infos.map((item) => item.message.id));
      for (const item of infos) {
        const key = `${item.message.id}:${item.packAttachment.id || ''}`;
        if (known.has(key)) continue;
        candidates.push(item);
        if (candidates.length >= count) break;
      }
      before = batch.last().id;
      if (batch.size < 100) break;
    }
  } catch (error) {
    await interaction.editReply(
      `Could not read that channel: ${(error && error.message) || error}`
    );
    return;
  }

  if (!candidates.length && scanned > 0 && !sawReadableContent) {
    await interaction.editReply(
      'I can see messages there, but Discord sent no text or attachments. ' +
      'Turn on Message Content Intent in the Discord Developer Portal (your app -> Bot -> ' +
      'Privileged Gateway Intents), then run the command again.'
    );
    return;
  }
  if (!candidates.length) {
    await interaction.editReply(
      `No new .mcpack posts found in the last ${scanned} message${scanned === 1 ? '' : 's'} of #${channel.name}.`
    );
    return;
  }

  const imported = [];
  const failed = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const item = candidates[i];
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sakura-import-'));
    const packPath = path.join(tmpDir, 'pack.mcpack');
    try {
      await downloadAttachment(item.packAttachment.url, packPath);
      const validation = validateMcpack(packPath);
      if (!validation.valid) throw new Error(`invalid pack file (${validation.error})`);

      let thumbnailBuffer = null;
      if (item.thumbAttachment) {
        const response = await fetch(item.thumbAttachment.url);
        if (response.ok) thumbnailBuffer = Buffer.from(await response.arrayBuffer());
      }

      const fileStorageId = await storePackFile(
        packPath,
        item.packAttachment.name,
        item.packAttachment.contentType || 'application/octet-stream'
      );
      let thumbnailStorageId = null;
      try {
        if (thumbnailBuffer && thumbnailBuffer.length) {
          thumbnailStorageId = await storeThumbnailBuffer(
            thumbnailBuffer,
            item.thumbAttachment.name,
            item.thumbAttachment.contentType || 'image/png'
          );
        }
        const pack = await createPack({
          name: item.name,
          description: item.description,
          uploader: account.username,
          uploaderId: account.accountId,
          source: 'discord',
          discordUserId: interaction.user.id,
          discordMessageId: item.message.id,
          discordAttachmentId: item.packAttachment.id || '',
          discordChannelId: String(channel.id),
          status: publish ? 'approved' : 'pending',
          reviewedBy: publish ? account.username : '',
          reviewedAt: publish ? new Date() : null,
          file: `gridfs:${fileStorageId}`,
          fileStorageId,
          fileSize: item.packAttachment.size,
          originalFileName: item.packAttachment.name,
          thumbnail: item.thumbAttachment ? item.thumbAttachment.name : '/images/default-thumbnail.svg',
          thumbnailStorageId,
        });
        imported.push(pack);
      } catch (error) {
        await deletePackFile(fileStorageId).catch(() => {});
        if (thumbnailStorageId) await deleteThumbnail(thumbnailStorageId).catch(() => {});
        throw error;
      }
    } catch (error) {
      failed.push(`${item.name}: ${(error && error.message) || error}`);
    } finally {
      cleanupDir(tmpDir);
    }
    await interaction
      .editReply(`Importing from #${channel.name}: ${i + 1} of ${candidates.length} done...`)
      .catch(() => {});
  }

  const base = siteBase();
  const lines = [
    `Imported **${imported.length}** pack${imported.length === 1 ? '' : 's'} from #${channel.name} as @${account.username}.`,
    imported.length
      ? (publish ? 'They are public now.' : 'They wait for review at /dashboard/moderation.')
      : null,
    ...imported.slice(0, 10).map((pack) => `• **${pack.name}** — ${base}/packs/${pack._id}`),
    imported.length > 10 ? `…and ${imported.length - 10} more.` : null,
    failed.length ? `Failed: ${failed.length}` : null,
    ...failed.slice(0, 5).map((line) => `• ${line}`),
  ].filter(Boolean);
  await interaction.editReply(lines.join('\n'));
}

async function handleHelp(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await interaction.editReply(
    [
      '**Sakura bot commands**',
      '`/upload name:<name> pack:<file>` — upload a .mcpack to your linked Sakura account (optional thumbnail, tags, etc.)',
      '`/account` — show the Sakura account linked to your Discord account',
      '`/mypacks` — list the packs on your linked Sakura account',
      '`/library` — list the packs you saved',
      '`/favorite id:<pack>` — add a pack to your library, or remove it',
      '`/rate id:<pack> value:<1-5>` — rate a pack from 1 to 5 stars',
      '`/coins` — show your Sakura coin balance and daily claim time',
      '`/daily` — claim your daily Sakura coins',
      '`/packs` — list recent packs',
      '`/search query:<text>` — search packs',
      '`/random` — random pack',
      '`/pack id:<id>` — pack details and download link',
      '`/top` — top rated packs',
      '`/stats` — gallery stats',
      '`/importchannel channel:<#channel>` — owner only: import .mcpack posts, with their images as thumbnails',
    ].join('\n')
  );
}

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  console.log(
    `Command /${interaction.commandName} from Discord user ${interaction.user.id} ` +
    `in guild ${interaction.guildId || 'none'}`
  );

  try {
    switch (interaction.commandName) {
      case 'upload':
        await handleUpload(interaction);
        break;
      case 'packs':
        await handlePacks(interaction);
        break;
      case 'search':
        await handleSearch(interaction);
        break;
      case 'random':
        await handleRandom(interaction);
        break;
      case 'pack':
        await handlePack(interaction);
        break;
      case 'top':
        await handleTop(interaction);
        break;
      case 'stats':
        await handleStats(interaction);
        break;
      case 'account':
        await handleAccount(interaction);
        break;
      case 'mypacks':
        await handleMyPacks(interaction);
        break;
      case 'library':
        await handleLibrary(interaction);
        break;
      case 'favorite':
        await handleFavorite(interaction);
        break;
      case 'rate':
        await handleRate(interaction);
        break;
      case 'coins':
        await handleCoins(interaction);
        break;
      case 'daily':
        await handleDaily(interaction);
        break;
      case 'importchannel':
        await handleImportChannel(interaction);
        break;
      case 'help':
        await handleHelp(interaction);
        break;
      default:
        await interaction.reply({ content: 'Unknown command.', flags: MessageFlags.Ephemeral });
    }
  } catch (error) {
    console.error('Command failed:', error);
    const content = `Something went wrong: ${error.message || 'unknown error'}`;
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(content);
      } else {
        await interaction.reply({ content, flags: MessageFlags.Ephemeral });
      }
    } catch (_) {
      // Ignore reply failures.
    }
  }
});

let lastStartError = null;
const START_RETRY_MS = 30_000;
const START_STEP_TIMEOUT_MS = 75_000;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// A start step must not hang forever. Without a limit, a stuck request keeps
// the bot offline and /healthz shows no error. A timeout makes it a failed
// start: /healthz shows the reason and the retry loop tries again.
function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Try to start the bot. When a start fails (for example with a bad token or a
// database error), wait a short time and try again. /healthz keeps showing the
// last error until a start succeeds, so the problem stays visible.
async function startBot() {
  for (;;) {
    try {
      await startBotInner();
      lastStartError = null;
      console.log('Discord bot started.');
      return;
    } catch (error) {
      // Keep the reason for /healthz so a failed start can be seen from outside.
      lastStartError = String((error && error.message) || error || 'Unknown error').slice(0, 300);
      console.error(`Discord bot failed to start: ${lastStartError}. Retry in ${START_RETRY_MS / 1000}s.`);
      await wait(START_RETRY_MS);
    }
  }
}

// Register the slash commands. A slow or rate-limited request must not block
// the login, so the request carries a signal and a time limit, and the caller
// gets the error instead of waiting forever.
async function registerSlashCommands(rest) {
  const body = commands.map((command) => command.toJSON());
  const options = { body, signal: AbortSignal.timeout(START_STEP_TIMEOUT_MS) };
  const guildId = process.env.DISCORD_GUILD_ID;
  if (guildId) {
    await withTimeout(
      rest.put(Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID, guildId), options),
      START_STEP_TIMEOUT_MS,
      'Registering the Discord commands timed out.'
    );
    console.log('Registered guild slash commands.');
  } else {
    await withTimeout(
      rest.put(Routes.applicationCommands(process.env.DISCORD_CLIENT_ID), options),
      START_STEP_TIMEOUT_MS,
      'Registering the Discord commands timed out.'
    );
    console.log('Registered global slash commands.');
  }
}

// When the first registration try failed, keep trying in the background so a
// temporary Discord problem repairs itself without another deploy.
async function retryCommandRegistration() {
  for (;;) {
    await wait(5 * 60 * 1000);
    try {
      const rest = new REST({ version: '10', timeout: 10_000 }).setToken(process.env.DISCORD_TOKEN);
      await registerSlashCommands(rest);
      console.warn('Discord command registration succeeded on a later try.');
      return;
    } catch (error) {
      console.warn(`Discord command registration retry failed: ${(error && error.message) || error}`);
    }
  }
}

async function startBotInner() {
  if (!process.env.DISCORD_TOKEN || !process.env.DISCORD_CLIENT_ID) {
    throw new Error('Set DISCORD_TOKEN and DISCORD_CLIENT_ID to run the bot.');
  }

  const mongoStatus = await withTimeout(
    connectMongo(),
    START_STEP_TIMEOUT_MS,
    'MongoDB connection timed out.'
  );
  if (!mongoStatus.connected) {
    throw new Error(mongoStatus.message);
  }
  console.log('MongoDB connected');

  // A 10 second request timeout lets the REST retries finish and report the
  // real error before the start step timeout above.
  const rest = new REST({ version: '10', timeout: 10_000 }).setToken(process.env.DISCORD_TOKEN);
  let registerError = null;
  try {
    await registerSlashCommands(rest);
  } catch (error) {
    registerError = String((error && error.message) || error || 'Unknown error').slice(0, 300);
    console.warn(`Discord command registration failed: ${registerError}. Login will continue.`);
  }

  await withTimeout(
    client.login(process.env.DISCORD_TOKEN),
    START_STEP_TIMEOUT_MS,
    'Connecting to Discord timed out.'
  );

  if (registerError) retryCommandRegistration();
}

// Small status report for /healthz. It shows if the bot is configured and
// if the Discord gateway is ready, so the bot can be checked from outside.
function getBotStatus() {
  const configured = Boolean(process.env.DISCORD_TOKEN && process.env.DISCORD_CLIENT_ID);
  const connected = configured && client.isReady();
  return {
    configured,
    connected,
    user: connected ? client.user.tag : null,
    wsStatus: client.ws ? client.ws.status : null,
    ping: connected ? client.ws.ping : null,
    lastError: connected ? null : lastStartError,
  };
}

if (require.main === module) {
  startBot().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { startBot, getBotStatus, notifyPackReviewed, handleImportChannel };

// Keep mongoose connection stable; no extra handling needed.
void mongoose;