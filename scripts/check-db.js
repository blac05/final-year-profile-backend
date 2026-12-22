// Checks that MONGODB_URI works: connects, writes a test document, reads it back, deletes it.
// Usage (PowerShell):  $env:MONGODB_URI = "mongodb+srv://..."; npm run check-db
// The URI is read from the environment only, so it never needs to be pasted into code or chat.

const { MongoStore } = require('../server/store');

(async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set.');
    process.exit(1);
  }
  let store;
  try {
    store = await MongoStore.connect(uri, process.env.MONGODB_DB || undefined);
    const probe = { id: `healthcheck-${Date.now()}`, name: 'probe', students: [], lecturers: [], locks: [], blocks: [], weights: {}, result: null, history: [], published: false };
    await store.save(probe);
    const back = await store.get(probe.id);
    if (!back || back.name !== 'probe') throw new Error('Wrote a document but could not read it back');
    await store.col.deleteOne({ _id: probe.id });
    const rounds = (await store.list()).length;
    console.log(`OK. Connected, wrote, read and deleted a test document. Rounds currently stored: ${rounds}.`);
  } catch (e) {
    console.error(`FAILED: ${e.message}\n`);
    const m = e.message.toLowerCase();
    if (m.includes('auth')) console.error('Hint: wrong username or password. If the password has symbols like @ : / ? # , replace them with %-codes (for example @ becomes %40).');
    else if (m.includes('server selection') || m.includes('timed out') || m.includes('enotfound') || m.includes('econnrefused')) console.error('Hint: in Atlas open Network Access and allow your current IP (and for Render, allow 0.0.0.0/0). Also check the cluster is not paused.');
    else if (m.includes('uri') || m.includes('scheme')) console.error('Hint: the URI should start with mongodb+srv:// and be copied from Atlas > Connect > Drivers.');
    process.exitCode = 1;
  } finally {
    if (store) await store.close();
  }
})();
