const { ObjectId } = require('mongoose').Types;
const { getAccountCollection } = require('./accountStore');

// One Sakura account can manage several linked Discord accounts. A Discord
// account belongs to one Sakura account at a time, so one Discord user cannot
// upload under two different Sakura accounts.
const MAX_LINKS_PER_ACCOUNT = 10;

function linkError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

function normalizeDiscordUser(user) {
  const id = String((user && user.id) || '').trim();
  if (!/^\d{5,25}$/.test(id)) {
    throw linkError('The Discord user id is not valid.', 400);
  }
  return {
    id,
    username: String((user && user.username) || '').trim().slice(0, 64) || 'Discord user',
    displayName: String(
      (user && (user.displayName || user.global_name || user.globalName)) || ''
    ).trim().slice(0, 64),
  };
}

function publicLink(link) {
  return {
    id: String(link.id || ''),
    username: String(link.username || ''),
    displayName: String(link.displayName || ''),
    linkedAt: link.linkedAt || null,
  };
}

function toAccountObjectId(accountId) {
  const value = String(accountId || '');
  return ObjectId.isValid(value) ? new ObjectId(value) : null;
}

async function getDiscordLinks(accountId) {
  const objectId = toAccountObjectId(accountId);
  if (!objectId) return [];
  const account = await (await getAccountCollection()).findOne(
    { _id: objectId },
    { projection: { discordLinks: 1 } }
  );
  if (!account || !Array.isArray(account.discordLinks)) return [];
  return account.discordLinks.map(publicLink);
}

async function findAccountByDiscordId(discordId) {
  const id = String(discordId || '').trim();
  if (!id) return null;
  const account = await (await getAccountCollection()).findOne({ 'discordLinks.id': id });
  if (!account) return null;
  const links = Array.isArray(account.discordLinks) ? account.discordLinks.map(publicLink) : [];
  return {
    _id: account._id,
    accountId: String(account._id),
    username: account.username,
    displayName: account.displayName || account.username,
    discordLink: links.find((link) => link.id === id) || null,
    discordLinks: links,
  };
}

async function linkDiscordAccount(accountId, discordUser) {
  const objectId = toAccountObjectId(accountId);
  if (!objectId) throw linkError('Account not found.', 404);

  const user = normalizeDiscordUser(discordUser);
  const collection = await getAccountCollection();
  const account = await collection.findOne(
    { _id: objectId },
    { projection: { username: 1, discordLinks: 1 } }
  );
  if (!account) throw linkError('Account not found.', 404);

  const links = Array.isArray(account.discordLinks) ? account.discordLinks : [];
  if (links.some((link) => String(link.id) === user.id)) {
    // Signing in with the same Discord account again only refreshes its name.
    await collection.updateOne(
      { _id: objectId, 'discordLinks.id': user.id },
      {
        $set: {
          'discordLinks.$.username': user.username,
          'discordLinks.$.displayName': user.displayName,
          updatedAt: new Date(),
        },
      }
    );
    return getDiscordLinks(accountId);
  }

  const owner = await collection.findOne(
    { 'discordLinks.id': user.id, _id: { $ne: objectId } },
    { projection: { username: 1 } }
  );
  if (owner) {
    throw linkError(
      'That Discord account is already linked to another Sakura account.',
      409,
      'DISCORD_ALREADY_LINKED'
    );
  }

  if (links.length >= MAX_LINKS_PER_ACCOUNT) {
    throw linkError(
      `A Sakura account can link at most ${MAX_LINKS_PER_ACCOUNT} Discord accounts.`,
      400
    );
  }

  try {
    await collection.updateOne(
      { _id: objectId },
      {
        $push: {
          discordLinks: {
            id: user.id,
            username: user.username,
            displayName: user.displayName,
            linkedAt: new Date(),
          },
        },
        $set: { updatedAt: new Date() },
      }
    );
  } catch (error) {
    // The unique index on discordLinks.id is the final guard when two links
    // happen at the same time.
    if (error && error.code === 11000) {
      throw linkError(
        'That Discord account is already linked to another Sakura account.',
        409,
        'DISCORD_ALREADY_LINKED'
      );
    }
    throw error;
  }

  return getDiscordLinks(accountId);
}

async function unlinkDiscordAccount(accountId, discordId) {
  const objectId = toAccountObjectId(accountId);
  if (!objectId) return null;
  const id = String(discordId || '').trim();
  if (!id) return getDiscordLinks(accountId);

  const result = await (await getAccountCollection()).updateOne(
    { _id: objectId },
    { $pull: { discordLinks: { id } }, $set: { updatedAt: new Date() } }
  );
  if (!result.matchedCount) return null;
  return getDiscordLinks(accountId);
}

module.exports = {
  MAX_LINKS_PER_ACCOUNT,
  findAccountByDiscordId,
  getDiscordLinks,
  linkDiscordAccount,
  unlinkDiscordAccount,
};
