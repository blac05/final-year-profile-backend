// File-backed store. Same small interface a MongoDB store would implement
// (list / get / save), so it can be swapped for Atlas later without touching the API.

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

module.exports = { FileStore };
