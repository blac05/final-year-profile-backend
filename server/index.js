const path = require('path');
const { createApp } = require('./app');
const { FileStore, MongoStore } = require('./store');

async function main() {
  const port = process.env.PORT || 3000;
  const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);

  let store;
  if (process.env.MONGODB_URI) {
    store = await MongoStore.connect(process.env.MONGODB_URI, process.env.MONGODB_DB || undefined);
    console.log('Storage: MongoDB');
  } else {
    const dataFile = process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json');
    store = new FileStore(dataFile);
    console.log(`Storage: local file ${dataFile} (set MONGODB_URI to use MongoDB)`);
  }

  createApp(store, { corsOrigins }).listen(port, () => {
    console.log(`Allocator API on http://localhost:${port}`);
    console.log(`Allowed frontend origin(s): ${corsOrigins.join(', ')}`);
  });
}

main().catch((e) => {
  console.error(`Could not start: ${e.message}`);
  process.exit(1);
});
