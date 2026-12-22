// Small CSV reader/writer (quoted fields, escaped quotes, CRLF). No dependencies.

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

function toCsv(rows, columns) {
  const esc = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    // stop spreadsheet formula injection when the file is opened in Excel
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n') + '\n';
}

// students.csv: id,name,topic,prefs   (prefs = "L1;L3;L2" or columns pref1..pref5)
function studentsFromCsv(text) {
  return parseCsv(text).map((r, i) => {
    if (!r.id) throw new Error(`Students row ${i + 2}: missing id`);
    let prefs = r.prefs ? r.prefs.split(/[;|]/) : [];
    for (let k = 1; k <= 10; k++) if (r[`pref${k}`]) prefs.push(r[`pref${k}`]);
    prefs = prefs.map((p) => p.trim()).filter(Boolean);
    return { id: r.id, name: r.name || r.id, topic: r.topic || '', prefs };
  });
}

// lecturers.csv: id,name,interests,capacity
function lecturersFromCsv(text) {
  return parseCsv(text).map((r, i) => {
    if (!r.id) throw new Error(`Lecturers row ${i + 2}: missing id`);
    const capacity = Number(r.capacity);
    if (!Number.isInteger(capacity) || capacity < 0) {
      throw new Error(`Lecturers row ${i + 2}: capacity must be a whole number`);
    }
    return { id: r.id, name: r.name || r.id, interests: r.interests || '', capacity };
  });
}

module.exports = { parseCsv, toCsv, studentsFromCsv, lecturersFromCsv };
