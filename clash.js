// Finds dates when two or more people of the same department are on leave together.
(function (root) {
  const DAY = 864e5;
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  function findClashes(leaves, staff, from, to) {
    const person = new Map(staff.map((s) => [s.id, s]));
    const days = new Map(); // "dept|date" -> set of user ids
    for (const l of leaves) {
      const s = person.get(l.userId);
      if (!s) continue;
      const a = l.start > from ? l.start : from, b = l.end < to ? l.end : to;
      for (let t = Date.parse(a); t <= Date.parse(b); t += DAY) {
        const k = s.dept + '|' + iso(t);
        if (!days.has(k)) days.set(k, new Set());
        days.get(k).add(s.id);
      }
    }
    const out = [];
    const rows = [...days].filter(([, ids]) => ids.size > 1).map(([k, ids]) => {
      const i = k.lastIndexOf('|');
      return { dept: k.slice(0, i), date: k.slice(i + 1), names: [...ids].map((id) => person.get(id).name).sort() };
    }).sort((x, y) => x.dept.localeCompare(y.dept) || x.date.localeCompare(y.date));
    for (const r of rows) { // merge consecutive days with the same people
      const p = out[out.length - 1];
      if (p && p.dept === r.dept && p.names.join('\n') === r.names.join('\n') && Date.parse(r.date) - Date.parse(p.end) === DAY) p.end = r.date;
      else out.push({ dept: r.dept, start: r.date, end: r.date, names: r.names });
    }
    return out;
  }
  if (typeof module !== 'undefined') module.exports = findClashes; else root.findClashes = findClashes;
})(this);
