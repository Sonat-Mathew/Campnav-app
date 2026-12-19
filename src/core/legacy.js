// Convert the original Campnav site data (data/graph.json + data/outdoor.json, distances in steps) to campnav-map/1.
import { FORMAT, uid } from "./map.js";
import { fromLegacyGeo } from "./geo.js";

export const LEGACY_STRIDE = 0.7; // metres per step used to turn the measured step counts into metres

const level = id => { const s = id.split("_").pop(); return s === "G" ? 0 : s === "RG" ? -1 : /^\d+$/.test(s) ? +s : 0; };
const ROOM_NO = /^([A-Z]{1,3}\d{3}[A-Z]?)\b\s*(.*)$/i;

export function fromLegacy(graph, outdoor, name = "Campus") {
  const S = LEGACY_STRIDE;
  const m = { format: FORMAT, id: uid(), name, stride: S, buildings: [], floors: [], nodes: [], edges: [], issues: [], legacy: { version: graph.version } };
  const bid = new Map();
  const building = (block, outdoorFlag) => {
    if (!bid.has(block)) { const b = { id: "b_" + block.replace(/\W+/g, "_"), name: /block|outdoor/i.test(block) ? block : `${block} Block` }; if (outdoorFlag) b.outdoor = true; m.buildings.push(b); bid.set(block, b.id); }
    return bid.get(block);
  };
  const floors = [...graph.floors, ...(outdoor ? [outdoor.floor] : [])];
  for (const f of floors) {
    const out = f.id === outdoor?.floor.id;
    m.floors.push({
      id: f.id, building: building(f.block, out), name: f.label || f.name, level: out ? 0 : level(f.id),
      w: f.w, h: f.h, mpp: f.scale * S, est: !!f.est, scaleSource: "Campnav steps", up: f.up ?? null,
      imageFile: f.image, ...(f.geo ? { geo: fromLegacyGeo(f.geo) } : {}),
    });
  }
  const scale = new Map(floors.map(f => [f.id, f.scale]));
  const type = (n, out) => {
    if (n.type === "connector" || (n.type === "passage")) return "passage";
    if (n.type === "lobby") return "place";
    if (n.type === "porch") return "entrance";
    if (out && n.type === "place") return "place";
    return ["room", "toilet", "stairs", "lift", "entrance", "place"].includes(n.type) ? n.type : "passage";
  };
  const nodes = [...graph.nodes, ...(outdoor?.nodes || [])];
  for (const n of nodes) {
    const out = n.floor === outdoor?.floor.id;
    const t = type(n, out);
    const r = { id: n.id, floor: n.floor, x: n.x, y: n.y, type: t };
    if (t !== "passage") {
      const mm = ROOM_NO.exec(n.name || "");
      if (mm && (t === "room" || t === "toilet")) { r.ref = mm[1].toUpperCase(); if (mm[2]) r.name = mm[2]; }
      else if (n.name && !/^(path|passage)$/i.test(n.name)) r.name = n.name;
    } else if (/examination cell/i.test(n.name || "")) r.note = n.name;
    m.nodes.push(r);
  }
  const byId = new Map(m.nodes.map(n => [n.id, n]));
  const edges = [...graph.edges, ...(outdoor?.edges || []), ...(outdoor?.links || []).map(l => ({ ...l, link: 1 }))];
  for (const e of edges) {
    const a = byId.get(e.a), b = byId.get(e.b);
    if (!a || !b) continue;
    const r = { id: uid("e_"), a: e.a, b: e.b };
    if (e.w != null) r.len = +(e.w * S).toFixed(3);
    else if (a.floor !== b.floor) r.len = 0;
    if (a.floor !== b.floor) r.kind = e.link ? "entrance" : (a.type === "stairs" || b.type === "stairs") ? "stairs" : "bridge";
    if (e.st) r.kind = "steps";
    if (e.est) r.est = 1;
    if (e.x) r.guess = 1;
    m.edges.push(r);
  }
  return m;
}
