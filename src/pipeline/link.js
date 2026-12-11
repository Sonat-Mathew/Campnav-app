// Link stairs and lifts between two floors of one building.
// The offset between the two floor images is chosen so that stairs and corridors line up best.

export function matchVertical(lower, upper, tol = 30) {
  const A = lower.nodes, B = upper.nodes;
  const corrB = grid(B.filter(n => n.type === "passage"), tol);
  const corrA = A.filter(n => n.type === "passage");
  const vert = t => [A.filter(n => n.type === t), B.filter(n => n.type === t)];
  const cands = [[0, 0]];
  for (const t of ["stairs", "lift"]) { const [a, b] = vert(t); for (const p of a) for (const q of b) cands.push([p.x - q.x, p.y - q.y]); }
  let best = null;
  for (const [dx, dy] of cands) {
    let sm = 0;
    for (const t of ["stairs", "lift"]) { const [a, b] = vert(t); for (const p of a) if (b.some(q => Math.hypot(p.x - q.x - dx, p.y - q.y - dy) < tol)) sm++; }
    let co = 0;
    for (const p of corrA) if (near(corrB, p.x - dx, p.y - dy, tol)) co++;
    const score = sm * 10 + 20 * co / Math.max(1, corrA.length);
    if (!best || score > best.score) best = { score, dx, dy };
  }
  const out = [];
  for (const t of ["stairs", "lift"]) {
    const [a, b] = vert(t), used = new Set();
    for (const p of a) {
      let bq = null, m = tol;
      for (const q of b) { if (used.has(q)) continue; const d = Math.hypot(p.x - q.x - best.dx, p.y - q.y - best.dy); if (d < m) { m = d; bq = q; } }
      if (bq) { used.add(bq); out.push({ a: p.id, b: bq.id, kind: t }); }
    }
  }
  return out;
}

function grid(pts, cell) {
  const g = new Map();
  for (const p of pts) { const k = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`; if (!g.has(k)) g.set(k, []); g.get(k).push(p); }
  g.cell = cell; return g;
}
function near(g, x, y, tol) {
  const cx = Math.floor(x / g.cell), cy = Math.floor(y / g.cell);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of g.get(`${cx + i},${cy + j}`) || []) if (Math.hypot(p.x - x, p.y - y) < tol) return true;
  return false;
}
