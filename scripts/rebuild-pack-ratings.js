// Repairs the rating data of every pack.
//
// Two things need this pass:
//   - a pack can hold the same account twice, because the first rating write
//     removed the old row and added the new one in two steps;
//   - the stored summary can be missing on packs whose votes came before it
//     existed.
//
// Usage:
//   node scripts/rebuild-pack-ratings.js           dry run, prints the counts
//   node scripts/rebuild-pack-ratings.js --apply   writes the fixes

require('dotenv').config();

const mongoose = require('mongoose');
const { getMongoUri } = require('../src/services/dataStore');
const { rebuildPackRatings } = require('../src/services/packService');

async function main() {
  const uri = getMongoUri();
  if (!uri) {
    console.error('MONGODB_URI is not set.');
    process.exit(1);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  const apply = process.argv.includes('--apply');
  const report = await rebuildPackRatings({ apply });

  console.log(`Checked ${report.packs} packs.`);
  console.log(`Packs with a second row for one account: ${report.duplicates}.`);
  console.log(`Votes given the date of their voter: ${report.dated}.`);
  console.log(`Packs that need a fix: ${report.changed}.`);
  console.log(apply ? 'Changes written.' : 'Dry run only. Add --apply to write the changes.');

  await mongoose.disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
