// Floor-plan PDF page -> draft floors with rooms, corridors, doors and stairs.
import { lineMask, words, pageSize } from "./pdf.js";
import { labelComponents, dilate, thin, distance, skeletonGraph, simplify } from "./raster.js";

const SC = 2; // raster pixels per PDF point
const CORRIDOR = /^(PASSAGE|CORRIDOR|CORIDOR|LOBBY|VERANDAH|VERANDA|PORCH|FOYER|ENTRANCE|SIT-OUT)$/;
const TOILET = /TOILET|URINAL|W\/C|^WC$|WASH|LADIES|GENTS/;
const NOTE = /^(W\d*|D{1,2}\d?|V\d*|X|CM|WIDE|M2\)?|\(?[\d.]+|\(?[\d.]+M2\)?|\d+X\d+|YOU|ARE|HERE|UP|DN|DOWN)$/;
const LEVELS = { BASEMENT: -1, GROUND: 0, FIRST: 1, SECOND: 2, THIRD: 3, FOURTH: 4, FIFTH: 5, SIXTH: 6, SEVENTH: 7, EIGHTH: 8 };

export function draftPage(mupdf, page, pageIndex = 0, rules = {}) {
  const rx = t => t ? new RegExp(t, "i") : null;
  const corrRx = rx(rules.corridor), roomRx = rx(rules.room), ignoreRx = rx(rules.ignore);
  const isCorr = t => CORRIDOR.test(t) || !!corrRx?.test(t);
  const size = pageSize(page);
  const ink = lineMask(mupdf, page, SC);
  const W = ink.w, H = ink.h;
  const all = words(mupdf, page).map(w => ({ ...w, text: w.text.toUpperCase(), cx: (w.bbox[0] + w.bbox[2]) / 2, cy: (w.bbox[1] + w.bbox[3]) / 2 })).filter(w => !ignoreRx?.test(w.text));
  const lettered = all.some(w => /^[A-Z]{1,3}-?\d{3}[A-Z]?$/.test(w.text));
  const roomNo = roomRx ? t => roomRx.test(t) && !isCorr(t) : t => lettered ? /^[A-Z]{1,3}-?\d{2,4}[A-Z]?$/.test(t) : /^\d{3,4}[A-Z]?$/.test(t);

  const inkLab = labelComponents(dilate(ink, 1), 1);
  const cand = inkLab.comps
    .filter(c => (c.bbox[2] - c.bbox[0]) * (c.bbox[3] - c.bbox[1]) > 5000 * SC * SC)
    .filter(c => (c.bbox[2] - c.bbox[0]) * (c.bbox[3] - c.bbox[1]) < W * H * 0.5);
  const floors = [];
  const fc = cand.filter(c => !cand.some(o => o !== c && o.bbox[0] <= c.bbox[0] && o.bbox[1] <= c.bbox[1] && o.bbox[2] >= c.bbox[2] && o.bbox[3] >= c.bbox[3]));
  for (const c of cand) {
    const others = new Set(fc.filter(o => o !== c).map(o => o.id));
    if (cand.some(o => o !== c && o.bbox[0] <= c.bbox[0] && o.bbox[1] <= c.bbox[1] && o.bbox[2] >= c.bbox[2] && o.bbox[3] >= c.bbox[3])) continue;
    const box = c.bbox.map(v => v / SC);
    const ws = all.filter(w => w.cx >= box[0] && w.cx <= box[2] && w.cy >= box[1] && w.cy <= box[3]);
    if (!ws.some(w => roomNo(w.text) || isCorr(w.text))) continue;
    floors.push(draftFloor({ box, ws, ink, all, W, H, roomNo, isCorr, own: (j) => !others.has(inkLab.labels[j]) }));
  }
  floors.sort((a, b) => b.box[1] - a.box[1]);
  return { page: pageIndex, size, floors };
}

function floorTitle(all, box) {
  let best = null, bd = 1e9;
  for (let i = 1; i < all.length; i++) {
    const w = all[i];
    if (w.text !== "FLOOR") continue;
    const p = all[i - 1];
    if (Math.abs(p.cy - w.cy) > 4) continue;
    const lw = Object.keys(LEVELS).find(k => p.text.replace(/[^A-Z]/g, "").endsWith(k));
    if (!lw || all[i - 2]?.text === "TO") continue;
    const dx = Math.max(box[0] - w.cx, 0, w.cx - box[2]), dy = Math.max(box[1] - w.cy, 0, w.cy - box[3]);
    const d = Math.hypot(dx, dy) - w.size * 2;
    if (d < bd) { bd = d; best = { name: lw[0] + lw.slice(1).toLowerCase() + " floor", level: LEVELS[lw] }; }
  }
  return best;
}

function segment(inkL, outside, r, fw, fh) {
  const inkR = dilate(inkL, r).data;
  const m = new Uint8Array(fw * fh);
  for (let j = 0; j < fw * fh; j++) m[j] = !inkR[j] && !outside[j] ? 1 : 0;
  const { labels, comps } = labelComponents({ w: fw, h: fh, data: m }, 1);
  if (r > 0) { // grow labels back over the free pixels the dilation removed
    let front = [];
    for (let j = 0; j < fw * fh; j++) if (labels[j] >= 0) front.push(j);
    for (let k = 0; k < r + 1 && front.length; k++) {
      const next = [];
      for (const j of front) {
        const x = j % fw;
        for (const q of [x > 0 ? j - 1 : -1, x < fw - 1 ? j + 1 : -1, j - fw, j + fw]) {
          if (q < 0 || q >= fw * fh || labels[q] >= 0 || inkL.data[q] || outside[q]) continue;
          labels[q] = labels[j]; next.push(q);
        }
      }
      front = next;
    }
    for (const c of comps) c.area = 0;
    for (let j = 0; j < fw * fh; j++) if (labels[j] >= 0) comps[labels[j]].area++;
  }
  return { labels, comps };
}

function draftFloor({ box, ws, ink, all, W, H, roomNo, isCorr, own }) {
  const issues = [];
  const pad = 6;
  const px = [Math.max(0, Math.floor(box[0] * SC) - pad), Math.max(0, Math.floor(box[1] * SC) - pad), Math.min(W - 1, Math.ceil(box[2] * SC) + pad), Math.min(H - 1, Math.ceil(box[3] * SC) + pad)];
  const fw = px[2] - px[0] + 1, fh = px[3] - px[1] + 1, N = fw * fh;
  const inkL = { w: fw, h: fh, data: new Uint8Array(N) };
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) { const j = (y + px[1]) * W + x + px[0]; inkL.data[y * fw + x] = ink.data[j] && own(j) ? 1 : 0; }
  const lw = ws.map(w => ({ ...w, x: w.cx * SC - px[0], y: w.cy * SC - px[1] }));

  // Outside: free space reachable from the border once openings narrower than ~2*R are sealed.
  const R = 14;
  const sealed = dilate(inkL, R).data;
  const ext = new Uint8Array(N), st = [];
  for (let x = 0; x < fw; x++) for (const y of [0, fh - 1]) { const j = y * fw + x; if (!sealed[j] && !ext[j]) { ext[j] = 1; st.push(j); } }
  for (let y = 0; y < fh; y++) for (const x of [0, fw - 1]) { const j = y * fw + x; if (!sealed[j] && !ext[j]) { ext[j] = 1; st.push(j); } }
  while (st.length) { const j = st.pop(), x = j % fw; for (const q of [x > 0 ? j - 1 : -1, x < fw - 1 ? j + 1 : -1, j - fw, j + fw]) if (q >= 0 && q < N && !sealed[q] && !ext[q]) { ext[q] = 1; st.push(q); } }
  const outside = dilate({ w: fw, h: fh, data: ext }, R + 1).data;

  // Pick the smallest wall thickening that keeps room names out of the corridors (closes door gaps).
  const wordSpace = (labels, w) => {
    const X = Math.round(w.x), Y = Math.round(w.y);
    for (let r = 0; r <= 5; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = X + dx, y = Y + dy; if (x < 0 || y < 0 || x >= fw || y >= fh) continue;
      const l = labels[y * fw + x]; if (l >= 0) return l;
    }
    return -1;
  };
  const { labels, comps } = segment(inkL, outside, 0, fw, fh);
  const at = lw.map(w => wordSpace(labels, w));
  const corrIds = new Set(lw.map((w, i) => isCorr(w.text) ? at[i] : -1).filter(l => l >= 0));
  const foreign = (w, t) => !isCorr(w.text) && (t || !TOILET.test(w.text)) && !NOTE.test(w.text) && !roomNo(w.text);
  // Rooms whose door gaps open into a corridor share its space: carve them out by thickening walls inside it.
  // Toilets are carved too when a thickening below the largest one separates them; otherwise they stay in the corridor.
  const dil = new Map();
  let closeR = 0;
  for (const K of [...corrIds]) carve: for (const t of [true, false]) {
    const idx = lw.map((w, i) => i).filter(i => at[i] === K);
    if (!idx.some(i => foreign(lw[i], t))) continue;
    const c = comps[K];
    for (const r of [2, 4, 6, 9, 12, 16, 20]) {
      if (!dil.has(r)) dil.set(r, dilate(inkL, r).data);
      const D = dil.get(r);
      const bx0 = c.bbox[0], by0 = c.bbox[1], bw = c.bbox[2] - bx0 + 1, bh = c.bbox[3] - by0 + 1;
      const m = new Uint8Array(bw * bh);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const j = (y + by0) * fw + x + bx0; m[y * bw + x] = labels[j] === K && !D[j] ? 1 : 0; }
      const sub = labelComponents({ w: bw, h: bh, data: m }, 1);
      const pieceOf = i => { const x = Math.round(lw[i].x) - bx0, y = Math.round(lw[i].y) - by0; for (let rr = 0; rr <= r + 3; rr++) for (let dy = -rr; dy <= rr; dy++) for (let dx = -rr; dx <= rr; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= bw || Y >= bh) continue; const l = sub.labels[Y * bw + X]; if (l >= 0) return l; } return -1; };
      const pieces = idx.map(pieceOf);
      const corrPieces = new Set(idx.map((i, k) => isCorr(lw[i].text) ? pieces[k] : -1).filter(l => l >= 0));
      const clash = idx.some((i, k) => foreign(lw[i], t) && corrPieces.has(pieces[k]));
      if (clash && r < 20) continue;
      if (clash && t) break;
      const roomPieces = new Set(idx.map((i, k) => foreign(lw[i], t) && !corrPieces.has(pieces[k]) ? pieces[k] : -1).filter(l => l >= 0));
      const newId = new Map();
      for (const p of roomPieces) { const id = comps.length; comps.push({ id, area: 0, bbox: [1e9, 1e9, -1, -1] }); newId.set(p, id); }
      // Grow pieces back over K, nearest piece wins.
      const own = new Int32Array(bw * bh).fill(-1); let front = [];
      for (let j = 0; j < bw * bh; j++) if (sub.labels[j] >= 0) { own[j] = sub.labels[j]; front.push(j); }
      while (front.length) {
        const next = [];
        for (const j of front) { const x = j % bw; for (const q of [x > 0 ? j - 1 : -1, x < bw - 1 ? j + 1 : -1, j - bw, j + bw]) { if (q < 0 || q >= bw * bh || own[q] >= 0) continue; const Y = (q / bw) | 0, X = q % bw; if (labels[(Y + by0) * fw + X + bx0] !== K) continue; own[q] = own[j]; next.push(q); } }
        front = next;
      }
      for (let j = 0; j < bw * bh; j++) {
        const id = newId.get(own[j]); if (id === undefined) continue;
        const X = j % bw + bx0, Y = ((j / bw) | 0) + by0; labels[Y * fw + X] = id;
        const cc = comps[id]; cc.area++; if (X < cc.bbox[0]) cc.bbox[0] = X; if (Y < cc.bbox[1]) cc.bbox[1] = Y; if (X > cc.bbox[2]) cc.bbox[2] = X; if (Y > cc.bbox[3]) cc.bbox[3] = Y;
      }
      idx.forEach((i, k) => { if (newId.has(pieces[k])) at[i] = newId.get(pieces[k]); });
      closeR = Math.max(closeR, r);
      break carve;
    }
  }
  if (!corrIds.size) issues.push({ kind: "no-corridor", msg: "No corridor found on this floor. Draw one in the editor." });

  const spaces = new Map();
  for (const c of comps) if (c.area >= 12) spaces.set(c.id, { ...c, words: [] });
  lw.forEach((w, i) => { if (at[i] >= 0 && spaces.has(at[i])) spaces.get(at[i]).words.push(w); });

  // Stairs: clusters of thin unlabelled stripes.
  const isStripe = s => { const bw = s.bbox[2] - s.bbox[0] + 1, bh = s.bbox[3] - s.bbox[1] + 1; return !corrIds.has(s.id) && !s.words.length && Math.min(bw, bh) <= 7 * SC && Math.max(bw, bh) >= 3 * Math.min(bw, bh); };
  const stairs = cluster([...spaces.values()].filter(isStripe), 4 * SC).filter(g => g.length >= 5).map(g => {
    const b = [Math.min(...g.map(s => s.bbox[0])), Math.min(...g.map(s => s.bbox[1])), Math.max(...g.map(s => s.bbox[2])), Math.max(...g.map(s => s.bbox[3]))];
    return { bbox: b, cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2 };
  }).filter(s => Math.min(s.bbox[2] - s.bbox[0], s.bbox[3] - s.bbox[1]) >= 6 * SC);
  const stairIds = new Set();
  // Small unlabelled spaces that touch two corridor spaces (steps, thresholds) join the corridor.
  for (const s of spaces.values()) {
    if (corrIds.has(s.id) || s.words.length || s.area > 4000) continue;
    const touch = new Set();
    for (let y = Math.max(0, s.bbox[1] - 4); y <= Math.min(fh - 1, s.bbox[3] + 4); y++) for (let x = Math.max(0, s.bbox[0] - 4); x <= Math.min(fw - 1, s.bbox[2] + 4); x++) { const l = labels[y * fw + x]; if (corrIds.has(l)) touch.add(l); }
    if (touch.size >= 2) corrIds.add(s.id);
  }

  const rooms0 = new Set([...spaces.values()].filter(s => !corrIds.has(s.id) && s.words.some(w => !NOTE.test(w.text))).map(s => s.id));
  // Corridor mask, joining corridor spaces separated by single thin lines.
  const cm = new Uint8Array(N), other = new Uint8Array(N);
  for (let j = 0; j < N; j++) { if (inkL.data[j]) continue; if (corrIds.has(labels[j])) cm[j] = 1; else other[j] = 1; }
  const near = dilate({ w: fw, h: fh, data: cm }, 3).data, nearOther = dilate({ w: fw, h: fh, data: other }, 1).data;
  const joined = new Uint8Array(N);
  for (let j = 0; j < N; j++) joined[j] = cm[j] || (inkL.data[j] && near[j] && !nearOther[j]) ? 1 : 0;
  const jm = { w: fw, h: fh, data: joined };
  const holes = labelComponents(jm, 0);
  for (const h of holes.comps) {
    if (h.bbox[0] === 0 || h.bbox[1] === 0 || h.bbox[2] === fw - 1 || h.bbox[3] === fh - 1) continue;
    if (h.area > 3000 || Math.max(h.bbox[2] - h.bbox[0], h.bbox[3] - h.bbox[1]) > 60) continue;
    let ok = true;
    for (let y = h.bbox[1]; y <= h.bbox[3] && ok; y++) for (let x = h.bbox[0]; x <= h.bbox[2]; x++) { const j = y * fw + x; if (holes.labels[j] === h.id && rooms0.has(labels[j])) { ok = false; break; } }
    if (!ok) continue;
    for (let y = h.bbox[1]; y <= h.bbox[3]; y++) for (let x = h.bbox[0]; x <= h.bbox[2]; x++) { const j = y * fw + x; if (holes.labels[j] === h.id) joined[j] = 1; }
  }
  const dist = distance(jm);

  const sg = skeletonGraph(thin(jm));
  prune(sg, dist, fw);
  const g = { nodes: [], edges: [] };
  const nid = (x, y, type = "passage") => { g.nodes.push({ x, y, type }); return g.nodes.length - 1; };
  const map = new Map();
  for (const e of sg.edges) {
    if (e.dead) continue;
    for (const k of ["a", "b"]) if (!map.has(e[k])) map.set(e[k], nid(sg.nodes[e[k]].x, sg.nodes[e[k]].y));
    const pts = simplify([[sg.nodes[e.a].x, sg.nodes[e.a].y], ...e.path, [sg.nodes[e.b].x, sg.nodes[e.b].y]], 3);
    let prev = map.get(e.a);
    for (let i = 1; i < pts.length - 1; i++) { const n = nid(pts[i][0], pts[i][1]); g.edges.push({ a: prev, b: n }); prev = n; }
    if (prev !== map.get(e.b)) g.edges.push({ a: prev, b: map.get(e.b) });
  }
  const widths = g.nodes.map(n => 2 * dist[Math.round(n.y) * fw + Math.round(n.x)]).filter(v => v > 0 && v < 1e8);
  const corridorWidthPx = median(widths);

  // Rooms: labelled non-corridor spaces. Room numbers printed in a corridor mark the door of the room beside them.
  const rooms = new Map();
  for (const s of spaces.values()) {
    if (corrIds.has(s.id) || !s.words.length) continue;
    const nums = s.words.filter(w => roomNo(w.text));
    const nameWords = s.words.filter(w => !roomNo(w.text) && !NOTE.test(w.text));
    if (!nums.length && !nameWords.length) continue;
    rooms.set(s.id, { space: s, nums: [...new Set(nums.map(w => w.text))], name: phrase(nameWords), marks: nums.map(w => [w.x, w.y]) });
  }
  for (const s of spaces.values()) if (corrIds.has(s.id)) for (const w of s.words.filter(w => roomNo(w.text))) {
    const r = roomBeside([w.x, w.y], rooms, labels, fw, fh);
    if (r) { if (!r.nums.includes(w.text)) r.nums.push(w.text); r.markOut = r.markOut || [w.x, w.y]; }
    else issues.push({ kind: "orphan-number", x: w.x, y: w.y, msg: `${w.text} is printed in a corridor with no room beside it.` });
  }

  for (const r of rooms.values()) {
    const s = r.space;
    const type = /\bLIFT\b/.test(r.name) ? "lift" : r.name && r.name.split(" ").every(t => TOILET.test(t) || /^(&|AND|ROOM|BOYS|GIRLS|STAFF|FACULTY)$/.test(t)) ? "toilet" : "room";
    const centre = [(s.bbox[0] + s.bbox[2]) / 2, (s.bbox[1] + s.bbox[3]) / 2];
    const dm = lw.filter(w => /^D{1,2}\d?$/.test(w.text) && w.x >= s.bbox[0] - 12 && w.x <= s.bbox[2] + 12 && w.y >= s.bbox[1] - 12 && w.y <= s.bbox[3] + 12);
    dm.sort((a, b) => Math.hypot(a.x - centre[0], a.y - centre[1]) - Math.hypot(b.x - centre[0], b.y - centre[1]));
    const target = r.markOut || (dm[0] ? [dm[0].x, dm[0].y] : r.marks[0] || centre);
    const d = doorPoint(s, labels, jm, target, 8 * SC, fw, fh);
    const label = [r.nums.join(" / "), r.name].filter(Boolean).join(" ");
    if (!d) issues.push({ kind: "no-door", x: target[0], y: target[1], msg: `${label || "Unnamed room"} has no corridor beside it. Link it by hand.` });
    const n = nid(d ? d.room[0] : target[0], d ? d.room[1] : target[1], type);
    Object.assign(g.nodes[n], { name: r.name || null, ref: r.nums.join(" / ") || null, area: s.bbox });
    if (d) g.edges.push({ a: n, b: attach(g, d.corr) });
  }
  for (const s of stairs) {
    const n = nid(s.cx, s.cy, "stairs");
    g.nodes[n].area = s.bbox;
    const p = nearestPixel(jm, [s.cx, s.cy], Math.max(60, 1.5 * corridorWidthPx));
    if (p) g.edges.push({ a: n, b: attach(g, p) }); else issues.push({ kind: "stairs-unlinked", x: s.cx, y: s.cy, msg: "Stairs with no corridor nearby. Link them by hand." });
  }
  return { box, px, size: [fw, fh], rasterScale: SC, closeR, title: floorTitle(all, box), corridorWidthPx, graph: g, issues, scaleHints: scaleHints(lw, rooms, corridorWidthPx) };
}

function scaleHints(lw, rooms, cw) {
  const hints = [];
  for (const w of lw) {
    if (!/^\d{2,4}$/.test(w.text)) continue;
    const same = lw.filter(o => o !== w && Math.abs(o.y - w.y) < 6 && o.x > w.x && o.x - w.x < 120);
    if (same.some(o => o.text === "CM") && same.some(o => o.text === "WIDE") && cw) hints.push({ kind: "corridor-width-text", mPerPx: (+w.text / 100) / cw });
  }
  for (const r of rooms.values()) {
    const t = r.space.words.map(w => w.text).join(" ");
    const m = /(\d{3,4})\s*X\s*(\d{3,4})/.exec(t);
    if (!m) continue;
    const bw = r.space.bbox[2] - r.space.bbox[0], bh = r.space.bbox[3] - r.space.bbox[1];
    const a = +m[1] / 100, b = +m[2] / 100;
    hints.push({ kind: "room-size-text", mPerPx: (a / bw + b / bh) / 2 });
  }
  if (cw) hints.push({ kind: "assumed-2.5m-corridor", mPerPx: 2.5 / cw, guess: true });
  return hints;
}

function phrase(ws) {
  return ws.slice().sort((a, b) => (Math.abs(a.y - b.y) < 6 ? a.x - b.x : a.y - b.y)).map(w => w.text).join(" ").replace(/\s+/g, " ").trim();
}

function median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; }

function cluster(items, gap) {
  const groups = [], used = new Set();
  for (const it of items) {
    if (used.has(it)) continue;
    const g = [it]; used.add(it);
    for (let k = 0; k < g.length; k++) for (const o of items) {
      if (used.has(o)) continue;
      const a = g[k].bbox, b = o.bbox;
      if (b[0] - a[2] <= gap && a[0] - b[2] <= gap && b[1] - a[3] <= gap && a[1] - b[3] <= gap) { g.push(o); used.add(o); }
    }
    groups.push(g);
  }
  return groups;
}

// Remove short dead-end branches of the medial axis (corners of wide areas, ends of corridors).
function prune(sg, dist, fw) {
  const dAt = n => { const v = dist[Math.round(sg.nodes[n].y) * fw + Math.round(sg.nodes[n].x)]; return v > 1e8 ? 0 : v; };
  for (let changed = true; changed;) {
    changed = false;
    const deg = new Map();
    for (const e of sg.edges) if (!e.dead) { deg.set(e.a, (deg.get(e.a) || 0) + 1); deg.set(e.b, (deg.get(e.b) || 0) + 1); }
    for (const e of sg.edges) {
      if (e.dead) continue;
      const hub = deg.get(e.a) === 1 ? e.b : deg.get(e.b) === 1 ? e.a : -1;
      if (hub === -1 || deg.get(hub) < 3) continue;
      if (e.len < Math.max(12, 1.7 * dAt(hub))) { e.dead = true; deg.set(hub, deg.get(hub) - 1); changed = true; }
    }
  }
}

function nearestPixel(m, p, maxR) {
  const x0 = Math.round(p[0]), y0 = Math.round(p[1]);
  for (let r = 0; r <= maxR; r++) {
    let best = null, bd = 1e9;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const x = x0 + dx, y = y0 + dy; if (x < 0 || y < 0 || x >= m.w || y >= m.h || !m.data[y * m.w + x]) continue;
      const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = [x, y]; }
    }
    if (best) return best;
  }
  return null;
}

function roomBeside(p, rooms, labels, fw, fh) {
  for (let r = 2; r < 50; r += 1) for (let k = 0; k < 16; k++) {
    const a = k * Math.PI / 8, x = Math.round(p[0] + r * Math.cos(a)), y = Math.round(p[1] + r * Math.sin(a));
    if (x < 0 || y < 0 || x >= fw || y >= fh) continue;
    const room = rooms.get(labels[y * fw + x]);
    if (room) return room;
  }
  return null;
}

function doorPoint(s, labels, jm, target, reach, fw, fh) {
  const x0 = Math.max(0, s.bbox[0] - 1), y0 = Math.max(0, s.bbox[1] - 1), x1 = Math.min(fw - 1, s.bbox[2] + 1), y1 = Math.min(fh - 1, s.bbox[3] + 1);
  let best = null, bd = 1e18;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (labels[y * fw + x] !== s.id) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (labels[(y + dy) * fw + x + dx] === s.id) continue;
      for (let k = 1; k <= reach; k++) {
        const X = x + dx * k, Y = y + dy * k;
        if (X < 0 || Y < 0 || X >= fw || Y >= fh) break;
        if (jm.data[Y * fw + X]) {
          const d = (x - target[0]) ** 2 + (y - target[1]) ** 2 + k * k * 4;
          if (d < bd) { bd = d; best = { room: [x, y], corr: [X, Y] }; }
          break;
        }
        const l = labels[Y * fw + X];
        if (l >= 0 && l !== s.id) break;
      }
    }
  }
  return best;
}

// Connect point p to the nearest corridor segment, splitting it. Returns the node id.
function attach(g, p) {
  let best = null, bd = 1e18;
  g.edges.forEach((e, i) => {
    const A = g.nodes[e.a], B = g.nodes[e.b];
    if (A.type !== "passage" || B.type !== "passage") return;
    const vx = B.x - A.x, vy = B.y - A.y, L2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - A.x) * vx + (p[1] - A.y) * vy) / L2));
    const qx = A.x + t * vx, qy = A.y + t * vy, d = (qx - p[0]) ** 2 + (qy - p[1]) ** 2;
    if (d < bd) { bd = d; best = { i, qx, qy }; }
  });
  if (!best) { g.nodes.push({ x: p[0], y: p[1], type: "passage" }); return g.nodes.length - 1; }
  const e = g.edges[best.i], A = g.nodes[e.a], B = g.nodes[e.b];
  if (Math.hypot(best.qx - A.x, best.qy - A.y) < 4) return e.a;
  if (Math.hypot(best.qx - B.x, best.qy - B.y) < 4) return e.b;
  g.nodes.push({ x: best.qx, y: best.qy, type: "passage" });
  const m = g.nodes.length - 1;
  g.edges.splice(best.i, 1, { a: e.a, b: m }, { a: m, b: e.b });
  return m;
}
