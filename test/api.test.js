const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../server/app');
const { FileStore } = require('../server/store');
const { parseCsv, toCsv } = require('../server/csv');

const LECTURERS = `id,name,interests,capacity
L1,Dr. Mensah,"machine learning, data mining",2
L2,Dr. Owusu,"web application, javascript",2
L3,Dr. Boateng,"cybersecurity, encryption",1
`;
const STUDENTS = `id,name,topic,prefs
S1,Ama,machine learning for hospitals,L1;L2
S2,Kofi,data mining for banks,L1;L3
S3,Esi,javascript web app for schools,L2;L1
S4,Yaw,network security encryption,L3;L2
S5,Abena,machine learning for farmers,L1;L2
`;

async function start() {
  const app = createApp(new FileStore(null));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, type = 'application/json') => {
    const res = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': type },
      body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = null; }
    return { status: res.status, json, text };
  };
  return { call, close: () => server.close() };
}

test('full coordinator workflow', async () => {
  const { call, close } = await start();
  try {
    const { json: round } = await call('POST', '/api/rounds', { name: 'CS 2026' });
    const id = round.id;

    assert.strictEqual((await call('POST', `/api/rounds/${id}/lecturers`, LECTURERS, 'text/csv')).json.imported, 3);
    assert.strictEqual((await call('POST', `/api/rounds/${id}/students`, STUDENTS, 'text/csv')).json.imported, 5);

    const run = await call('POST', `/api/rounds/${id}/run`);
    assert.strictEqual(run.status, 200);
    assert.strictEqual(run.json.unassigned.length, 0);
    for (const l of run.json.loads) assert.ok(l.load <= l.capacity);
    assert.ok(run.json.assignments.every((a) => a.explanation.summary));

    // lock S1 to L2, block S2 from L1
    const c = await call('PUT', `/api/rounds/${id}/constraints`, {
      locks: [{ studentId: 'S1', lecturerId: 'L2' }],
      blocks: [{ studentId: 'S2', lecturerId: 'L1' }],
    });
    assert.strictEqual(c.status, 200);
    const run2 = await call('POST', `/api/rounds/${id}/run`);
    const byS = Object.fromEntries(run2.json.assignments.map((a) => [a.studentId, a]));
    assert.strictEqual(byS.S1.lecturerId, 'L2');
    assert.notStrictEqual(byS.S2.lecturerId, 'L1');

    // impossible constraints are rejected and not saved
    const bad = await call('PUT', `/api/rounds/${id}/constraints`, {
      locks: [{ studentId: 'S1', lecturerId: 'L3' }, { studentId: 'S2', lecturerId: 'L3' }],
    });
    assert.strictEqual(bad.status, 400);
    assert.match(bad.json.error, /capacity/);
    assert.strictEqual((await call('GET', `/api/rounds/${id}`)).json.locks.length, 1);

    // repair
    const rep = await call('POST', `/api/rounds/${id}/reallocate`);
    assert.strictEqual(rep.status, 200);
    assert.strictEqual(rep.json.moved, 0, 'unchanged input should move nobody');

    // students cannot see anything before publishing
    assert.strictEqual((await call('GET', `/api/rounds/${id}/students/S3/result`)).status, 403);
    assert.strictEqual((await call('POST', `/api/rounds/${id}/publish`)).status, 200);
    const mine = await call('GET', `/api/rounds/${id}/students/S3/result`);
    assert.strictEqual(mine.status, 200);
    assert.ok(mine.json.supervisor);
    assert.strictEqual(mine.json.assignments, undefined, 'must not leak other students');

    const exp = await call('GET', `/api/rounds/${id}/export.csv`);
    assert.strictEqual(exp.status, 200);
    assert.strictEqual(parseCsv(exp.text).length, 5);

    const m = await call('GET', `/api/rounds/${id}/metrics`);
    assert.ok(m.json.optimised.top3Rate >= 0);
  } finally { close(); }
});

test('input errors give clear messages', async () => {
  const { call, close } = await start();
  try {
    const id = (await call('POST', '/api/rounds', { name: 'x' })).json.id;
    assert.strictEqual((await call('POST', '/api/rounds', { name: '  ' })).status, 400);
    assert.strictEqual((await call('GET', '/api/rounds/nope')).status, 404);
    assert.strictEqual((await call('POST', `/api/rounds/${id}/run`)).status, 400);
    assert.strictEqual((await call('POST', `/api/rounds/${id}/reallocate`)).status, 400);
    const badCap = await call('POST', `/api/rounds/${id}/lecturers`, 'id,name,interests,capacity\nL1,A,x,many\n', 'text/csv');
    assert.strictEqual(badCap.status, 400);
    assert.match(badCap.json.error, /capacity/);
    const dup = await call('POST', `/api/rounds/${id}/lecturers`, 'id,name,interests,capacity\nL1,A,x,1\nL1,B,y,1\n', 'text/csv');
    assert.match(dup.json.error, /Duplicate/);
    assert.strictEqual((await call('PUT', `/api/rounds/${id}/weights`, { balance: -1 })).status, 400);
  } finally { close(); }
});

test('sample data endpoint produces a feasible, runnable round', async () => {
  const { call, close } = await start();
  try {
    const id = (await call('POST', '/api/rounds', { name: 'demo' })).json.id;
    assert.strictEqual((await call('POST', `/api/rounds/${id}/demo`, { students: 40, lecturers: 8 })).status, 200);
    const run = await call('POST', `/api/rounds/${id}/run`);
    assert.strictEqual(run.json.unassigned.length, 0);
    // absurd sizes are clamped, not trusted
    const big = await call('POST', `/api/rounds/${id}/demo`, { students: 999999, lecturers: 999999 });
    assert.deepStrictEqual(big.json, { students: 400, lecturers: 40 });
  } finally { close(); }
});

test('publishing is refused while students are unassigned', async () => {
  const { call, close } = await start();
  try {
    const id = (await call('POST', '/api/rounds', { name: 'tight' })).json.id;
    await call('POST', `/api/rounds/${id}/lecturers`, 'id,name,interests,capacity\nL1,A,x,1\n', 'text/csv');
    await call('POST', `/api/rounds/${id}/students`, 'id,name,topic,prefs\nS1,a,x,L1\nS2,b,x,L1\n', 'text/csv');
    await call('POST', `/api/rounds/${id}/run`);
    const p = await call('POST', `/api/rounds/${id}/publish`);
    assert.strictEqual(p.status, 409);
    assert.match(p.json.error, /unassigned/);
  } finally { close(); }
});

test('CORS: only the configured frontend origin is allowed', async () => {
  const app = createApp(new FileStore(null), { corsOrigins: ['https://frontend.example'] });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const url = `http://127.0.0.1:${server.address().port}/api/rounds`;
  try {
    const ok = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'https://frontend.example', 'Access-Control-Request-Method': 'POST' } });
    assert.strictEqual(ok.status, 204);
    assert.strictEqual(ok.headers.get('access-control-allow-origin'), 'https://frontend.example');
    const get = await fetch(url, { headers: { Origin: 'https://frontend.example' } });
    assert.strictEqual(get.headers.get('access-control-allow-origin'), 'https://frontend.example');
    const evil = await fetch(url, { headers: { Origin: 'https://evil.example' } });
    assert.strictEqual(evil.headers.get('access-control-allow-origin'), null);
    const missing = await fetch(url.replace('/rounds', '/nope'));
    assert.strictEqual(missing.status, 404);
  } finally { server.close(); }
});

test('csv handles quotes, CRLF and blocks formula injection on export', () => {
  const rows = parseCsv('id,name\r\n1,"Smith, ""Jo"""\r\n2,Kwame\r\n');
  assert.deepStrictEqual(rows, [{ id: '1', name: 'Smith, "Jo"' }, { id: '2', name: 'Kwame' }]);
  assert.match(toCsv([{ a: '=HYPERLINK("x")' }], ['a']), /'=HYPERLINK/);
});
