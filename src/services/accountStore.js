const mongoose = require('mongoose');
const { validateMongoUri } = require('./mongoUri');

let accountConnection;
let indexesReady;

function getAccountMongoUri() {
  return (
    process.env.MONGODB_URI ||
    process.env.ACCOUNTINFO_MONGODB_URI ||
    process.env.MONGODB_ACCOUNTINFO_URI ||
    process.env.ACCOUNTINFO_URI
  )?.trim() || null;
}

function isAccountStoreConfigured() {
  return Boolean(getAccountMongoUri());
}

async function getAccountConnection() {
  const uri = getAccountMongoUri();
  if (!uri) throw new Error('Account database is not configured. Set MONGODB_URI.');

  const uriError = validateMongoUri(uri);
  if (uriError) throw new Error(uriError);

  if (!accountConnection) {
    accountConnection = mongoose.createConnection(uri, {
      dbName: process.env.ACCOUNTINFO_DB_NAME || 'accountInfo',
      serverSelectionTimeoutMS: 5000,
    });
    // Without a listener a connection error is an unhandled 'error' event and
    // takes the whole process down.
    accountConnection.on('error', (error) => {
      console.error('Account database connection error:', error.message);
    });
  }
  if (accountConnection.readyState !== 1) await accountConnection.asPromise();
  return accountConnection;
}

async function getAccountCollection() {
  const connection = await getAccountConnection();
  const collection = connection.db.collection('accounts');
  if (!indexesReady) {
    indexesReady = Promise.all([
      collection.createIndex({ username: 1 }, { unique: true }),
      collection.createIndex({ email: 1 }, { unique: true }),
      // Clerk-linked accounts store the Clerk user id. The partial filter keeps
      // password-only accounts (which have no such field) out of the index.
      collection.createIndex(
        { clerkUserId: 1 },
        {
          unique: true,
          partialFilterExpression: { clerkUserId: { $exists: true } },
          name: 'clerk_user_id_unique',
        }
      ),
      collection.createIndex({ discoverable: 1, username: 1 }),
      // A pack page counts its favorites with countDocuments({ savedPacks: id }).
      // Without this index every pack view would read the whole account
      // collection to find the accounts that saved the pack.
      collection.createIndex({ savedPacks: 1 }),
      // One Discord account can link to one Sakura account at a time. The
      // partial filter keeps accounts without a link out of the unique index.
      collection.createIndex(
        { 'discordLinks.id': 1 },
        {
          unique: true,
          partialFilterExpression: { 'discordLinks.id': { $exists: true } },
          name: 'discord_links_id_unique',
        }
      ),
    ]).catch((error) => {
      // Do not cache a rejection forever: allow the next request to retry.
      indexesReady = null;
      throw error;
    });
  }
  await indexesReady;
  return collection;
}

module.exports = {
  getAccountConnection,
  getAccountCollection,
  getAccountMongoUri,
  isAccountStoreConfigured,
};