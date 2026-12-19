// Route -> vertices with distances, and plain-language directions.
import { nodeLabel } from "./map.js";

export function routeLine(map, r, idx) {
  const v = [];
  let d = 0;
  r.path.forEach((id, i) => {
    if (i > 0) d += idx.adj.get(r.path[i - 1]).find(x => x.to === id && x.e === r.edges[i - 1])?.w ?? 0;
    const n = idx.node.get(id);
    v.push({ id, floor: n.floor, x: n.x, y: n.y, d, node: n, edge: i > 0 ? r.edges[i - 1] : null });
  });
  return v;
}

export const bearing = (a, b) => (Math.atan2(b.x - a.x, -(b.y - a.y)) * 180 / Math.PI + 360) % 360;
export const angleDiff = (a, b) => ((b - a + 540) % 360) - 180;

export function transitionText(map, idx, a, b, e) {
  const fa = idx.floor.get(a.floor), fb = idx.floor.get(b.floor);
  const ba = map.buildings.find(x => x.id === fa.building), bb = map.buildings.find(x => x.id === fb.building);
  if (e?.kind === "entrance" || ba?.outdoor || bb?.outdoor) return bb?.outdoor ? `Leave ${ba?.name || "the building"} by the entrance` : `Enter ${bb?.name || "the building"} (${fb.name.toLowerCase()})`;
  if (e?.kind === "lift") return `Take the lift to the ${fb.name.toLowerCase()}`;
  if (ba?.id !== bb?.id) return `Cross into ${bb?.name || "the next building"} (${fb.name.toLowerCase()})`;
  if (e?.kind === "stairs" || a.node.type === "stairs") return `Take the stairs ${fb.level > fa.level ? "up" : "down"} to the ${fb.name.toLowerCase()}`;
  return `Go to the ${fb.name.toLowerCase()}`;
}

// Directions: list of {text, floor, at (vertex index), d (metres from start)}.
// Turns are read off a simplified line so small wiggles of the corridor centre line are ignored.
export function directions(map, idx, v, opts = {}) {
  const minTurn = opts.minTurn ?? 35, minLeg = opts.minLeg ?? 1.5;
  const out = [];
  const start = v[0], end = v[v.length - 1];
  out.push({ text: `Start at ${nodeLabel(start.node)}`, floor: start.floor, at: 0, d: 0 });
  const keep = new Set([0, v.length - 1]);
  for (let i = 0; i < v.length;) {
    let j = i; while (j + 1 < v.length && v[j + 1].floor === v[i].floor) j++;
    const mpp = idx.floor.get(v[i].floor)?.mpp || 0.05;
    for (const k of rdp(v, i, j, 1.0 / mpp)) keep.add(k);
    if (j + 1 < v.length) { keep.add(j); keep.add(j + 1); }
    i = j + 1;
  }
  const ks = [...keep].sort((a, b) => a - b);
  let last = 0;
  for (let t = 1; t < ks.length - 1; t++) {
    const a = v[ks[t - 1]], bi = ks[t], b = v[bi], c = v[ks[t + 1]];
    if (b.floor !== c.floor) {
      const w = walkText(v[last], b), tt = transitionText(map, idx, b, c, v[bi + 1].edge);
      out.push({ text: w ? w + tt[0].toLowerCase() + tt.slice(1) : tt, floor: b.floor, at: bi, d: b.d, kind: "floor" });
      last = bi + 1; continue;
    }
    if (a.floor !== b.floor) continue;
    if (b.d - a.d < minLeg || c.d - b.d < minLeg) continue;
    const ang = angleDiff(bearing(a, b), bearing(b, c));
    if (Math.abs(ang) < minTurn) continue;
    const side = ang > 0 ? "right" : "left";
    out.push({ text: walkText(v[last], b) + (Math.abs(ang) > 150 ? "turn around" : `turn ${Math.abs(ang) > 120 ? "sharp " : Math.abs(ang) < 60 ? "slightly " : ""}${side}`), floor: b.floor, at: bi, d: b.d, kind: "turn", side, angle: ang });
    last = bi;
  }
  out.push({ text: walkText(v[last], end) + `arrive at ${nodeLabel(end.node)}`, floor: end.floor, at: v.length - 1, d: end.d, kind: "end" });
  for (const o of out) o.text = o.text[0].toUpperCase() + o.text.slice(1);
  return out;

  function walkText(from, to) {
    const m = to.d - from.d;
    return m >= 2 ? `walk ${opts.unit ? opts.unit(m) : Math.round(m) + " m"}, then ` : "";
  }
}

function rdp(v, i, j, tol) {
  const keep = [i, j], st = [[i, j]];
  while (st.length) {
    const [a, b] = st.pop();
    const A = v[a], B = v[b], L = Math.hypot(B.x - A.x, B.y - A.y) || 1;
    let best = -1, bd = tol;
    for (let k = a + 1; k < b; k++) { const d = Math.abs((B.x - A.x) * (A.y - v[k].y) - (A.x - v[k].x) * (B.y - A.y)) / L; if (d > bd) { bd = d; best = k; } }
    if (best >= 0) { keep.push(best); st.push([a, best], [best, b]); }
  }
  return keep;
}
