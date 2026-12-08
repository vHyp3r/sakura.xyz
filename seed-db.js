const crypto = require('crypto');
const mongoose = require('mongoose');
const AdmZip = require('adm-zip');
require('dotenv').config();
const { getMongoUri } = require('./src/services/dataStore');
const { storePackBuffer } = require('./src/services/packService');

// Seeded packs need a real file behind their Download button, and the container
// disk is wiped on deploy, so the sample archive goes into GridFS like a real upload.
function buildSamplePack(name) {
  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({
    format_version: 2,
    header: {
      name,
      description: `${name} sample pack`,
      uuid: crypto.randomUUID(),
      version: [1, 0, 0],
    },
    modules: [{ type: 'resources', uuid: crypto.randomUUID(), version: [1, 0, 0] }],
  }, null, 2)));
  zip.addFile('pack_icon.png', Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    'base64'
  ));
  return zip.toBuffer();
}

async function seedDatabase() {
  try {
    const mongoUri = getMongoUri();
    if (!mongoUri) {
      throw new Error('MongoDB is not configured. Set MONGODB_URI in the environment.');
    }

    await mongoose.connect(mongoUri);
    console.log('Connected to MongoDB');

    const db = mongoose.connection.db;

    // Create and insert test data matching Pack schema
    const packsCollection = db.collection('packs');
    await packsCollection.deleteMany({}); // Clear existing data
    // Drop the sample files too, otherwise every seed run leaks blobs.
    await db.collection('packFiles.files').deleteMany({});
    await db.collection('packFiles.chunks').deleteMany({});
    await db.collection('packThumbnails.files').deleteMany({});
    await db.collection('packThumbnails.chunks').deleteMany({});

    const testPacks = [
      {
        name: 'PvP Pack Pro',
        description: 'High-quality PvP texture pack with custom animations',
        category: 'pvp',
        tags: ['pvp', 'combat', '1.21'],
        resolution: '64x',
        uploader: 'Admin',
        uploaderId: '',
        file: '/uploads/pvp-pack-pro.mcpack',
        originalFileName: 'pvp-pack-pro.mcpack',
        thumbnail: '/images/default-thumbnail.svg',
        downloads: 1250,
        views: 3400,
        likedBy: [],
        superReactedBy: [],
        comments: [],
        isPort: false,
        isRecolor: false,
        bedrockVersion: '1.21.11',
        javaVersion: '',
      },
      {
        name: 'Faithful 32x',
        description: 'Faithful recreation of default textures at 32x resolution',
        category: 'faithful',
        tags: ['faithful', 'vanilla', '32x'],
        resolution: '32x',
        uploader: 'Admin',
        uploaderId: '',
        file: '/uploads/faithful-32x.mcpack',
        originalFileName: 'faithful-32x.mcpack',
        thumbnail: '/images/default-thumbnail.svg',
        downloads: 2100,
        views: 5200,
        likedBy: [],
        superReactedBy: [],
        comments: [],
        isPort: false,
        isRecolor: false,
        bedrockVersion: '1.21.11',
        javaVersion: '',
      },
      {
        name: 'Modern UI Pack',
        description: 'Clean modern UI redesign for Bedrock Edition',
        category: 'ui',
        tags: ['ui', 'modern', 'clean'],
        resolution: '16x',
        uploader: 'Admin',
        uploaderId: '',
        file: '/uploads/modern-ui.mcpack',
        originalFileName: 'modern-ui.mcpack',
        thumbnail: '/images/default-thumbnail.svg',
        downloads: 890,
        views: 2100,
        likedBy: [],
        superReactedBy: [],
        comments: [],
        isPort: false,
        isRecolor: false,
        bedrockVersion: '1.21.11',
        javaVersion: '',
      },
    ];

    for (const pack of testPacks) {
      const archive = buildSamplePack(pack.name);
      const fileStorageId = await storePackBuffer(archive, pack.originalFileName, 'application/octet-stream');
      pack.fileStorageId = fileStorageId;
      pack.file = `gridfs:${fileStorageId}`;
    }

    // Seeded packs are sample library content, not uploads waiting for review.
    const result = await packsCollection.insertMany(testPacks.map((pack) => ({ ...pack, status: 'approved' })));
    console.log(`✅ Inserted ${Object.keys(result.insertedIds || {}).length} test packs`);

    await mongoose.connection.close();
  } catch (error) {
    console.error('❌ Seeding failed:', error.message);
    process.exit(1);
  }
}

seedDatabase();