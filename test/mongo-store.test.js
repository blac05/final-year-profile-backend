const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../server/app');
const { MongoStore } = require('../server/store');

// Stand-in for a MongoDB collection. Documents are deep-copied on the way in and out,
// like a real database, so the test catches code that relies on shared object references.
function fakeCollection() {
  const docs = new Map();
  return {
    docs,
    find: () => ({ toArray: async () => [...docs.values()].map((d) => structuredClone(d)) }),
    findOne: async ({ _id }) => (docs.has(_id) ? structuredClone(docs.get(_id)) : null),
    replaceOne: async ({ _id }, doc, { upsert } = {}) => {
      if (!docs.has(_id) && !upsert) return { matchedCount: 0 };
      docs.set(_id, structuredClone(doc));
      return { matchedCount: 1 };
    },
  };
}

test('MongoStore round-trips rounds and keeps _id out of the app', async () => {
  const col = fakeCollection();
  const store = new MongoStore(col);
  await store.save({ id: 'r1', name: 'A', students: [1] });
  assert.ok(col.docs.has('r1'));
  const got = await store.get('r1');
  assert.strictEqual(got._id, undefined);
  assert.deepStrictEqual(got, { id: 'r1', name: 'A', students: [1] });
  await store.save({ id: 'r1', name: 'B', students: [] });
  assert.strictEqual((await store.get('r1')).name, 'B');
  assert.strictEqual(col.docs.size, 1, 'saving twice must replace, not duplicate');
  assert.strictEqual(await store.get('missing'), null);
  assert.strictEqual((await store.list()).length, 1);
});

test('the whole API workflow works on top of MongoStore', async () => {
  const col = fakeCollection();
  const app = createApp(new MongoStore(col));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, type = 'application/json') => {
    const res = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': type },
      body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try {
    const id = (await call('POST', '/api/rounds', { name: 'Mongo round' })).json.id;
    await call('POST', `/api/rounds/${id}/demo`, { students: 30, lecturers: 6 });
    const run = await call('POST', `/api/rounds/${id}/run`);
    assert.strictEqual(run.status, 200);
    assert.strictEqual(run.json.unassigned.length, 0);

    const first = run.json.assignments[0];
    const other = (await call('GET', `/api/rounds/${id}`)).json.lecturers.find((l) => l.id !== first.lecturerId).id;
    await call('PUT', `/api/rounds/${id}/constraints`, { locks: [{ studentId: first.studentId, lecturerId: other }] });
    const rep = await call('POST', `/api/rounds/${id}/reallocate`);
    assert.strictEqual(rep.status, 200);
    assert.strictEqual(rep.json.assignments[0].lecturerId, other);

    assert.strictEqual((await call('POST', `/api/rounds/${id}/publish`)).status, 200);
    const list = await call('GET', '/api/rounds');
    assert.deepStrictEqual(list.json.map((r) => [r.name, r.published]), [['Mongo round', true]]);
    assert.strictEqual(col.docs.size, 1);
  } finally { server.close(); }
});
