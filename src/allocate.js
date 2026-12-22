// Allocation engine: students -> supervisors as a minimum-cost flow problem.
//
// Input shape
//   students:  [{ id, name?, topic?, prefs: [lecturerId, ...] }]   (prefs best first)
//   lecturers: [{ id, name?, interests?, capacity }]
//   locks:     [{ studentId, lecturerId }]   coordinator forces this pair
//   blocks:    [{ studentId, lecturerId }]   coordinator forbids this pair
//   previous:  { studentId: lecturerId }     earlier allocation (for minimal-change repair)
//
// Cost of a pair  = preference rank cost + topic mismatch + move penalty (if previous differs)
// Cost of a load  = convex: the k-th student of a lecturer costs k * balance weight,
//                   so the solver spreads work instead of overloading popular lecturers.
// All costs are integers (x100) so the result is exact and reproducible.

const { MinCostFlow } = require('./mcmf');
const { buildSimilarity } = require('./similarity');

const SCALE = 100;
const BIG = 10_000_000; // cost of leaving a student unassigned
const DEFAULT_WEIGHTS = { preference: 10, interest: 5, balance: 2, stability: 8 };
const DEFAULT_UNRANKED_RANK = 6;

function buildModel(input, options = {}) {
  const w = { ...DEFAULT_WEIGHTS, ...(options.weights || {}) };
  const unrankedRank = options.unrankedRank ?? DEFAULT_UNRANKED_RANK;
  const students = input.students || [];
  const lecturers = input.lecturers || [];

  const sIdx = new Map(students.map((s, i) => [s.id, i]));
  const lIdx = new Map(lecturers.map((l, i) => [l.id, i]));
  if (sIdx.size !== students.length) throw new Error('Duplicate student id');
  if (lIdx.size !== lecturers.length) throw new Error('Duplicate lecturer id');

  const capacity = lecturers.map((l) => {
    if (!Number.isInteger(l.capacity) || l.capacity < 0) {
      throw new Error(`Lecturer ${l.id} needs a whole-number capacity of 0 or more`);
    }
    return l.capacity;
  });

  const pairKey = (si, li) => `${si}:${li}`;
  const resolve = (p, what) => {
    const si = sIdx.get(p.studentId);
    const li = lIdx.get(p.lecturerId);
    if (si === undefined) throw new Error(`${what}: unknown student ${p.studentId}`);
    if (li === undefined) throw new Error(`${what}: unknown lecturer ${p.lecturerId}`);
    return [si, li];
  };

  const blocked = new Set();
  for (const b of input.blocks || []) blocked.add(pairKey(...resolve(b, 'Block')));

  const locks = new Map();
  for (const l of input.locks || []) {
    const [si, li] = resolve(l, 'Lock');
    if (blocked.has(pairKey(si, li))) {
      throw new Error(`Student ${l.studentId} is both locked to and blocked from ${l.lecturerId}`);
    }
    if (locks.has(si) && locks.get(si) !== li) {
      throw new Error(`Student ${l.studentId} is locked to two lecturers`);
    }
    locks.set(si, li);
  }
  const lockedLoad = new Array(lecturers.length).fill(0);
  for (const li of locks.values()) lockedLoad[li]++;
  lockedLoad.forEach((n, li) => {
    if (n > capacity[li]) {
      throw new Error(`Lecturer ${lecturers[li].id} has ${n} locked students but capacity ${capacity[li]}`);
    }
  });

  const previous = new Map();
  for (const [sid, lid] of Object.entries(input.previous || {})) {
    // object keys are strings; match against string form of ids
    const s = students.findIndex((x) => String(x.id) === sid);
    const l = lecturers.findIndex((x) => x.id === lid || String(x.id) === String(lid));
    if (s >= 0 && l >= 0) previous.set(s, l);
  }

  const rankOf = students.map((s) => {
    const m = new Map();
    let r = 0;
    for (const id of s.prefs || []) {
      const li = lIdx.get(id);
      if (li !== undefined && !m.has(li)) m.set(li, r++);
    }
    return m;
  });

  const sim = buildSimilarity(
    students.map((s) => s.topic),
    lecturers.map((l) => l.interests)
  );

  const edgeCost = (si, li) => {
    const rank = rankOf[si].has(li) ? rankOf[si].get(li) : unrankedRank;
    let c = w.preference * rank + w.interest * (1 - sim.score(si, li));
    if (previous.has(si) && previous.get(si) !== li) c += w.stability;
    return Math.round(c * SCALE);
  };
  const slotCost = (k) => Math.round(w.balance * k * SCALE);

  // Total cost of any complete assignment (array of lecturer index or null per student).
  const evaluate = (assignment) => {
    let total = 0;
    const load = new Array(lecturers.length).fill(0);
    assignment.forEach((li, si) => {
      if (li === null) total += BIG;
      else {
        total += edgeCost(si, li);
        load[li]++;
      }
    });
    load.forEach((n) => {
      for (let k = 1; k <= n; k++) total += slotCost(k);
    });
    return total;
  };

  return {
    students, lecturers, sIdx, lIdx, w, capacity, blocked, locks, lockedLoad,
    previous, rankOf, sim, edgeCost, slotCost, evaluate, pairKey,
  };
}

function solve(model) {
  const { students, lecturers, locks, blocked, capacity, lockedLoad } = model;
  const m = lecturers.length;
  const free = [];
  students.forEach((_, i) => { if (!locks.has(i)) free.push(i); });
  const nf = free.length;

  // nodes: S | free students | lecturers | UNASSIGNED | T
  const S = 0;
  const U = 1 + nf + m;
  const T = U + 1;
  const g = new MinCostFlow(T + 1);

  const studentEdges = free.map((si, k) => {
    g.addEdge(S, 1 + k, 1, 0);
    const list = [];
    for (let li = 0; li < m; li++) {
      if (blocked.has(model.pairKey(si, li))) continue;
      if (capacity[li] - lockedLoad[li] <= 0) continue;
      list.push({ id: g.addEdge(1 + k, 1 + nf + li, 1, model.edgeCost(si, li)), li });
    }
    list.push({ id: g.addEdge(1 + k, U, 1, BIG), li: null });
    return list;
  });

  for (let li = 0; li < m; li++) {
    for (let k = lockedLoad[li] + 1; k <= capacity[li]; k++) {
      g.addEdge(1 + nf + li, T, 1, model.slotCost(k));
    }
  }
  g.addEdge(U, T, nf, 0);
  g.run(S, T, nf);

  const assignment = new Array(students.length).fill(null);
  for (const [si, li] of locks) assignment[si] = li;
  free.forEach((si, k) => {
    for (const e of studentEdges[k]) if (g.flowOn(e.id) > 0) assignment[si] = e.li;
  });
  return assignment;
}

function lecturerName(model, li) {
  const l = model.lecturers[li];
  return l.name || String(l.id);
}

function counterfactual(input, options, model, base, si, li) {
  try {
    const locks = [...(input.locks || []), {
      studentId: model.students[si].id,
      lecturerId: model.lecturers[li].id,
    }];
    const m2 = buildModel({ ...input, locks }, options);
    const alt = solve(m2);
    let displaced = 0;
    alt.forEach((x, j) => { if (j !== si && x !== base[j]) displaced++; });
    return {
      feasible: true,
      displaced,
      deltaCost: (model.evaluate(alt) - model.evaluate(base)) / SCALE,
    };
  } catch (e) {
    return { feasible: false };
  }
}

function explainStudent(input, options, model, assignment, si, loads) {
  const li = assignment[si];
  const student = model.students[si];
  const parts = [];
  const alternatives = [];

  if (model.locks.has(si)) {
    parts.push(`Placed with ${lecturerName(model, li)} by the coordinator.`);
  } else if (li === null) {
    parts.push('Not allocated: no eligible supervisor had spare capacity.');
  } else {
    const rank = model.rankOf[si].get(li);
    parts.push(
      rank === undefined
        ? `Assigned to ${lecturerName(model, li)}, who was not on your ranked list.`
        : `Assigned to ${lecturerName(model, li)}, your choice #${rank + 1}.`
    );
    const sim = model.sim.score(si, li);
    const shared = model.sim.terms(si, li).slice(0, 4);
    parts.push(
      `Topic match ${Math.round(sim * 100)}%` + (shared.length ? ` (shared terms: ${shared.join(', ')}).` : '.')
    );
    if (model.previous.has(si) && model.previous.get(si) !== li) {
      const pl = model.previous.get(si);
      const gone = model.capacity[pl] - model.lockedLoad[pl] <= 0 ||
        model.blocked.has(model.pairKey(si, pl));
      parts.push(
        gone
          ? `Moved from ${lecturerName(model, pl)}, who is no longer available for you.`
          : `Moved from ${lecturerName(model, pl)} to keep the overall allocation balanced.`
      );
    }

    // Why not the better-ranked choices?
    const better = [...model.rankOf[si].entries()]
      .filter(([, r]) => rank === undefined || r < rank)
      .sort((a, b) => a[1] - b[1]);
    const limit = options.counterfactuals ?? 2;
    better.forEach(([alt, r], idx) => {
      let status;
      let statusText;
      if (model.blocked.has(model.pairKey(si, alt))) {
        status = 'blocked';
        statusText = 'blocked by the coordinator';
      } else if (loads[alt] >= model.capacity[alt]) {
        status = 'full';
        statusText = `full (${loads[alt]}/${model.capacity[alt]})`;
      } else {
        status = 'balanced';
        statusText = 'had space, but giving it to you would worsen the overall fit';
      }
      const entry = { lecturerId: model.lecturers[alt].id, rank: r + 1, status, text: '' };
      let text = `Choice #${r + 1} ${lecturerName(model, alt)}: ${statusText}.`;
      if (status !== 'blocked' && idx < limit) {
        const cf = counterfactual(input, options, model, assignment, si, alt);
        if (cf.feasible) {
          entry.displaced = cf.displaced;
          entry.deltaCost = cf.deltaCost;
          text += cf.deltaCost === 0 && cf.displaced === 0
            ? ' Swapping would have been equally good overall.'
            : ` Placing you there would move ${cf.displaced} other student(s) and raise total cost by ${cf.deltaCost.toFixed(1)}.`;
        } else {
          text += ' Not possible with the current locks.';
        }
      }
      entry.text = text;
      alternatives.push(entry);
    });
  }

  return { summary: parts.join(' '), alternatives, studentId: student.id };
}

function allocate(input, options = {}) {
  const model = buildModel(input, options);
  const assignment = solve(model);

  const loads = new Array(model.lecturers.length).fill(0);
  assignment.forEach((li) => { if (li !== null) loads[li]++; });

  let moved = 0;
  const assignments = model.students.map((s, si) => {
    const li = assignment[si];
    const rank = li === null ? null : model.rankOf[si].has(li) ? model.rankOf[si].get(li) + 1 : null;
    if (model.previous.has(si) && model.previous.get(si) !== li) moved++;
    return {
      studentId: s.id,
      lecturerId: li === null ? null : model.lecturers[li].id,
      rank, // 1-based choice number, null if unranked or unassigned
      similarity: li === null ? 0 : model.sim.score(si, li),
      locked: model.locks.has(si),
      explanation: null,
    };
  });

  if (options.explain !== false) {
    assignments.forEach((a, si) => {
      a.explanation = explainStudent(input, options, model, assignment, si, loads);
    });
  }

  return {
    assignments,
    loads: model.lecturers.map((l, li) => ({ lecturerId: l.id, load: loads[li], capacity: model.capacity[li] })),
    unassigned: assignments.filter((a) => a.lecturerId === null).map((a) => a.studentId),
    moved: model.previous.size ? moved : null,
    totalCost: model.evaluate(assignment) / SCALE,
    weights: model.w,
  };
}

// Repair an existing allocation after the input changed (lecturer left, late student, ...).
// Pass the earlier result; students stay put unless moving them is worth the move penalty.
function reallocate(input, previousResult, options = {}) {
  const previous = {};
  for (const a of previousResult.assignments) {
    if (a.lecturerId !== null) previous[a.studentId] = a.lecturerId;
  }
  return allocate({ ...input, previous }, options);
}

module.exports = { allocate, reallocate, buildModel, solve, SCALE, BIG, DEFAULT_WEIGHTS };
