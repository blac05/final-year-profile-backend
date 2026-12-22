// Baselines to compare against. Both ignore topic match and workload balance.

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// First come, first served: students in submission order take their best
// choice that still has space, otherwise the first lecturer with space.
function firstComeFirstServed(input) {
  const left = new Map(input.lecturers.map((l) => [l.id, l.capacity]));
  return input.students.map((s) => {
    let pick = (s.prefs || []).find((id) => left.get(id) > 0);
    if (pick === undefined) pick = input.lecturers.find((l) => left.get(l.id) > 0)?.id;
    if (pick === undefined) return { studentId: s.id, lecturerId: null };
    left.set(pick, left.get(pick) - 1);
    return { studentId: s.id, lecturerId: pick };
  });
}

// Random: each student gets a random lecturer who still has space.
function randomAllocation(input, seed = 1) {
  const rand = mulberry32(seed);
  const left = new Map(input.lecturers.map((l) => [l.id, l.capacity]));
  return input.students.map((s) => {
    const open = input.lecturers.filter((l) => left.get(l.id) > 0);
    if (!open.length) return { studentId: s.id, lecturerId: null };
    const pick = open[Math.floor(rand() * open.length)].id;
    left.set(pick, left.get(pick) - 1);
    return { studentId: s.id, lecturerId: pick };
  });
}

module.exports = { firstComeFirstServed, randomAllocation, mulberry32 };
