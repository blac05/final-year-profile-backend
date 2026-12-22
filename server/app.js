const crypto = require('crypto');
const express = require('express');
const { allocate, reallocate, metrics, firstComeFirstServed, generate } = require('../src');
const { studentsFromCsv, lecturersFromCsv, toCsv } = require('./csv');

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// The frontend runs on a different address, so the browser only lets it call
// this API if the API names that address. Set CORS_ORIGIN to the frontend URL(s),
// comma separated. Any other origin gets no CORS headers and is blocked by the browser.
function corsMiddleware(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  };
}

function createApp(store, { corsOrigins = [] } = {}) {
  const app = express();
  app.use(corsMiddleware(corsOrigins));
  app.use(express.json({ limit: '2mb' }));
  app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '2mb' }));

  const load = async (req) => {
    const round = await store.get(req.params.id);
    if (!round) throw new HttpError(404, 'Round not found');
    return round;
  };
  const input = (r) => ({
    students: r.students, lecturers: r.lecturers, locks: r.locks, blocks: r.blocks,
  });
  const body = (req) => {
    if (typeof req.body === 'string') return req.body;
    if (req.body && typeof req.body.csv === 'string') return req.body.csv;
    throw new HttpError(400, 'Send CSV text (Content-Type: text/csv) or JSON {"csv": "..."}');
  };

  app.post('/api/rounds', wrap(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) throw new HttpError(400, 'Round needs a name');
    const round = {
      id: crypto.randomUUID(), name, createdAt: new Date().toISOString(),
      students: [], lecturers: [], locks: [], blocks: [],
      weights: {}, result: null, history: [], published: false,
    };
    await store.save(round);
    res.status(201).json(round);
  }));

  app.get('/api/rounds', wrap(async (req, res) => {
    res.json((await store.list()).map((r) => ({
      id: r.id, name: r.name, students: r.students.length, lecturers: r.lecturers.length,
      allocated: !!r.result, published: r.published,
    })));
  }));

  app.get('/api/rounds/:id', wrap(async (req, res) => res.json(await load(req))));

  // Imports replace the earlier list and clear any result built on the old data.
  const importer = (key, parse) => wrap(async (req, res) => {
    const round = await load(req);
    let rows;
    try {
      rows = Array.isArray(req.body) ? req.body : parse(body(req));
    } catch (e) {
      throw e instanceof HttpError ? e : new HttpError(400, e.message);
    }
    const ids = new Set();
    for (const r of rows) {
      if (ids.has(r.id)) throw new HttpError(400, `Duplicate id ${r.id}`);
      ids.add(r.id);
    }
    round[key] = rows;
    round.locks = []; round.blocks = []; round.result = null; round.published = false;
    await store.save(round);
    res.json({ imported: rows.length });
  });
  app.post('/api/rounds/:id/students', importer('students', studentsFromCsv));
  app.post('/api/rounds/:id/lecturers', importer('lecturers', lecturersFromCsv));

  // Synthetic cohort for trying the system without real student records.
  app.post('/api/rounds/:id/demo', wrap(async (req, res) => {
    const round = await load(req);
    const students = Math.min(Math.max(parseInt(req.body?.students, 10) || 60, 5), 400);
    const lecturers = Math.min(Math.max(parseInt(req.body?.lecturers, 10) || 10, 2), 40);
    const data = generate({ students, lecturers, seed: Date.now() % 100000 });
    round.students = data.students; round.lecturers = data.lecturers;
    round.locks = []; round.blocks = []; round.result = null; round.published = false;
    await store.save(round);
    res.json({ students, lecturers });
  }));

  app.put('/api/rounds/:id/weights', wrap(async (req, res) => {
    const round = await load(req);
    const allowed = ['preference', 'interest', 'balance', 'stability'];
    const w = {};
    for (const k of allowed) {
      if (req.body?.[k] === undefined) continue;
      const v = Number(req.body[k]);
      if (!Number.isFinite(v) || v < 0) throw new HttpError(400, `${k} must be a number >= 0`);
      w[k] = v;
    }
    round.weights = w;
    await store.save(round);
    res.json(round.weights);
  }));

  app.put('/api/rounds/:id/constraints', wrap(async (req, res) => {
    const round = await load(req);
    const locks = req.body?.locks || [];
    const blocks = req.body?.blocks || [];
    try {
      allocate({ ...input(round), locks, blocks }, { explain: false, weights: round.weights });
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    round.locks = locks; round.blocks = blocks;
    await store.save(round);
    res.json({ locks, blocks });
  }));

  const run = (repair) => wrap(async (req, res) => {
    const round = await load(req);
    if (!round.students.length || !round.lecturers.length) {
      throw new HttpError(400, 'Import students and lecturers first');
    }
    if (repair && !round.result) throw new HttpError(409, 'Nothing to repair yet. Run an allocation first');
    let result;
    try {
      const opts = { weights: round.weights };
      result = repair ? reallocate(input(round), round.result, opts) : allocate(input(round), opts);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    if (round.result) round.history.push({ at: round.result.at, totalCost: round.result.totalCost });
    round.result = { ...result, at: new Date().toISOString() };
    round.published = false;
    await store.save(round);
    res.json(round.result);
  });
  app.post('/api/rounds/:id/run', run(false));
  app.post('/api/rounds/:id/reallocate', run(true));

  app.get('/api/rounds/:id/metrics', wrap(async (req, res) => {
    const round = await load(req);
    if (!round.result) throw new HttpError(409, 'No allocation yet');
    res.json({
      optimised: metrics(input(round), round.result.assignments),
      firstComeFirstServed: metrics(input(round), firstComeFirstServed(input(round))),
    });
  }));

  app.post('/api/rounds/:id/publish', wrap(async (req, res) => {
    const round = await load(req);
    if (!round.result) throw new HttpError(409, 'No allocation yet');
    if (round.result.unassigned.length) {
      throw new HttpError(409, `${round.result.unassigned.length} student(s) are still unassigned`);
    }
    round.published = true;
    await store.save(round);
    res.json({ published: true });
  }));

  app.get('/api/rounds/:id/export.csv', wrap(async (req, res) => {
    const round = await load(req);
    if (!round.result) throw new HttpError(409, 'No allocation yet');
    const sBy = new Map(round.students.map((s) => [s.id, s]));
    const lBy = new Map(round.lecturers.map((l) => [l.id, l]));
    const rows = round.result.assignments.map((a) => ({
      student_id: a.studentId,
      student_name: sBy.get(a.studentId).name,
      supervisor_id: a.lecturerId,
      supervisor_name: a.lecturerId ? lBy.get(a.lecturerId).name : '',
      choice_rank: a.rank ?? '',
      locked: a.locked ? 'yes' : '',
    }));
    res.type('text/csv').attachment(`${round.name}-allocation.csv`)
      .send(toCsv(rows, ['student_id', 'student_name', 'supervisor_id', 'supervisor_name', 'choice_rank', 'locked']));
  }));

  // What a student may see: only their own result, only after publishing.
  app.get('/api/rounds/:id/students/:sid/result', wrap(async (req, res) => {
    const round = await load(req);
    if (!round.published) throw new HttpError(403, 'Results have not been published yet');
    const a = round.result.assignments.find((x) => x.studentId === req.params.sid);
    if (!a) throw new HttpError(404, 'Student not found');
    const l = round.lecturers.find((x) => x.id === a.lecturerId);
    res.json({
      supervisor: l ? l.name : null, choiceRank: a.rank, explanation: a.explanation,
    });
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Internal error' : err.message });
  });

  return app;
}

module.exports = { createApp };
