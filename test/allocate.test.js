const test = require('node:test');
const assert = require('node:assert');
const { allocate, reallocate, buildModel, solve, generate, mulberry32, metrics } = require('../src');

const load = (result) => {
  const m = new Map();
  for (const a of result.assignments) if (a.lecturerId) m.set(a.lecturerId, (m.get(a.lecturerId) || 0) + 1);
  return m;
};

// Exhaustive search over every legal assignment, using the SAME cost model as the solver.
function bruteForceMin(input, options) {
  const model = buildModel(input, options);
  const n = model.students.length;
  const m = model.lecturers.length;
  let best = Infinity;
  const cur = new Array(n).fill(null);
  const used = new Array(m).fill(0);
  (function rec(i) {
    if (i === n) { best = Math.min(best, model.evaluate(cur)); return; }
    const options_ = model.locks.has(i) ? [model.locks.get(i)] : [...Array(m).keys(), null];
    for (const li of options_) {
      if (li !== null) {
        if (model.blocked.has(model.pairKey(i, li))) continue;
        if (used[li] >= model.capacity[li]) continue;
        used[li]++;
      }
      cur[i] = li;
      rec(i + 1);
      if (li !== null) used[li]--;
    }
  })(0);
  return best;
}

function smallRandomInput(seed) {
  const rand = mulberry32(seed);
  const m = 2 + Math.floor(rand() * 2); // 2-3 lecturers
  const n = 3 + Math.floor(rand() * 4); // 3-6 students
  const lecturers = Array.from({ length: m }, (_, i) => ({
    id: `L${i}`, interests: ['web api', 'machine learning', 'iot sensors'][i],
    capacity: 1 + Math.floor(rand() * 3),
  }));
  const students = Array.from({ length: n }, (_, i) => {
    const order = lecturers.map((l) => l.id).sort(() => rand() - 0.5);
    return {
      id: `S${i}`,
      topic: ['web api', 'machine learning', 'iot sensors', 'web iot'][Math.floor(rand() * 4)],
      prefs: order.slice(0, 1 + Math.floor(rand() * m)),
    };
  });
  const blocks = rand() < 0.5 ? [{ studentId: 'S0', lecturerId: 'L0' }] : [];
  const locks = rand() < 0.4 ? [{ studentId: 'S1', lecturerId: `L${m - 1}` }] : [];
  return { students, lecturers, blocks, locks };
}

test('matches exhaustive search on 200 random small instances', () => {
  let checked = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const input = smallRandomInput(seed);
    // skip instances where the coordinator's own locks are impossible
    let result;
    try { result = allocate(input, { explain: false }); } catch { continue; }
    const model = buildModel(input);
    const assignment = input.students.map((s) => {
      const a = result.assignments.find((x) => x.studentId === s.id);
      return a.lecturerId === null ? null : model.lIdx.get(a.lecturerId);
    });
    assert.strictEqual(model.evaluate(assignment), bruteForceMin(input), `seed ${seed}`);
    checked++;
  }
  assert.ok(checked > 150, `only ${checked} instances were checked`);
});

test('matches exhaustive search with a previous allocation (stability penalty)', () => {
  for (let seed = 300; seed < 360; seed++) {
    const input = smallRandomInput(seed);
    let first;
    try { first = allocate(input, { explain: false }); } catch { continue; }
    const input2 = { ...input, lecturers: input.lecturers.map((l, i) => (i === 0 ? { ...l, capacity: Math.max(1, l.capacity - 1) } : l)) };
    const previous = {};
    first.assignments.forEach((a) => { if (a.lecturerId) previous[a.studentId] = a.lecturerId; });
    let result;
    try { result = reallocate(input2, first, { explain: false }); } catch { continue; }
    const model = buildModel({ ...input2, previous });
    const assignment = input2.students.map((s) => {
      const a = result.assignments.find((x) => x.studentId === s.id);
      return a.lecturerId === null ? null : model.lIdx.get(a.lecturerId);
    });
    assert.strictEqual(model.evaluate(assignment), bruteForceMin({ ...input2, previous }), `seed ${seed}`);
  }
});

test('never exceeds lecturer capacity', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const input = generate({ students: 80, lecturers: 10, seed });
    const result = allocate(input, { explain: false });
    for (const l of input.lecturers) assert.ok((load(result).get(l.id) || 0) <= l.capacity);
    assert.strictEqual(result.unassigned.length, 0);
  }
});

test('respects blocks and locks', () => {
  const input = generate({ students: 30, lecturers: 6, seed: 7 });
  const first = allocate(input, { explain: false });
  const s0 = first.assignments[0];
  const other = input.lecturers.find((l) => l.id !== s0.lecturerId).id;

  const blocked = allocate({ ...input, blocks: [{ studentId: s0.studentId, lecturerId: s0.lecturerId }] }, { explain: false });
  assert.notStrictEqual(blocked.assignments[0].lecturerId, s0.lecturerId);

  const locked = allocate({ ...input, locks: [{ studentId: s0.studentId, lecturerId: other }] }, { explain: false });
  assert.strictEqual(locked.assignments[0].lecturerId, other);
  assert.strictEqual(locked.assignments[0].locked, true);
  for (const l of input.lecturers) assert.ok((load(locked).get(l.id) || 0) <= l.capacity);
});

test('rejects impossible coordinator constraints', () => {
  const input = {
    students: [{ id: 'a', prefs: ['x'] }, { id: 'b', prefs: ['x'] }],
    lecturers: [{ id: 'x', capacity: 1 }],
  };
  assert.throws(() => allocate({ ...input, locks: [{ studentId: 'a', lecturerId: 'x' }, { studentId: 'b', lecturerId: 'x' }] }), /capacity/);
  assert.throws(() => allocate({ ...input, locks: [{ studentId: 'a', lecturerId: 'x' }], blocks: [{ studentId: 'a', lecturerId: 'x' }] }), /both locked/);
  assert.throws(() => allocate({ ...input, blocks: [{ studentId: 'zzz', lecturerId: 'x' }] }), /unknown student/);
});

test('reports unassigned students when total capacity is too small', () => {
  const result = allocate({
    students: [{ id: 'a', prefs: ['x'] }, { id: 'b', prefs: ['x'] }, { id: 'c', prefs: ['x'] }],
    lecturers: [{ id: 'x', capacity: 2 }],
  });
  assert.strictEqual(result.unassigned.length, 1);
  const flagged = result.assignments.find((a) => a.lecturerId === null);
  assert.match(flagged.explanation.summary, /Not allocated/);
});

test('is deterministic', () => {
  const input = generate({ students: 50, lecturers: 8, seed: 3 });
  const a = allocate(input, { explain: false });
  const b = allocate(input, { explain: false });
  assert.deepStrictEqual(a.assignments, b.assignments);
});

test('balance weight spreads load away from a popular lecturer', () => {
  const students = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, prefs: ['pop', 'b'] }));
  const lecturers = [{ id: 'pop', capacity: 6 }, { id: 'b', capacity: 6 }];
  const flat = allocate({ students, lecturers }, { explain: false, weights: { balance: 0 } });
  const balanced = allocate({ students, lecturers }, { explain: false, weights: { balance: 40 } });
  assert.strictEqual(load(flat).get('pop'), 6);
  assert.ok(load(balanced).get('pop') < 6);
});

test('minimal-change reallocation never moves more students than solving again', () => {
  const input = generate({ students: 60, lecturers: 10, seed: 11 });
  const first = allocate(input, { explain: false });
  const leaving = input.lecturers[2].id;
  const wasWithLeaving = first.assignments.filter((a) => a.lecturerId === leaving).length;

  // lecturer 3 becomes unavailable
  const changed = { ...input, lecturers: input.lecturers.map((l) => (l.id === leaving ? { ...l, capacity: 0 } : l)) };
  const total = changed.lecturers.reduce((a, l) => a + l.capacity, 0);
  assert.ok(total >= input.students.length, 'test data must stay feasible');

  const repaired = reallocate(changed, first, { explain: false });
  const scratch = allocate(changed, { explain: false });
  const movedScratch = scratch.assignments.filter((a, i) => a.lecturerId !== first.assignments[i].lecturerId).length;

  assert.ok(repaired.assignments.every((a) => a.lecturerId !== leaving));
  assert.ok(repaired.moved >= wasWithLeaving, 'everyone who lost their supervisor must move');
  assert.ok(repaired.moved <= movedScratch, `repair moved ${repaired.moved}, scratch ${movedScratch}`);
});

test('explanations are present, accurate and mention counterfactuals', () => {
  const input = generate({ students: 40, lecturers: 6, seed: 5 });
  const result = allocate(input);
  const model = buildModel(input);
  for (const a of result.assignments) {
    assert.ok(a.explanation && a.explanation.summary.length > 0);
    if (a.rank && a.rank > 1) {
      // every better-ranked choice must be accounted for
      assert.strictEqual(a.explanation.alternatives.length, a.rank - 1);
      for (const alt of a.explanation.alternatives) {
        if (alt.status === 'full') {
          const l = result.loads.find((x) => x.lecturerId === alt.lecturerId);
          assert.strictEqual(l.load, l.capacity, 'a lecturer marked full must really be full');
        }
        assert.ok(alt.rank < a.rank);
      }
    }
    if (a.rank === 1) assert.strictEqual(a.explanation.alternatives.length, 0);
  }
  const sample = result.assignments.find((a) => a.rank > 1);
  assert.ok(sample, 'expected at least one student below first choice');
  assert.match(sample.explanation.alternatives.map((x) => x.text).join(' '), /Choice #1/);
  assert.ok(model);
});

test('counterfactual numbers are consistent with re-solving', () => {
  const input = generate({ students: 30, lecturers: 5, seed: 9 });
  const base = allocate(input);
  const a = base.assignments.find((x) => x.rank > 1 && x.explanation.alternatives.some((y) => y.deltaCost !== undefined));
  assert.ok(a);
  const alt = a.explanation.alternatives.find((y) => y.deltaCost !== undefined);
  const forced = allocate({ ...input, locks: [{ studentId: a.studentId, lecturerId: alt.lecturerId }] }, { explain: false });
  assert.ok(Math.abs(forced.totalCost - base.totalCost - alt.deltaCost) < 1e-6);
  assert.ok(alt.deltaCost >= 0, 'the optimum cannot be improved by forcing a pair');
});

test('optimised allocation beats first-come-first-served on total cost', () => {
  const { firstComeFirstServed } = require('../src');
  const input = generate({ students: 60, lecturers: 10, seed: 2 });
  const model = buildModel(input);
  const result = allocate(input, { explain: false });
  const fcfs = firstComeFirstServed(input);
  const fcfsAssign = fcfs.map((a) => (a.lecturerId === null ? null : model.lIdx.get(a.lecturerId)));
  assert.ok(result.totalCost <= model.evaluate(fcfsAssign) / 100);
  assert.ok(metrics(input, result.assignments).top3Rate >= metrics(input, fcfs).top3Rate);
});
