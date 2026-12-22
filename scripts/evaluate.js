// Evaluation on synthetic cohorts: quality vs baselines, and stability after a late change.
// Usage: node scripts/evaluate.js [students] [lecturers] [runs]

const { allocate, reallocate, generate, firstComeFirstServed, randomAllocation, metrics } = require('../src');

const students = Number(process.argv[2] || 60);
const lecturers = Number(process.argv[3] || 10);
const runs = Number(process.argv[4] || 50);

const keys = ['top1Rate', 'top3Rate', 'unrankedRate', 'meanRank', 'meanSimilarity', 'loadStdDev', 'maxLoad'];
const acc = { optimised: {}, fcfs: {}, random: {} };
for (const k of Object.keys(acc)) for (const m of keys) acc[k][m] = 0;
let movedRepair = 0, movedScratch = 0, forced = 0, repairCost = 0, scratchCost = 0, feasibleRuns = 0;
const t0 = Date.now();

for (let seed = 1; seed <= runs; seed++) {
  const input = generate({ students, lecturers, seed });
  const opt = allocate(input, { explain: false });
  const sets = {
    optimised: opt.assignments,
    fcfs: firstComeFirstServed(input),
    random: randomAllocation(input, seed),
  };
  for (const [name, a] of Object.entries(sets)) {
    const m = metrics(input, a);
    for (const k of keys) acc[name][k] += m[k];
  }

  // Late change: the busiest lecturer drops out.
  const busiest = opt.loads.reduce((a, b) => (b.load > a.load ? b : a)).lecturerId;
  const changed = { ...input, lecturers: input.lecturers.map((l) => (l.id === busiest ? { ...l, capacity: 0 } : l)) };
  if (changed.lecturers.reduce((a, l) => a + l.capacity, 0) < students) continue;
  feasibleRuns++;
  const lost = opt.assignments.filter((a) => a.lecturerId === busiest).length;
  const repaired = reallocate(changed, opt, { explain: false });
  const scratch = allocate(changed, { explain: false });
  forced += lost;
  movedRepair += repaired.moved;
  movedScratch += scratch.assignments.filter((a, i) => a.lecturerId !== opt.assignments[i].lecturerId).length;
  repairCost += repaired.totalCost;
  scratchCost += allocate(changed, { explain: false }).totalCost;
}

const pct = (x) => (100 * x / runs).toFixed(1) + '%';
const num = (x) => (x / runs).toFixed(2);
console.log(`\n${runs} synthetic cohorts: ${students} students, ${lecturers} lecturers (${Date.now() - t0} ms)\n`);
console.log('Method      Top-1    Top-3    Unranked  MeanRank  TopicMatch  LoadStdDev  MaxLoad');
for (const [name, a] of Object.entries(acc)) {
  console.log(
    name.padEnd(11),
    pct(a.top1Rate).padEnd(8), pct(a.top3Rate).padEnd(8), pct(a.unrankedRate).padEnd(9),
    num(a.meanRank).padEnd(9), pct(a.meanSimilarity).padEnd(11), num(a.loadStdDev).padEnd(11), num(a.maxLoad)
  );
}
const f = feasibleRuns || 1;
console.log(`\nLate change: busiest lecturer drops out (${feasibleRuns} runs)`);
console.log(`  Students who lost their supervisor (must move): ${(forced / f).toFixed(1)} on average`);
console.log(`  Moved by minimal-change repair:                 ${(movedRepair / f).toFixed(1)} on average`);
console.log(`  Moved by solving again from scratch:            ${(movedScratch / f).toFixed(1)} on average`);
