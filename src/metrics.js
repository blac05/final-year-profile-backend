// Quality measures for any allocation: [{ studentId, lecturerId }, ...]

const { buildSimilarity } = require('./similarity');

function metrics(input, assignments) {
  const n = input.students.length;
  const lIdx = new Map(input.lecturers.map((l, i) => [l.id, i]));
  const sim = buildSimilarity(
    input.students.map((s) => s.topic),
    input.lecturers.map((l) => l.interests)
  );
  const by = new Map(assignments.map((a) => [a.studentId, a.lecturerId]));

  const loads = new Map(input.lecturers.map((l) => [l.id, 0]));
  let assigned = 0, top1 = 0, top3 = 0, unranked = 0, rankSum = 0, rankCount = 0, simSum = 0;

  input.students.forEach((s, si) => {
    const lid = by.get(s.id);
    if (lid === null || lid === undefined) return;
    assigned++;
    loads.set(lid, loads.get(lid) + 1);
    simSum += sim.score(si, lIdx.get(lid));
    const r = (s.prefs || []).indexOf(lid);
    if (r < 0) unranked++;
    else {
      rankSum += r + 1;
      rankCount++;
      if (r === 0) top1++;
      if (r < 3) top3++;
    }
  });

  const loadVals = [...loads.values()];
  const mean = loadVals.reduce((a, b) => a + b, 0) / (loadVals.length || 1);
  const variance = loadVals.reduce((a, b) => a + (b - mean) ** 2, 0) / (loadVals.length || 1);
  const overCapacity = input.lecturers.filter((l) => loads.get(l.id) > l.capacity).length;

  return {
    students: n,
    assigned,
    top1Rate: top1 / n,
    top3Rate: top3 / n,
    unrankedRate: unranked / n,
    meanRank: rankCount ? rankSum / rankCount : null,
    meanSimilarity: assigned ? simSum / assigned : 0,
    loadStdDev: Math.sqrt(variance),
    maxLoad: Math.max(0, ...loadVals),
    overCapacity,
  };
}

module.exports = { metrics };
