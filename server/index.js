const path = require('path');
const { createApp } = require('./app');
const { FileStore } = require('./store');

const port = process.env.PORT || 3000;
const dataFile = process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json');
const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);

createApp(new FileStore(dataFile), { corsOrigins }).listen(port, () => {
  console.log(`Allocator API on http://localhost:${port}`);
  console.log(`Allowed frontend origin(s): ${corsOrigins.join(', ')}`);
});
