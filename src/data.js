// Synthetic data generator. Used for development, tests and evaluation so the
// project never depends on real student records.
// Some lecturers are "popular" (more students rank them first), which is the
// situation that makes manual allocation hard.

const { mulberry32 } = require('./baselines');

const AREAS = {
  ml: ['machine learning', 'neural network', 'prediction', 'classification', 'data mining'],
  web: ['web application', 'javascript', 'frontend', 'api', 'full stack'],
  security: ['cybersecurity', 'encryption', 'authentication', 'network security', 'privacy'],
  mobile: ['android', 'mobile', 'offline sync', 'smartphone', 'ussd'],
  iot: ['iot', 'sensors', 'embedded', 'microcontroller', 'monitoring'],
  data: ['database', 'big data', 'analytics', 'visualization', 'data warehouse'],
  cloud: ['cloud computing', 'devops', 'containers', 'deployment', 'scalability'],
  nlp: ['natural language', 'text mining', 'chatbot', 'translation', 'speech'],
  hci: ['usability', 'user interface', 'accessibility', 'user study', 'interaction'],
  fintech: ['mobile money', 'payments', 'blockchain', 'fraud detection', 'banking'],
};

function pick(rand, arr) {
  return arr[Math.floor(rand() * arr.length)];
}

function generate({ students = 60, lecturers = 12, seed = 1, spare = 1.25 } = {}) {
  const rand = mulberry32(seed);
  const areaKeys = Object.keys(AREAS);

  const lecs = Array.from({ length: lecturers }, (_, i) => {
    const a1 = pick(rand, areaKeys);
    let a2 = pick(rand, areaKeys);
    if (a2 === a1) a2 = areaKeys[(areaKeys.indexOf(a1) + 1) % areaKeys.length];
    return {
      id: `L${i + 1}`,
      name: `Dr. ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? i : ''}`,
      areas: [a1, a2],
      interests: [...AREAS[a1].slice(0, 3), ...AREAS[a2].slice(0, 3)].join(', '),
      capacity: 0,
      popularity: 1 / Math.pow(i + 1, 0.8), // lecturer 1 is much more popular than the last
    };
  });

  // Capacity: enough in total, a little uneven, never below 1.
  const target = Math.ceil((students * spare) / lecturers);
  lecs.forEach((l) => { l.capacity = Math.max(1, target + Math.floor(rand() * 3) - 1); });
  let total = lecs.reduce((a, l) => a + l.capacity, 0);
  for (let i = 0; total < students; i = (i + 1) % lecs.length, total++) lecs[i].capacity++;

  const studs = Array.from({ length: students }, (_, i) => {
    const area = pick(rand, areaKeys);
    const topic = `${pick(rand, AREAS[area])} ${pick(rand, AREAS[area])} for ${pick(rand, ['hospitals', 'schools', 'farmers', 'traders', 'transport', 'banks'])}`;
    // weight = popularity, boosted if the lecturer covers this area
    const weights = lecs.map((l) => l.popularity * (l.areas.includes(area) ? 4 : 1));
    const prefs = [];
    const pool = lecs.map((_, k) => k);
    for (let r = 0; r < Math.min(5, lecturers); r++) {
      const sum = pool.reduce((a, k) => a + weights[k], 0);
      let x = rand() * sum;
      let chosen = pool[pool.length - 1];
      for (const k of pool) { x -= weights[k]; if (x <= 0) { chosen = k; break; } }
      prefs.push(lecs[chosen].id);
      pool.splice(pool.indexOf(chosen), 1);
    }
    return { id: `S${i + 1}`, name: `Student ${i + 1}`, topic, prefs };
  });

  return {
    students: studs,
    lecturers: lecs.map(({ id, name, interests, capacity }) => ({ id, name, interests, capacity })),
  };
}

module.exports = { generate, AREAS };
