// Two stores with the same small interface (list / get / save), so the API does not
// care which one is used: FileStore for local work, MongoStore for Atlas.

const fs = require('fs');
const path = require('path');

class FileStore {
  constructor(file) {
    this.file = file;
    this.rounds = {};
    if (file && fs.existsSync(file)) this.rounds = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  async list() { return Object.values(this.rounds); }
  async get(id) { return this.rounds[id] || null; }
  async save(round) {
    this.rounds[round.id] = round;
    if (this.file) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.rounds, null, 2));
      fs.renameSync(tmp, this.file); // atomic replace, so a crash cannot leave half a file
    }
    return round;
  }
}

// MongoDB store (Atlas). One document per round; the round id is the document _id.
const toDoc = (round) => ({ ...round, _id: round.id });
const fromDoc = (doc) => {
  const { _id, ...round } = doc; // eslint-disable-line no-unused-vars
  return round;
};

class MongoStore {
  constructor(collection, client = null) {
    this.col = collection;
    this.client = client;
  }

  static async connect(uri, dbName = 'supervisor_allocator') {
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
    await client.connect();
    return new MongoStore(client.db(dbName).collection('rounds'), client);
  }

  async list() { return (await this.col.find({}).toArray()).map(fromDoc); }
  async get(id) {
    const doc = await this.col.findOne({ _id: id });
    return doc ? fromDoc(doc) : null;
  }
  async save(round) {
    await this.col.replaceOne({ _id: round.id }, toDoc(round), { upsert: true });
    return round;
  }
  async close() { if (this.client) await this.client.close(); }
}

module.exports = { FileStore, MongoStore };
