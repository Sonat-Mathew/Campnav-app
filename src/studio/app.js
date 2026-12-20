import { MapView, el } from "../ui/mapview.js";
import { emptyMap, uid, index, checks, nodeLabel, edgeLength, route } from "../core/map.js";
import { fitGeo, toPx } from "../core/geo.js";
import { simplify } from "../pipeline/raster.js";
import { Gps, gpsProblem } from "../ui/gps.js";
import { StepDetector } from "../ui/steps.js";
import { WifiScanner, wifiAvailable, fingerprint } from "../ui/wifi.js";
import { pickScale } from "../pipeline/index.js";
import { matchVertical } from "../pipeline/link.js";
import * as store from "./store.js";
import { importFiles, droppedFiles } from "./importer.js";
import * as cloud from "../cloud.js";
import { signInDialog, requestAdminDialog } from "../ui/account.js";

const $ = s => document.querySelector(s);
const S = { me: null, mine: [], map: null, floor: null, tool: "select", sel: null, pending: null, urls: new Map(), dismissed: new Set() };
const view = new MapView($("#host"));
const TOOLS = [
  ["select", "Select / move", "Tap a point or line to edit it. Drag points to move them."],
  ["path", "Draw corridor", "Tap to add corridor points; each joins the last. Tap an existing point to join it. Esc to finish."],
  ["room", "Room", "Tap where the room's door is, then name it."],
  ["toilet", "Toilet", "Tap where the toilet door is."],
  ["entrance", "Entrance", "Tap a building entrance."],
  ["stairs", "Stairs", "Tap the stairs. Then use Link to join them to the floor above."],
  ["lift", "Lift", "Tap the lift."],
  ["link", "Link", "Tap two points to join them. Change floor between taps to link stairs, lifts or bridges."],
  ["delete", "Delete", "Tap a point or line to delete it."],
  ["scale", "Set scale", "Tap both ends of something whose real length you know."],
  ["pin", "GPS pin", "Outdoor map: tap a spot you can stand on (a gate, a corner), then give its GPS position. 3 or more pins line the map up with GPS."],
  ["record", "Walk a path (GPS)", "Outdoor map: press Start and walk the path. Points are added as you go and joined to nearby paths."],
  ["measure", "Measure by walking", "Tap the start point, then the end point. Then walk it and count the steps."],
  ["wifi", "WiFi survey", "Android app only. Stand still on a spot, tap it, and wait for the scans. Do this every 5–10 m along corridors. Tap a blue square to delete it."],
];

function toast(msg, ms = 2500) { const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), ms); }
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- persistence ----------
let saveTimer;
function changed(redraw = true) {
  $("#saved").textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => { await store.put("projects", S.map.id, S.map); localStorage.setItem("studio.last", S.map.id); $("#saved").textContent = "Saved on this device"; refreshIssues(); queueCloud(); }, 400);
  if (redraw) render();
}
async function imageUrl(fid) {
  if (S.urls.has(fid)) return S.urls.get(fid);
  const blob = await store.get("images", fid);
  const url = blob ? URL.createObjectURL(blob) : "";
  S.urls.set(fid, url);
  return url;
}
async function listProjects() {
  const ids = await store.keys("projects");
  const sel = $("#projects"); sel.innerHTML = "";
  const linked = new Set();
  for (const id of ids) { const p = await store.get("projects", id); if (p.cloud) linked.add(p.cloud.campusId); sel.add(new Option((p.name || "Untitled campus") + (p.cloud ? " (online)" : ""), id)); }
  const extra = S.mine.filter(c => !linked.has(c.id));
  if (extra.length) { const g = document.createElement("optgroup"); g.label = "Your campuses online"; for (const c of extra) g.appendChild(new Option(c.name, "cloud:" + c.id)); sel.appendChild(g); }
  sel.value = S.map?.id || "";
  $("#deleteCampus").hidden = !S.map?.cloud;
}
async function openProject(id) {
  const p = id && await store.get("projects", id);
  S.map = p || emptyMap("");
  for (const u of S.urls.values()) URL.revokeObjectURL(u);
  S.urls.clear(); S.sel = null; S.pending = null;
  S.floor = S.map.floors[0]?.id || null;
  $("#campusName").value = S.map.name;
  if (!p) await store.put("projects", S.map.id, S.map);
  localStorage.setItem("studio.last", S.map.id);
  await listProjects();
  await showFloor(S.floor, true);
  refreshIssues();
}

// ---------- side panel ----------
function renderSide() {
  const box = $("#buildings"); box.innerHTML = "";
  if (!S.map.buildings.length) box.innerHTML = '<p class="muted">No buildings yet. Add the floor-plan PDFs of a building to start.</p>';
  for (const b of S.map.buildings) {
    const d = document.createElement("div"); d.className = "bld";
    d.innerHTML = `<div class="bld-name"><span>${esc(b.name)}</span><button data-b="${b.id}" class="ren">Edit</button></div>`;
    for (const f of S.map.floors.filter(f => f.building === b.id).sort((a, c) => a.level - c.level)) {
      const btn = document.createElement("button");
      btn.className = "floor" + (f.id === S.floor ? " on" : "");
      btn.textContent = `${f.name}  ·  level ${f.level}`;
      btn.onclick = () => showFloor(f.id, true);
      d.appendChild(btn);
    }
    d.querySelector(".ren").onclick = () => { S.sel = { type: "building", id: b.id }; renderProps(); };
    box.appendChild(d);
  }
}

function allIssues() {
  const list = [];
  for (const i of S.map.issues || []) if (!S.dismissed.has(i.id) && !i.done) list.push({ ...i, src: "draft" });
  for (const c of checks(S.map)) list.push({ ...c, src: "check" });
  return list;
}
function refreshIssues() {
  const list = allIssues();
  $("#issueCount").textContent = list.length ? `(${list.length})` : "";
  const box = $("#issues"); box.innerHTML = "";
  if (!list.length) { box.innerHTML = '<p class="muted">No problems found.</p>'; return; }
  const floorName = id => { const f = S.map.floors.find(f => f.id === id); const b = f && S.map.buildings.find(b => b.id === f.building); return f ? `${b?.name || ""} ${f.name}` : ""; };
  for (const i of list.slice(0, 300)) {
    const d = document.createElement("div"); d.className = "issue";
    d.innerHTML = `<b>${esc(floorName(i.floor))}</b> ${esc(i.msg)}` + (i.src === "draft" ? ' <button class="dis">Done</button>' : "");
    d.onclick = async (e) => {
      if (e.target.classList.contains("dis")) { const o = S.map.issues.find(x => x.id === i.id); if (o) o.done = true; changed(); return; }
      await showFloor(i.floor);
      const n = i.node && S.map.nodes.find(n => n.id === i.node);
      const x = n ? n.x : i.x, y = n ? n.y : i.y;
      if (x != null) view.centerOn(x, y, Math.max(view.t.k, 1));
      if (n) { S.sel = { type: "node", id: n.id }; renderProps(); }
      S.flash = x != null ? [x, y] : null; render();
    };
    box.appendChild(d);
  }
}

// ---------- tools ----------
function renderTools() {
  const box = $("#tools"); box.innerHTML = "";
  for (const [id, name] of TOOLS) {
    const b = document.createElement("button"); b.textContent = name; b.className = S.tool === id ? "on" : "";
    b.onclick = () => setTool(id); box.appendChild(b);
  }
  const fit = document.createElement("button"); fit.textContent = "Fit"; fit.onclick = () => view.fit(); box.appendChild(fit);
  hint();
}
function setTool(id) { if (S.rec?.on && id !== "record") stopRecord(false); if (S.scan) finishScan(); S.tool = id; S.pending = null; renderTools(); render(); surveyPanel(); }
function hint(msg) { $("#hint").textContent = msg || TOOLS.find(t => t[0] === S.tool)?.[2] || ""; }

// ---------- drawing ----------
async function showFloor(fid, fit) {
  S.floor = fid;
  const f = S.map.floors.find(f => f.id === fid);
  if (!f) { view.setImage("", 1, 1); render(); renderSide(); return; }
  view.setImage(await imageUrl(fid), f.w, f.h);
  if (fit) view.fit();
  render(); renderSide();
}

function render() {
  const L = view.layers;
  for (const k in L) L[k].innerHTML = "";
  const f = S.map.floors.find(f => f.id === S.floor);
  if (!f) { renderProps(); return; }
  const nodes = new Map(S.map.nodes.map(n => [n.id, n]));
  const here = S.map.nodes.filter(n => n.floor === f.id);
  const linked = new Set();
  for (const e of S.map.edges) {
    const a = nodes.get(e.a), b = nodes.get(e.b); if (!a || !b) continue;
    if (a.floor !== b.floor) { if (a.floor === f.id) linked.add(a.id); if (b.floor === f.id) linked.add(b.id); continue; }
    if (a.floor !== f.id) continue;
    const cls = (e.closed ? "closed " : "") + (S.sel?.type === "edge" && S.sel.id === e.id ? "sel" : "");
    el("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: cls }, L.edges);
    const hit = el("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: "hit", "data-e": e.id }, L.edges);
  }
  for (const n of here) {
    const r = n.type === "passage" ? 3 : 6;
    const c = el("circle", { cx: n.x, cy: n.y, r, class: `${n.type}${linked.has(n.id) ? " linked" : ""}${S.sel?.type === "node" && S.sel.id === n.id ? " sel" : ""}`, "data-n": n.id }, L.nodes);
    c.style.r = `calc(${r}px / var(--k))`;
    if (n.type !== "passage" && (n.ref || n.name)) { const t = el("text", { x: n.x + 8 / view.t.k, y: n.y - 6 / view.t.k }, L.nodes); t.textContent = n.ref || n.name; }
  }
  for (const i of allIssues()) if (i.floor === f.id && i.x != null) { const s = 9; el("rect", { x: i.x - s, y: i.y - s, width: 2 * s, height: 2 * s }, L.overlay); }
  if (S.pending?.from) { const a = nodes.get(S.pending.from); if (a && a.floor === f.id && S.pending.cursor) el("line", { x1: a.x, y1: a.y, x2: S.pending.cursor[0], y2: S.pending.cursor[1] }, L.overlay); }
  if (S.pending?.p1) el("circle", { cx: S.pending.p1[0], cy: S.pending.p1[1], r: 5, fill: "#1f5eff" }, L.overlay);
  for (const p of f.pins || []) {
    const g = el("g", { class: "gpin" }, L.overlay);
    el("circle", { cx: p.x, cy: p.y, r: 7, class: p.err > 10 ? "bad" : "" }, g).style.r = "calc(7px / var(--k))";
    if (p.err != null) { const t = el("text", { x: p.x + 9 / view.t.k, y: p.y + 4 / view.t.k }, g); t.textContent = `${p.err.toFixed(1)} m`; }
  }
  if (S.rec?.pts.length) el("polyline", { points: S.rec.pts.map(q => q.join(",")).join(" "), class: "rec" }, L.overlay);
  if (S.rec?.dot && f.geo) { const [x, y] = toPx(f.geo, S.rec.dot.lat, S.rec.dot.lon); el("circle", { cx: x, cy: y, r: S.rec.dot.acc / (f.mpp || 1), class: "acc" }, L.overlay); el("circle", { cx: x, cy: y, r: 6, class: "me" }, L.overlay).style.r = "calc(6px / var(--k))"; }
  for (const w of S.map.wifi || []) if (w.floor === f.id) { const s = 5 / view.t.k; el("rect", { x: w.x - s, y: w.y - s, width: 2 * s, height: 2 * s, class: "wifi" }, L.overlay); }
  if (S.meas?.r) for (const e of S.meas.r.edges) { const a = nodes.get(e.a), b = nodes.get(e.b); if (a.floor === f.id && b.floor === f.id) el("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: "meas" }, L.overlay); }
  if (S.flash) el("circle", { cx: S.flash[0], cy: S.flash[1], r: 22, fill: "none", stroke: "#e6007e", "stroke-width": 4 }, L.overlay);
  renderProps();
}
view.onViewChange = () => { if (!S._raf) S._raf = requestAnimationFrame(() => { S._raf = 0; for (const t of view.layers.nodes.querySelectorAll("text")) { /* sizes follow --k */ } }); };

// ---------- hit testing ----------
function nodeAt(p, floor = S.floor, px = 12) {
  const tol = px / view.t.k; let best = null, bd = tol;
  for (const n of S.map.nodes) { if (n.floor !== floor) continue; const d = Math.hypot(n.x - p[0], n.y - p[1]); if (d < bd) { bd = d; best = n; } }
  return best;
}
function edgeAt(p, px = 8) {
  const tol = px / view.t.k, nodes = new Map(S.map.nodes.map(n => [n.id, n]));
  let best = null, bd = tol, bt = 0;
  for (const e of S.map.edges) {
    const a = nodes.get(e.a), b = nodes.get(e.b); if (!a || !b || a.floor !== S.floor || b.floor !== S.floor) continue;
    const vx = b.x - a.x, vy = b.y - a.y, L2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a.x) * vx + (p[1] - a.y) * vy) / L2));
    const d = Math.hypot(a.x + t * vx - p[0], a.y + t * vy - p[1]);
    if (d < bd) { bd = d; best = e; bt = t; }
  }
  return best && { e: best, t: bt };
}
function addNode(p, type, extra = {}) {
  const n = { id: uid("n_"), floor: S.floor, x: +p[0].toFixed(1), y: +p[1].toFixed(1), type, ...extra };
  S.map.nodes.push(n); return n;
}
function addEdge(a, b, extra = {}) {
  if (a === b || S.map.edges.some(e => (e.a === a && e.b === b) || (e.a === b && e.b === a))) return null;
  const e = { id: uid("e_"), a, b, ...extra }; S.map.edges.push(e); return e;
}
function splitEdge(hit) {
  const { e, t } = hit, a = S.map.nodes.find(n => n.id === e.a), b = S.map.nodes.find(n => n.id === e.b);
  const n = addNode([a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)], "passage");
  S.map.edges = S.map.edges.filter(x => x !== e);
  addEdge(a.id, n.id, e.closed ? { closed: true } : {}); addEdge(n.id, b.id, e.closed ? { closed: true } : {});
  return n;
}
function deleteNode(id) { S.map.nodes = S.map.nodes.filter(n => n.id !== id); S.map.edges = S.map.edges.filter(e => e.a !== id && e.b !== id); }
// Point on the corridor network to join a new room/stairs to.
function nearestCorridor(p) {
  const hit = edgeAt(p, 80);
  if (hit) { const a = S.map.nodes.find(n => n.id === hit.e.a), b = S.map.nodes.find(n => n.id === hit.e.b); if (a.type === "passage" && b.type === "passage") return hit.t < 0.05 ? a : hit.t > 0.95 ? b : splitEdge(hit); }
  return nodeAt(p, S.floor, 80);
}

view.onDragStart = (e, p) => {
  if (S.tool !== "select") return null;
  const n = nodeAt(p); if (!n) return null;
  S.sel = { type: "node", id: n.id };
  const start = [n.x, n.y];
  return {
    move(q) { n.x = +q[0].toFixed(1); n.y = +q[1].toFixed(1); render(); },
    end(q, moved) { if (moved) changed(); else { n.x = start[0]; n.y = start[1]; render(); } },
  };
};
view.svg.addEventListener("pointermove", e => { if (S.pending?.from) { S.pending.cursor = view.toMap(e.clientX, e.clientY); render(); } });

view.onTap = (p) => {
  S.flash = null;
  if (!S.floor) return;
  const n = nodeAt(p);
  switch (S.tool) {
    case "select": {
      if (n) S.sel = { type: "node", id: n.id };
      else { const h = edgeAt(p); S.sel = h ? { type: "edge", id: h.e.id } : null; }
      render(); $("#props").classList.toggle("open", !!S.sel); break;
    }
    case "path": {
      let m = n;
      if (!m) { const h = edgeAt(p); m = h ? splitEdge(h) : addNode(p, "passage"); }
      if (S.pending?.from) addEdge(S.pending.from, m.id);
      S.pending = { from: m.id }; changed(); break;
    }
    case "room": case "toilet": case "entrance": case "stairs": case "lift": {
      const m = addNode(p, S.tool);
      const c = nearestCorridor(p);
      if (c && c.id !== m.id) addEdge(m.id, c.id);
      S.sel = { type: "node", id: m.id }; changed();
      $("#props").classList.add("open");
      setTimeout(() => $("#props input")?.focus(), 0);
      break;
    }
    case "link": {
      if (!n) { hint("Tap a point, not empty space."); return; }
      if (!S.pending?.from) { S.pending = { from: n.id }; hint("Now tap the other end. You can switch floor first."); render(); return; }
      const a = S.map.nodes.find(x => x.id === S.pending.from);
      const outdoorFloor = fid => S.map.buildings.find(b => b.id === S.map.floors.find(f => f.id === fid)?.building)?.outdoor;
      const kind = a.floor === n.floor ? undefined : (outdoorFloor(a.floor) || outdoorFloor(n.floor)) ? "entrance" : (a.type === "lift" || n.type === "lift") ? "lift" : (a.type === "stairs" || n.type === "stairs") ? "stairs" : "bridge";
      const e = addEdge(a.id, n.id, kind ? { kind } : {});
      S.pending = null; S.sel = e ? { type: "edge", id: e.id } : null; hint(); changed(); break;
    }
    case "delete": {
      if (n) { deleteNode(n.id); changed(); break; }
      const h = edgeAt(p); if (h) { S.map.edges = S.map.edges.filter(e => e !== h.e); changed(); }
      break;
    }
    case "pin": {
      const f = curFloor();
      if (!isOutdoor(f)) { hint("GPS pins go on the outdoor map. Add one with \"Add outdoor map\"."); return; }
      const tol = 12 / view.t.k, old = (f.pins || []).find(q => Math.hypot(q.x - p[0], q.y - p[1]) < tol);
      pinDialog(f, old || { id: uid("p_"), x: +p[0].toFixed(1), y: +p[1].toFixed(1) }, !old);
      break;
    }
    case "wifi": {
      const tol = 10 / view.t.k, old = (S.map.wifi || []).find(w => w.floor === S.floor && Math.hypot(w.x - p[0], w.y - p[1]) < tol);
      if (old) { if (confirm("Delete this WiFi point?")) { S.map.wifi = S.map.wifi.filter(w => w !== old); changed(); } return; }
      if (!wifiAvailable()) { hint("WiFi scans only work in the Campnav Android app."); return; }
      if (S.scan) return;
      const at = n ? [n.x, n.y] : p;
      S.scan = { floor: S.floor, x: +at[0].toFixed(1), y: +at[1].toFixed(1), scans: [], t0: Date.now() };
      S.scan.sc = new WifiScanner(r => { if (!S.scan || !r.length) return; S.scan.scans.push(r); surveyPanel(); if (S.scan.scans.length >= 3) finishScan(); });
      if (!S.scan.sc.start()) { S.scan = null; hint("Allow location for Campnav (Android needs it for WiFi scans), then tap again."); return; }
      S.scan.tm = setTimeout(finishScan, 20000); surveyPanel(); break;
    }
    case "measure": {
      if (!n) { hint("Tap a point on the map's paths."); return; }
      if (!S.meas?.a || S.meas.r) { S.meas = { a: n.id }; hint("Now tap the end point. You can change floor first."); render(); return; }
      const r = route(S.map, S.meas.a, n.id);
      if (!r) { S.meas = null; hint("Those two points aren't joined."); render(); return; }
      S.meas.b = n.id; S.meas.r = r; render(); surveyPanel(); break;
    }
    case "scale": {
      if (!S.pending?.p1) { S.pending = { p1: p }; hint("Now tap the other end."); render(); return; }
      const d = Math.hypot(p[0] - S.pending.p1[0], p[1] - S.pending.p1[1]);
      S.pending = null; hint(); render();
      const m = parseFloat(prompt("Real length between the two points, in metres:", ""));
      if (!(m > 0) || !d) return;
      const f = S.map.floors.find(f => f.id === S.floor);
      const all = confirm(`Use this scale for every floor of this building that came from the same PDF?`);
      for (const g of S.map.floors) if (g === f || (all && g.building === f.building && g.source?.file === f.source?.file)) { g.mpp = m / d; g.est = false; g.scaleSource = "measured"; }
      toast(`Scale set: ${(m / d * 100).toFixed(2)} cm per pixel`); changed(); break;
    }
  }
};
document.addEventListener("keydown", e => {
  if (e.target.matches("input, select, textarea")) return;
  if (e.key === "Escape") { S.pending = null; hint(); render(); }
  if ((e.key === "Delete" || e.key === "Backspace") && S.sel) { removeSelected(); }
});
function removeSelected() {
  if (S.sel?.type === "node") deleteNode(S.sel.id);
  if (S.sel?.type === "edge") S.map.edges = S.map.edges.filter(e => e.id !== S.sel.id);
  S.sel = null; changed();
}

// ---------- properties ----------
function field(label, value, on, type = "text") {
  const w = document.createElement("div");
  w.innerHTML = `<label class="f">${esc(label)}</label><input type="${type}" value="${esc(value ?? "")}">`;
  w.querySelector("input").onchange = ev => on(ev.target.value);
  return w;
}
function selectField(label, value, options, on) {
  const w = document.createElement("div");
  w.innerHTML = `<label class="f">${esc(label)}</label><select>${options.map(([v, t]) => `<option value="${v}" ${v === value ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
  w.querySelector("select").onchange = ev => on(ev.target.value);
  return w;
}
function renderProps() {
  const P = $("#props"); P.innerHTML = "";
  const f = S.map.floors.find(f => f.id === S.floor);
  const sel = S.sel;
  if (sel?.type === "node") {
    const n = S.map.nodes.find(n => n.id === sel.id); if (!n) { S.sel = null; return renderProps(); }
    P.innerHTML = "<h2>Point</h2>";
    P.append(selectField("Type", n.type, [["passage", "Corridor point"], ["room", "Room"], ["toilet", "Toilet"], ["entrance", "Entrance"], ["stairs", "Stairs"], ["lift", "Lift"], ["place", "Other place"]], v => { n.type = v; changed(); }));
    if (n.type !== "passage") {
      P.append(field("Number", n.ref, v => { n.ref = v.trim() || null; changed(); }));
      P.append(field("Name", n.name, v => { n.name = v.trim() || null; changed(); }));
      P.append(field("Other names for search", n.alias, v => { n.alias = v.trim() || null; changed(); }));
    }
    const links = S.map.edges.filter(e => e.a === n.id || e.b === n.id).map(e => S.map.nodes.find(m => m.id === (e.a === n.id ? e.b : e.a))).filter(m => m && m.floor !== n.floor);
    if (links.length) { const p = document.createElement("p"); p.className = "muted"; p.textContent = "Linked to: " + links.map(m => floorLabel(m.floor)).join(", "); P.append(p); }
    const row = document.createElement("div"); row.className = "row";
    row.innerHTML = '<button class="danger">Delete point</button>';
    row.querySelector("button").onclick = removeSelected; P.append(row);
    return;
  }
  if (sel?.type === "edge") {
    const e = S.map.edges.find(e => e.id === sel.id); if (!e) { S.sel = null; return renderProps(); }
    const idx = index(S.map);
    P.innerHTML = `<h2>Link</h2><p class="muted">${esc(describe(e.a))} ↔ ${esc(describe(e.b))}</p>`;
    P.append(selectField("Kind", e.kind || "walk", [["walk", "Walkway"], ["stairs", "Stairs"], ["lift", "Lift"], ["bridge", "Bridge / passage between blocks"], ["steps", "Walkway with steps"]], v => { if (v === "walk") delete e.kind; else e.kind = v; changed(); }));
    P.append(field(`Length in metres (blank = from map: ${edgeLength({ ...e, len: null }, idx.node, idx.floor).toFixed(1)} m)`, e.len, v => { const x = parseFloat(v); if (x >= 0) e.len = x; else delete e.len; changed(); }, "number"));
    const c = document.createElement("label"); c.className = "row"; c.innerHTML = `<input type="checkbox" ${e.closed ? "checked" : ""}> Closed (no routing through here)`;
    c.querySelector("input").onchange = ev => { if (ev.target.checked) e.closed = true; else delete e.closed; changed(); };
    P.append(c);
    const row = document.createElement("div"); row.className = "row"; row.innerHTML = '<button class="danger">Delete link</button>';
    row.querySelector("button").onclick = removeSelected; P.append(row);
    return;
  }
  if (sel?.type === "building") {
    const b = S.map.buildings.find(b => b.id === sel.id);
    P.innerHTML = "<h2>Building</h2>";
    P.append(field("Name", b.name, v => { b.name = v.trim() || b.name; changed(); }));
    const row = document.createElement("div"); row.className = "row";
    row.innerHTML = '<button id="relink">Re-link stairs between floors</button><button class="danger" id="delB">Delete building</button>';
    row.querySelector("#relink").onclick = () => { const n = autoLink(b.id); toast(`${n} stairs/lift links added`); changed(); };
    row.querySelector("#delB").onclick = () => {
      if (!confirm(`Delete ${b.name} and all its floors?`)) return;
      const fl = new Set(S.map.floors.filter(f => f.building === b.id).map(f => f.id));
      S.map.floors = S.map.floors.filter(f => !fl.has(f.id));
      const dead = new Set(S.map.nodes.filter(n => fl.has(n.floor)).map(n => n.id));
      S.map.nodes = S.map.nodes.filter(n => !dead.has(n.id));
      S.map.edges = S.map.edges.filter(e => !dead.has(e.a) && !dead.has(e.b));
      S.map.buildings = S.map.buildings.filter(x => x !== b);
      S.map.issues = (S.map.issues || []).filter(i => !fl.has(i.floor));
      for (const id of fl) store.del("images", id);
      S.sel = null; showFloor(S.map.floors[0]?.id, true); changed();
    };
    P.append(row);
    return;
  }
  if (f) {
    P.innerHTML = "<h2>Floor</h2>";
    P.append(field("Name", f.name, v => { f.name = v.trim() || f.name; changed(); renderSide(); }));
    P.append(field("Level (0 = ground, 1 = first…)", f.level, v => { f.level = parseInt(v) || 0; changed(); renderSide(); }, "number"));
    const p = document.createElement("p"); p.className = "muted";
    p.textContent = f.mpp ? `Scale: ${(f.mpp * 100).toFixed(2)} cm per pixel (${f.est ? "estimated, " : ""}${f.scaleSource || ""}). Floor is about ${(f.w * f.mpp).toFixed(0)} × ${(f.h * f.mpp).toFixed(0)} m.` : "Scale not set.";
    P.append(p);
    if (isOutdoor(f)) {
      const g = document.createElement("p"); g.className = "muted";
      const errs = (f.pins || []).map(q => q.err).filter(x => x != null).sort((a, b) => a - b);
      g.textContent = errs.length ? `Lined up with GPS from ${errs.length} pins. Typical error ${errs[errs.length >> 1].toFixed(1)} m, worst ${errs[errs.length - 1].toFixed(1)} m. A pin over 10 m off is red: check where it was placed.`
        : f.geo ? "Lined up with GPS from imported data. Adding 3 or more pins replaces it." : `Not lined up with GPS yet: ${(f.pins || []).length} of 3 pins placed. Use the GPS pin tool.`;
      P.append(g);
    }
    const row = document.createElement("div"); row.className = "row";
    row.innerHTML = '<button id="measure">Set scale by measuring</button><button class="danger" id="delF">Delete floor</button>';
    row.querySelector("#measure").onclick = () => setTool("scale");
    row.querySelector("#delF").onclick = () => {
      if (!confirm(`Delete ${f.name}?`)) return;
      const dead = new Set(S.map.nodes.filter(n => n.floor === f.id).map(n => n.id));
      S.map.nodes = S.map.nodes.filter(n => !dead.has(n.id)); S.map.edges = S.map.edges.filter(e => !dead.has(e.a) && !dead.has(e.b));
      S.map.floors = S.map.floors.filter(x => x !== f); S.map.issues = (S.map.issues || []).filter(i => i.floor !== f.id);
      store.del("images", f.id); showFloor(S.map.floors[0]?.id, true); changed();
    };
    P.append(row);
    const s = document.createElement("p"); s.className = "muted";
    const here = S.map.nodes.filter(n => n.floor === f.id);
    s.textContent = `${here.filter(n => n.type === "room").length} rooms, ${here.filter(n => n.type === "stairs").length} stairs, ${here.length} points.`;
    P.append(s);
  }
}
function floorLabel(fid) { const f = S.map.floors.find(f => f.id === fid); const b = f && S.map.buildings.find(b => b.id === f.building); return f ? `${b?.name || ""} ${f.name}` : "?"; }
function describe(nid) { const n = S.map.nodes.find(n => n.id === nid); return n ? `${n.type === "passage" ? "corridor" : nodeLabel(n)} (${floorLabel(n.floor)})` : "?"; }

// ---------- outdoor map and surveys ----------
const curFloor = () => S.map.floors.find(f => f.id === S.floor);
const isOutdoor = f => !!f && !!S.map.buildings.find(b => b.id === f.building)?.outdoor;
$("#addOutdoor").onclick = () => {
  if (S.map.buildings.some(b => b.outdoor)) return toast("This campus already has an outdoor map. Delete the Outdoors building first to replace it.", 4000);
  $("#outdoorInput").click();
};
$("#outdoorInput").onchange = async ev => {
  const file = ev.target.files[0]; ev.target.value = ""; if (!file) return;
  try {
    let blob = file;
    if (/pdf/i.test(file.type) || /\.pdf$/i.test(file.name)) blob = new Blob([await runWorker(file, 4000)], { type: "image/png" });
    let bmp = await createImageBitmap(blob);
    if (Math.max(bmp.width, bmp.height) > 4096 || !/^image\/(png|jpeg|webp)$/.test(blob.type)) {
      const k = Math.min(1, 4096 / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas");
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.88)); bmp = await createImageBitmap(blob);
    }
    const b = { id: uid("b_"), name: "Outdoors", outdoor: true }, fid = uid("f_");
    S.map.buildings.push(b);
    S.map.floors.push({ id: fid, building: b.id, name: "Campus grounds", level: 0, w: bmp.width, h: bmp.height, mpp: null, est: true, pins: [] });
    await store.put("images", fid, blob);
    $("#saved").textContent = "";
    await showFloor(fid, true); changed(); setTool("pin");
    toast("Outdoor map added. Place 3 or more GPS pins, then draw or walk the paths and link them to each building's entrance.", 6000);
  } catch (err) { toast("Couldn't read that map: " + err.message, 5000); }
};

function refit(f) {
  const r = fitGeo(f.pins || []);
  for (const q of f.pins || []) delete q.err;
  if (!r) return;
  f.geo = r.geo; f.mpp = r.mpp; f.up = Math.round(r.up) % 360; f.est = false; f.scaleSource = "GPS fit";
  f.pins.forEach((q, i) => { q.err = +r.err[i].toFixed(1); });
}
function pinDialog(f, pin, isNew) {
  const d = document.createElement("dialog"); d.className = "acct";
  d.innerHTML = `<form><h2>GPS pin</h2>
    <p class="muted">Stand on this exact spot and press "Use my location", or paste its position from Google Maps (long-press the spot there, then copy the numbers).</p>
    <div class="row"><button type="button" class="here">Use my location</button><span class="st muted"></span></div>
    <label class="f">Latitude, longitude</label><input name="ll" placeholder="9.95123, 76.62987" value="${pin.lat != null ? `${pin.lat}, ${pin.lon}` : ""}">
    <div class="row"><button class="primary" type="submit">Save pin</button>${isNew ? "" : '<button type="button" class="danger del">Delete pin</button>'}<button type="button" class="cancel">Cancel</button></div></form>`;
  const st = d.querySelector(".st"), close = () => { gps.stop(); d.close(); d.remove(); };
  let acc = null;
  const gps = new Gps({ onError: e => { st.textContent = gpsProblem(e); } });
  d.querySelector(".here").onclick = () => {
    // Average 15 s of fixes, weighted by accuracy, ignoring poor ones.
    const got = []; st.textContent = "Getting your location…";
    gps.onFix = fx => { if (fx.acc <= 25) got.push(fx); st.textContent = `${got.length} good readings, latest ±${Math.round(fx.acc)} m`; };
    gps.start();
    setTimeout(() => {
      gps.stop(); if (!got.length) { st.textContent = "No reading better than 25 m. Move into the open and try again."; return; }
      let w = 0, la = 0, lo = 0; for (const x of got) { const k = 1 / (x.acc * x.acc); w += k; la += x.lat * k; lo += x.lon * k; }
      acc = Math.min(...got.map(x => x.acc));
      d.querySelector("[name=ll]").value = `${(la / w).toFixed(7)}, ${(lo / w).toFixed(7)}`;
      st.textContent = `Done: ${got.length} readings, best ±${Math.round(acc)} m.`;
    }, 15000);
  };
  d.querySelector(".cancel").onclick = close;
  d.querySelector(".del")?.addEventListener("click", () => { f.pins = f.pins.filter(q => q.id !== pin.id); refit(f); close(); changed(); });
  d.querySelector("form").onsubmit = e => {
    e.preventDefault();
    const m = d.querySelector("[name=ll]").value.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
    if (!m || Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) { st.textContent = "Enter latitude and longitude as two numbers, like 9.95123, 76.62987."; return; }
    pin.lat = +m[1]; pin.lon = +m[2]; if (acc != null) pin.acc = Math.round(acc);
    f.pins ||= []; if (isNew) f.pins.push(pin);
    refit(f); close(); changed();
    const n = f.pins.length; toast(n < 3 ? `${n} of 3 pins placed.` : `Lined up with GPS from ${n} pins.`);
  };
  document.body.appendChild(d); d.showModal();
}

// Floating panel for the walking surveys.
function surveyPanel() {
  const box = $("#survey"), f = curFloor();
  box.hidden = !(S.tool === "record" || (S.tool === "measure" && S.meas?.r) || S.scan);
  if (box.hidden) return;
  if (S.scan) {
    const secs = Math.round((Date.now() - S.scan.t0) / 1000);
    box.innerHTML = `<span>Scanning WiFi: ${S.scan.scans.length} of 3 scans${secs > 10 && !S.scan.scans.length ? ". Slow? Turn off \"Wi-Fi scan throttling\" in the phone's Developer options." : ""}</span><button id="scanStop">Save now</button>`;
    $("#scanStop").onclick = finishScan; return;
  }
  if (S.tool === "record") {
    if (!isOutdoor(f) || !f.geo) { box.innerHTML = '<span class="muted">Line the outdoor map up with 3 GPS pins first.</span>'; return; }
    const R = S.rec;
    box.innerHTML = R?.on ? `<span>${R.pts.length} points${R.dot ? ` · ±${Math.round(R.dot.acc)} m` : " · waiting for GPS"}</span><button class="primary" id="recStop">Finish path</button><button id="recDrop">Discard</button>`
      : '<button class="primary" id="recStart">Start walking</button><span class="muted">Readings worse than ±20 m are skipped.</span>';
    $("#recStart")?.addEventListener("click", startRecord);
    $("#recStop")?.addEventListener("click", () => stopRecord(true));
    $("#recDrop")?.addEventListener("click", () => stopRecord(false));
    return;
  }
  const M = S.meas, est = M.r.length;
  if (M.result) {
    box.innerHTML = `<span>${M.result} steps; the map says ${est.toFixed(1)} m.</span>
      <button class="primary" id="mWalk">Set the route to ${(M.result * myStride()).toFixed(1)} m (my step ${myStride()} m)</button>
      <button id="mStride">Keep the map, set my step to ${(est / M.result).toFixed(2)} m</button><button id="mCancel">Discard</button>`;
    $("#mWalk").onclick = () => applyMeasure(true); $("#mStride").onclick = () => applyMeasure(false);
    $("#mCancel").onclick = () => { S.meas = null; render(); surveyPanel(); };
    return;
  }
  box.innerHTML = `<span>${esc(describe(M.a))} → ${esc(describe(M.b))}: ${est.toFixed(1)} m on the map.</span>
    ${M.det ? `<b>${M.steps} steps</b><button class="primary" id="mStop">I'm there</button>` : '<button class="primary" id="mGo">Start walking</button><button id="mType">Type a step count</button>'}
    <button id="mCancel">Cancel</button>`;
  $("#mGo")?.addEventListener("click", async () => { M.steps = 0; M.det = new StepDetector({ onStep: k => { M.steps += k; surveyPanel(); } }); await M.det.start(); surveyPanel(); });
  $("#mStop")?.addEventListener("click", () => { M.det.stop(); M.det = null; finishMeasure(M.steps); });
  $("#mType")?.addEventListener("click", () => { const k = parseInt(prompt("Steps counted from start to end:", "")); if (k > 0) finishMeasure(k); });
  $("#mCancel")?.addEventListener("click", () => { M.det?.stop(); S.meas = null; render(); surveyPanel(); });
}
const myStride = () => parseFloat(localStorage.getItem("stride")) || S.map.stride || 0.7;
function finishMeasure(steps) { S.meas.result = steps; surveyPanel(); }
function applyMeasure(useWalk) {
  const M = S.meas, steps = M.result, stride = myStride();
  if (useWalk) {
    const idx = index(S.map), same = M.r.edges.filter(e => idx.node.get(e.a).floor === idx.node.get(e.b).floor);
    const fixed = M.r.edges.filter(e => !same.includes(e)).reduce((s, e) => s + edgeLength(e, idx.node, idx.floor), 0);
    const geom = same.reduce((s, e) => s + edgeLength(e, idx.node, idx.floor), 0);
    const k = geom ? Math.max(0, steps * stride - fixed) / geom : 0;
    for (const e of same) { e.len = +(edgeLength(e, idx.node, idx.floor) * k).toFixed(2); e.measured = 1; delete e.est; delete e.guess; }
    toast(`${same.length} links set from your walk.`); changed();
  } else { localStorage.setItem("stride", (M.r.length / steps).toFixed(3)); toast(`Your step length is now ${(M.r.length / steps).toFixed(2)} m on this device.`); }
  S.meas = null; render(); surveyPanel();
}
function finishScan() {
  const W = S.scan; if (!W) return;
  W.sc.stop(); clearTimeout(W.tm); S.scan = null;
  const ap = fingerprint(W.scans), k = Object.keys(ap).length;
  if (k < 3) { toast(`Only ${k} access points heard here. Not saved.`, 4000); surveyPanel(); return; }
  (S.map.wifi ||= []).push({ id: uid("w_"), floor: W.floor, x: W.x, y: W.y, ap, n: W.scans.length });
  toast(`WiFi point saved: ${k} access points, ${W.scans.length} scans.`); changed(); surveyPanel();
}
function startRecord() {
  const f = curFloor();
  S.rec = { on: true, pts: [], dot: null, floor: f.id };
  S.rec.gps = new Gps({
    onFix: fx => {
      const R = S.rec; if (!R?.on) return;
      R.dot = fx;
      if (fx.acc <= 20) { const q = toPx(f.geo, fx.lat, fx.lon), last = R.pts[R.pts.length - 1]; if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) * f.mpp >= 3) R.pts.push(q); }
      render(); surveyPanel();
    },
    onError: e => { const fx = S.rec?.gps.fix; if (!fx || Date.now() - fx.t > 30000) toast(gpsProblem(e), 5000); },
  });
  S.rec.gps.start(); surveyPanel();
}
function stopRecord(keep) {
  const R = S.rec; if (!R) return;
  R.gps.stop(); R.on = false; S.rec = null;
  const f = S.map.floors.find(x => x.id === R.floor);
  if (keep && R.pts.length >= 2) {
    const pts = simplify(R.pts, 1.5 / f.mpp), tol = 6 / f.mpp, prevFloor = S.floor;
    S.floor = f.id;
    const end = q => { const n = nodeAt(q, f.id, tol * view.t.k); if (n) return n; const h = edgeAt(q, tol * view.t.k); return h ? splitEdge(h) : addNode(q, "passage"); };
    let prev = end(pts[0]);
    for (let i = 1; i < pts.length; i++) { const n = i === pts.length - 1 ? end(pts[i]) : addNode(pts[i], "passage"); addEdge(prev.id, n.id); prev = n; }
    S.floor = prevFloor; toast(`Path added: ${pts.length} points.`); changed();
  } else render();
  surveyPanel();
}

// ---------- PDF import ----------
let worker, workerReady, jobs = new Map();
function runWorker(file, render) {
  if (!worker) {
    worker = new Worker(new URL("../worker/draft-worker.js", import.meta.url), { type: "module" });
    workerReady = new Promise((ok, fail) => {
      worker.onerror = e => { fail(new Error(e.message || "PDF reader failed to load")); for (const j of jobs.values()) j.rej(new Error(e.message || "PDF reader failed")); jobs.clear(); worker = null; };
      worker.onmessage = ev => {
        if (ev.data.ready) return ok();
        const j = jobs.get(ev.data.id); if (!j) return;
        if (ev.data.progress) return j.progress(ev.data.progress);
        jobs.delete(ev.data.id); ev.data.error ? j.rej(new Error(ev.data.error)) : j.res(ev.data.floors ?? ev.data.png);
      };
    });
  }
  $("#saved").textContent = `Loading the PDF reader…`;
  return new Promise(async (res, rej) => {
    try { await workerReady; } catch (err) { return rej(err); }
    const id = uid(); const bytes = await file.arrayBuffer();
    jobs.set(id, { res, rej, progress: ([i, n]) => { $("#saved").textContent = `Reading ${file.name}: page ${i + 1} of ${n}…`; } });
    worker.postMessage({ id, bytes, name: file.name, render, rules: S.map.labels }, [bytes]);
  });
}
$("#addPdf").onclick = () => $("#pdfInput").click();
$("#labelRules").onclick = () => {
  const r = S.map.labels || {}, d = document.createElement("dialog"); d.className = "acct";
  d.innerHTML = `<form><h2>Label rules</h2>
    <p class="muted">Patterns (regular expressions) for how these plans label things. They apply to PDFs added after you save. Leave empty to use the built-in rules.</p>
    <label class="f">Corridor labels, besides words like CORRIDOR or PASSAGE (e.g. ^C\\d{3}[A-Z]?$)</label><input name="corridor" value="${esc(r.corridor)}">
    <label class="f">Room numbers (e.g. ^\\d{3,4}[A-Z]?(-\\d{2})?$)</label><input name="room" value="${esc(r.room)}">
    <label class="f">Labels to ignore (e.g. ^[SEVL]\\d)</label><input name="ignore" value="${esc(r.ignore)}">
    <p class="err" style="color:var(--red)"></p>
    <div class="row"><button class="primary" type="submit">Save</button><button type="button" class="cancel">Cancel</button></div></form>`;
  d.querySelector(".cancel").onclick = () => { d.close(); d.remove(); };
  d.querySelector("form").onsubmit = e => {
    e.preventDefault(); const f = new FormData(e.target), v = {};
    for (const k of ["corridor", "room", "ignore"]) {
      const t = f.get(k).trim(); if (!t) continue;
      try { new RegExp(t); } catch { d.querySelector(".err").textContent = `The ${k} pattern isn't valid.`; return; }
      v[k] = t;
    }
    S.map.labels = Object.keys(v).length ? v : undefined; changed(false); d.close(); d.remove();
  };
  document.body.appendChild(d); d.showModal();
};
$("#pdfInput").onchange = async ev => {
  const files = [...ev.target.files]; ev.target.value = "";
  if (!files.length) return;
  const found = [];
  for (const file of files) {
    try { const fl = await runWorker(file); for (const f of fl) found.push({ ...f, file: file.name }); }
    catch (err) { toast(`Could not read ${file.name}: ${err.message}`, 5000); }
  }
  $("#saved").textContent = "";
  if (!found.length) { toast("No floors found in those PDFs. They may be scanned images, which aren't supported yet.", 5000); return; }
  importDialog(found);
};

function importDialog(found) {
  const dlg = $("#importDlg");
  const bOpts = S.map.buildings.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join("");
  const rows = found.map((f, i) => {
    const url = URL.createObjectURL(new Blob([f.image], { type: "image/png" }));
    const bname = f.file.replace(/\.pdf$/i, "");
    return `<tr><td><input type="checkbox" ${f.junk ? "" : "checked"} data-i="${i}" class="use"></td><td><img src="${url}" alt=""></td>
      <td><select class="bsel">${bOpts}<option value="new:${esc(bname)}" selected>New building: ${esc(bname)}</option></select></td>
      <td><input class="fname" value="${esc(f.title?.name || "Floor " + (i + 1))}" size="12"></td>
      <td><input class="flevel" type="number" value="${f.title?.level ?? i}" style="width:60px"></td>
      <td class="muted">${f.nodes.filter(n => n.type === "room").length} rooms, ${f.issues.length} problems</td></tr>`;
  }).join("");
  dlg.innerHTML = `<h2>Floors found</h2><p class="muted">Untick anything that isn't a floor (title blocks, key plans). Floors with the same building name are joined by their stairs.</p>
    <table><tr><td></td><td></td><td>Building</td><td>Floor name</td><td>Level</td><td></td></tr>${rows}</table>
    <div class="row" style="justify-content:flex-end"><button id="cancelImp">Cancel</button><button id="doImp" class="primary">Add to map</button></div>`;
  dlg.showModal();
  $("#cancelImp").onclick = () => dlg.close();
  $("#doImp").onclick = async () => {
    const trs = [...dlg.querySelectorAll("tr")].slice(1);
    const newB = new Map(), touched = new Set();
    for (const [i, tr] of trs.entries()) {
      if (!tr.querySelector(".use").checked) continue;
      const f = found[i];
      let bid = tr.querySelector(".bsel").value;
      if (bid.startsWith("new:")) {
        const name = bid.slice(4);
        if (!newB.has(name)) { const b = { id: uid("b_"), name }; S.map.buildings.push(b); newB.set(name, b.id); }
        bid = newB.get(name);
      }
      touched.add(bid);
      const fid = uid("f_");
      const sc = pickScale(f.scaleHints);
      S.map.floors.push({ id: fid, building: bid, name: tr.querySelector(".fname").value.trim(), level: parseInt(tr.querySelector(".flevel").value) || 0, w: f.w, h: f.h, mpp: sc.mpp, est: sc.est, scaleSource: sc.source, source: { file: f.file, page: f.source.page } });
      await store.put("images", fid, new Blob([f.image], { type: "image/png" }));
      const ids = f.nodes.map(() => uid("n_"));
      for (const n of f.nodes) { const { id, area, ...rest } = n; S.map.nodes.push({ ...rest, id: ids[id], floor: fid }); }
      for (const e of f.edges) S.map.edges.push({ id: uid("e_"), a: ids[e.a], b: ids[e.b] });
      S.map.issues ||= [];
      for (const s of f.issues) S.map.issues.push({ id: uid("i_"), floor: fid, kind: s.kind, msg: s.msg, x: s.x, y: s.y });
    }
    let links = 0;
    for (const bid of touched) links += autoLink(bid);
    dlg.close();
    toast(`Added. ${links} stairs/lift links made between floors.`);
    const first = S.map.floors.find(f => touched.has(f.building));
    await showFloor(first?.id, true); changed();
  };
}

// Link stairs/lifts of consecutive levels in a building where they aren't linked yet.
function autoLink(bid) {
  const floors = S.map.floors.filter(f => f.building === bid).sort((a, b) => a.level - b.level);
  let n = 0;
  for (let i = 0; i + 1 < floors.length; i++) {
    const A = floors[i], B = floors[i + 1];
    if (B.level === A.level) continue;
    const already = S.map.edges.some(e => { const a = S.map.nodes.find(x => x.id === e.a), b = S.map.nodes.find(x => x.id === e.b); return a && b && ((a.floor === A.id && b.floor === B.id) || (a.floor === B.id && b.floor === A.id)); });
    if (already) continue;
    const pairs = matchVertical({ nodes: S.map.nodes.filter(x => x.floor === A.id) }, { nodes: S.map.nodes.filter(x => x.floor === B.id) }, 40);
    for (const p of pairs) if (addEdge(p.a, p.b, { kind: p.kind })) n++;
  }
  return n;
}

// ---------- header ----------
$("#campusName").onchange = async e => { S.map.name = e.target.value.trim(); await store.put("projects", S.map.id, S.map); listProjects(); };
$("#projects").onchange = e => e.target.value.startsWith("cloud:") ? openCloud(e.target.value.slice(6)) : openProject(e.target.value);
$("#newProject").onclick = () => openProject(null);
$("#exportJson").onclick = async () => {
  const out = JSON.parse(JSON.stringify(S.map));
  for (const f of out.floors) { const blob = await store.get("images", f.id); if (blob) f.image = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); }); }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
  a.download = (S.map.name || "campus").replace(/[^\w-]+/g, "_") + ".campnav.json"; a.click();
};
$("#importJson").onclick = () => $("#jsonInput").click();
$("#jsonInput").onchange = async ev => { const files = [...ev.target.files]; ev.target.value = ""; if (files.length) await importAndOpen(files); };
async function importAndOpen(files) {
  try {
    const { id, missing } = await importFiles(files);
    await openProject(id);
    toast(missing.length ? `Imported. ${missing.length} floor images were missing; see Problems.` : "Imported.", 4000);
  } catch (err) { toast("Import failed: " + err.message, 6000); }
}
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", async e => {
  e.preventDefault();
  const files = await droppedFiles(e.dataTransfer);
  if (files.some(f => /\.pdf$/i.test(f.name))) { $("#pdfInput").files = e.dataTransfer.files; $("#pdfInput").onchange({ target: $("#pdfInput") }); return; }
  if (files.length) importAndOpen(files);
});
$("#preview").onclick = async () => { await store.put("projects", S.map.id, S.map); window.open(`index.html?local=${encodeURIComponent(S.map.id)}`, "_blank"); };

// ---------- account, cloud drafts, publishing ----------
async function refreshMe() {
  try { S.me = await cloud.me(); } catch { S.me = null; }
  const b = $("#account");
  b.textContent = S.me ? `${S.me.profile?.display_name || S.me.user.email} · ${S.me.profile?.role === "user" ? (S.me.profile.admin_status === "pending" ? "admin request pending" : "not an admin") : S.me.profile?.role || ""}` : "Sign in";
  S.mine = S.me && isAdmin() ? await cloud.myCampuses(S.me.user.id).catch(() => []) : [];
  if (S.map) listProjects();
}
const isAdmin = () => ["admin", "superadmin"].includes(S.me?.profile?.role);
$("#account").onclick = async () => {
  if (!S.me) { await signInDialog({ title: "Sign in to Campnav Studio" }); return refreshMe(); }
  const p = S.me.profile;
  if (p?.role === "user" && p.admin_status !== "pending") {
    if (confirm("You need admin access to publish maps. Request it now? (Cancel to sign out instead.)")) { if (await requestAdminDialog()) toast("Request sent. You'll be able to publish once it's approved."); }
    else { await cloud.signOut(); }
  } else if (confirm("Sign out?")) await cloud.signOut();
  refreshMe();
};
cloud.onAuth(() => refreshMe());

let cloudTimer;
function queueCloud() {
  if (!S.me || !isAdmin() || !S.map.cloud) return;
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => syncDraft().catch(err => { $("#saved").textContent = "Online save failed: " + err.message; }), 3000);
}
async function uploadImages() {
  const cid = S.map.cloud.campusId;
  for (const f of S.map.floors) {
    if (f.image) continue;
    const blob = await store.get("images", f.id);
    if (blob) f.image = await cloud.uploadImage(cid, f.id, blob);
  }
  await store.put("projects", S.map.id, S.map);
}
async function syncDraft() {
  $("#saved").textContent = "Saving online…";
  await uploadImages();
  const { cloud: c, ...rest } = S.map;
  await cloud.saveDraft(c.campusId, rest);
  $("#saved").textContent = "Saved online";
}
async function openCloud(campusId) {
  const c = S.mine.find(x => x.id === campusId);
  $("#saved").textContent = "Downloading draft…";
  try {
    let m = await cloud.loadDraft(campusId);
    if (!m && c.published_version) m = await cloud.loadPublished(c);
    if (!m) throw new Error("No draft saved online for this campus yet.");
    m.id = uid(); m.cloud = { campusId, slug: c.slug };
    for (const f of m.floors) {
      if (!f.image) continue;
      const r = await fetch(cloud.imageUrl(f.image));
      if (r.ok) await store.put("images", f.id, await r.blob());
      delete f.url;
    }
    await store.put("projects", m.id, m);
    await openProject(m.id);
    $("#saved").textContent = "Opened from online draft";
  } catch (err) { toast("Couldn't open: " + err.message, 5000); listProjects(); }
}
function slugify(s) { return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "campus"; }
function campusDialog() {
  return new Promise(resolve => {
    const d = document.createElement("dialog"); d.className = "acct";
    d.innerHTML = `<form><h2>Publish as a new campus</h2>
      <label class="f">Campus name</label><input name="name" required value="${esc(S.map.name)}">
      <label class="f">Town or address</label><input name="place">
      <label class="f">Link name (letters, numbers, dashes)</label><input name="slug" required pattern="[a-z0-9][a-z0-9\\-]{1,58}[a-z0-9]" value="${esc(slugify(S.map.name || ""))}">
      <p class="err" style="color:var(--red)"></p>
      <div class="row"><button class="primary" type="submit">Create</button><button type="button" class="cancel">Cancel</button></div></form>`;
    d.querySelector(".cancel").onclick = () => { d.close(); d.remove(); resolve(null); };
    d.querySelector("[name=name]").oninput = e => { d.querySelector("[name=slug]").value = slugify(e.target.value); };
    d.querySelector("form").onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      try { const c = await cloud.createCampus({ name: f.get("name").trim(), place: f.get("place").trim() || null, slug: f.get("slug") }); d.close(); d.remove(); resolve(c); }
      catch (err) { d.querySelector(".err").textContent = /duplicate|unique/i.test(err.message) ? "That link name is taken. Pick another." : err.message; }
    };
    document.body.appendChild(d); d.showModal();
  });
}
$("#publish").onclick = async () => {
  if (!S.me) { await signInDialog({ title: "Sign in to publish" }); await refreshMe(); if (!S.me) return; }
  if (!isAdmin()) { toast(S.me.profile?.admin_status === "pending" ? "Your admin request is still waiting for approval." : "Only approved admins can publish. Use your account button to request access.", 5000); return; }
  if (!S.map.floors.length) return toast("Add some floors first.");
  const problems = checks(S.map).filter(c => c.kind === "unreachable").length;
  if (problems && !confirm(`${problems} places can't be reached on this map. Publish anyway?`)) return;
  if (!S.map.cloud) {
    const c = await campusDialog(); if (!c) return;
    S.map.cloud = { campusId: c.id, slug: c.slug }; S.map.name = c.name; $("#campusName").value = c.name;
    await store.put("projects", S.map.id, S.map); await refreshMe();
  }
  const note = prompt("What changed in this version? (optional)", "") ?? null;
  try {
    await syncDraft();
    const { cloud: c, issues, id, ...pub } = JSON.parse(JSON.stringify(S.map));
    for (const f of pub.floors) { delete f.source; delete f.pins; }
    const v = await cloud.publish(c.campusId, pub, note || null);
    const link = new URL(`index.html?c=${c.slug}`, location.href).href;
    $("#saved").innerHTML = `Published version ${v}: <a href="${link}" target="_blank">${esc(link)}</a>`;
  } catch (err) { toast("Publish failed: " + err.message, 6000); }
};
$("#deleteCampus").onclick = async () => {
  if (!confirm(`Delete "${S.map.name}" for good? Its published map, online draft, floor images, bookmarks and the copy on this device all go.`)) return;
  try {
    await cloud.deleteCampus(S.map.cloud.campusId);
    for (const f of S.map.floors) await store.del("images", f.id);
    await store.del("projects", S.map.id);
    await refreshMe(); await openProject(null);
    toast("Campus deleted.");
  } catch (err) { toast("Delete failed: " + err.message, 6000); }
};

renderTools();
refreshMe().finally(() => openProject(localStorage.getItem("studio.last")));
