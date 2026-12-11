// Map format "campnav-map/1" and routing. Coordinates are floor-image pixels; lengths are metres.

export const FORMAT = "campnav-map/1";
export const STAIRS_M = 12; // default walking cost of one staircase between two floors

export function emptyMap(name) {
  return { format: FORMAT, id: uid(), name, buildings: [], floors: [], nodes: [], edges: [], outdoor: null, issues: [] };
}

export function uid(p = "") { return p + Math.random().toString(36).slice(2, 10); }

export function index(map) {
  const node = new Map(map.nodes.map(n => [n.id, n]));
  const floor = new Map(map.floors.map(f => [f.id, f]));
  const adj = new Map(map.nodes.map(n => [n.id, []]));
  for (const e of map.edges) {
    if (e.closed || !node.has(e.a) || !node.has(e.b)) continue;
    const w = edgeLength(e, node, floor);
    adj.get(e.a).push({ to: e.b, w, e });
    adj.get(e.b).push({ to: e.a, w, e });
  }
  return { node, floor, adj };
}

export function edgeLength(e, node, floor) {
  if (e.len != null) return e.len;
  const a = node.get(e.a), b = node.get(e.b);
  if (a.floor !== b.floor) return e.kind === "lift" ? 4 : STAIRS_M;
  const f = floor.get(a.floor);
  return Math.hypot(a.x - b.x, a.y - b.y) * (f?.mpp || 0.05);
}

export function route(map, from, to, opts = {}, idx = index(map)) {
  const dist = new Map([[from, 0]]), prev = new Map(), done = new Set();
  const heap = [[0, from]];
  while (heap.length) {
    let bi = 0; for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i;
    const [d, u] = heap.splice(bi, 1)[0];
    if (done.has(u)) continue; done.add(u);
    if (u === to) break;
    for (const { to: v, w, e } of idx.adj.get(u) || []) {
      if (opts.stepFree && (e.kind === "stairs" || e.steps)) continue;
      const nd = d + w;
      if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, { u, e }); heap.push([nd, v]); }
    }
  }
  if (!dist.has(to)) return null;
  const path = [to], edges = [];
  for (let v = to; v !== from;) { const p = prev.get(v); edges.unshift(p.e); path.unshift(p.u); v = p.u; }
  return { length: dist.get(to), path, edges };
}

export function nodeLabel(n) {
  return [n.ref, n.name].filter(Boolean).join(" ") || ({ toilet: "Toilet", stairs: "Stairs", lift: "Lift", entrance: "Entrance" }[n.type] || "Point");
}

export const SEARCHABLE = new Set(["room", "toilet", "entrance", "lift", "place"]);

export function search(map, q, idx = index(map)) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const n of map.nodes) {
    if (!SEARCHABLE.has(n.type)) continue;
    const f = idx.floor.get(n.floor), b = map.buildings.find(b => b.id === f?.building);
    const hay = [nodeLabel(n), n.alias || "", f?.name || "", b?.name || ""].join(" ").toLowerCase();
    if (words.every(w => hay.includes(w))) out.push(n);
  }
  return out.sort((a, b) => nodeLabel(a).localeCompare(nodeLabel(b), undefined, { numeric: true }));
}

// Connected parts of the walkable graph, for checks.
export function components(map, idx = index(map)) {
  const seen = new Map(); let k = 0;
  for (const n of map.nodes) {
    if (seen.has(n.id)) continue;
    const st = [n.id]; seen.set(n.id, k);
    while (st.length) { const u = st.pop(); for (const { to } of idx.adj.get(u)) if (!seen.has(to)) { seen.set(to, k); st.push(to); } }
    k++;
  }
  return { count: k, of: seen };
}

export function checks(map) {
  const idx = index(map), out = [];
  const comp = components(map, idx);
  const sizes = new Map(); for (const v of comp.of.values()) sizes.set(v, (sizes.get(v) || 0) + 1);
  const main = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const n of map.nodes) {
    if (SEARCHABLE.has(n.type) && comp.of.get(n.id) !== main) out.push({ node: n.id, floor: n.floor, kind: "unreachable", msg: `${nodeLabel(n)} can't be reached from the rest of the map.` });
    if (n.type === "room" && !n.ref && !n.name) out.push({ node: n.id, floor: n.floor, kind: "no-name", msg: "Room with no name or number." });
    if (n.type === "stairs" && !idx.adj.get(n.id).some(x => idx.node.get(x.to).floor !== n.floor)) out.push({ node: n.id, floor: n.floor, kind: "stairs-one-floor", msg: "Stairs not linked to another floor." });
  }
  for (const f of map.floors) if (!f.mpp) out.push({ floor: f.id, kind: "no-scale", msg: `${f.name}: scale not set.` });
  return out;
}
