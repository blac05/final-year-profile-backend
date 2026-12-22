// TF-IDF cosine similarity between student topic text and lecturer interests.

const STOPWORDS = new Set(
  ('a an and are as at be by for from has have in into is it its of on or that the to ' +
    'using use based system systems application app web project study analysis design ' +
    'development developing build building with we our their this these those via'
  ).split(' ')
);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map((t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t));
}

// Returns { score(studentIndex, lecturerIndex) -> number in [0,1], terms(si, li) -> shared terms }
function buildSimilarity(studentTexts, lecturerTexts) {
  const docs = [...studentTexts, ...lecturerTexts].map(tokenize);
  const df = new Map();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) || 0) + 1);
  const N = docs.length || 1;

  const vec = (tokens) => {
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    const v = new Map();
    let norm = 0;
    for (const [t, c] of tf) {
      const w = c * (Math.log((1 + N) / (1 + df.get(t))) + 1);
      v.set(t, w);
      norm += w * w;
    }
    return { v, norm: Math.sqrt(norm) };
  };

  const sv = studentTexts.map((t) => vec(tokenize(t)));
  const lv = lecturerTexts.map((t) => vec(tokenize(t)));

  const cache = new Map();
  function score(si, li) {
    const key = si * 100000 + li;
    if (cache.has(key)) return cache.get(key);
    const a = sv[si];
    const b = lv[li];
    let s = 0;
    if (a.norm > 0 && b.norm > 0) {
      let dot = 0;
      for (const [t, w] of a.v) if (b.v.has(t)) dot += w * b.v.get(t);
      s = dot / (a.norm * b.norm);
    }
    cache.set(key, s);
    return s;
  }

  function terms(si, li) {
    return [...sv[si].v.keys()].filter((t) => lv[li].v.has(t));
  }

  return { score, terms };
}

module.exports = { tokenize, buildSimilarity };
