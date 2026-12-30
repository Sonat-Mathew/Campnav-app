import { MapView, el } from "../ui/mapview.js";
import { index, route, search, nodeLabel } from "../core/map.js";
import { routeLine, directions, transitionText } from "../core/directions.js";
import { loadMap } from "./load.js";
import { Live } from "./live.js";
import { showHome, bookmarkButton, updatedText } from "./home.js";
import { toPx } from "../core/geo.js";
import { Gps, gpsProblem } from "../ui/gps.js";
import { phoneStepSensor } from "../ui/steps.js";
import { WifiScanner, wifiAvailable, locate } from "../ui/wifi.js";
import { signInDialog } from "../ui/account.js";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const S = { map: null, idx: null, floor: null, from: null, to: null, r: null, v: null, dirs: null, live: null, follow: true, picking: null, logRows: [] };
const view = new MapView($("#mapwrap"));
const stride = () => parseFloat(localStorage.getItem("stride")) || S.map?.stride || 0.7;
const steps = m => Math.max(1, Math.round(m / stride()));
const unit = m => `${steps(m)} steps`;
function toast(msg, ms = 2500) { const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), ms); }
const floorOf = id => S.idx.floor.get(id);
const bOf = f => S.map.buildings.find(b => b.id === f?.building);
const where = n => { const f = floorOf(n.floor); return `${bOf(f)?.name || ""}, ${f?.name || ""}`; };

async function init() {
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
  let m;
  try { m = await loadMap(); } catch (err) { return empty(err.message); }
  if (!m) { $("#top").hidden = true; return showHome($("#home")); }
  S.map = m; S.idx = index(m);
  document.title = `${m.name || "Campus"} · Campnav`;
  $("#campusBar").hidden = false; $("#campusName").textContent = m.name + (m.offline ? " (offline copy)" : ""); $("#campusName").insertAdjacentHTML("beforeend", `<small class="muted">App updated ${updatedText()}</small>`);
  $("#toHome").onclick = () => { location.href = location.pathname; };
  if (m.campus) { $("#star").hidden = false; bookmarkButton($("#star"), m.campus.id); initSharing(); }
  const q = new URLSearchParams(location.search);
  S.from = q.get("from") && S.idx.node.get(q.get("from")) ? q.get("from") : null;
  S.to = q.get("to") && S.idx.node.get(q.get("to")) ? q.get("to") : null;
  const first = S.map.floors.slice().sort((a, b) => Math.abs(a.level) - Math.abs(b.level))[0];
  await showFloor(first?.id, true);
  update();
}
function empty(msg) { const e = $("#empty"); e.hidden = false; e.innerHTML = `<div><h2>Campnav</h2><p class="muted">${esc(msg)}</p><p><a href="${location.pathname}">See all campuses</a></p></div>`; }

// ---------- floors ----------
async function showFloor(fid, fit) {
  if (!fid) return;
  const f = floorOf(fid);
  if (S.floor !== fid) { S.floor = fid; view.setImage(f.url, f.w, f.h); if (fit) view.fit(); }
  $("#gpsBtn").hidden = !f.geo || !!S.live;
  renderFloors(); draw();
}
function renderFloors() {
  const box = $("#floors"); box.innerHTML = "";
  const cur = floorOf(S.floor);
  const routeFloors = new Set(S.v?.map(x => x.floor) || []);
  const tog = document.createElement("button"); tog.className = "on";
  tog.textContent = (cur ? `${S.map.buildings.find(b => b.id === cur.building)?.name || ""} · ${cur.name.replace(/ floor$/i, "")}` : "Floors") + (S.floorsOpen ? " ▴" : " ▾");
  tog.onclick = () => { S.floorsOpen = !S.floorsOpen; renderFloors(); }; box.appendChild(tog);
  if (!S.floorsOpen) return;
  for (const b of S.map.buildings) {
    const fl = S.map.floors.filter(f => f.building === b.id).sort((a, c) => c.level - a.level);
    if (!fl.length) continue;
    const isCur = cur?.building === b.id;
    const h = document.createElement("div"); h.className = "bname"; h.textContent = b.name; box.appendChild(h);
    if (!isCur) { const btn = document.createElement("button"); btn.textContent = "Show"; btn.onclick = () => { S.floorsOpen = false; showFloor((fl.find(f => routeFloors.has(f.id)) || fl.find(f => f.level === 0) || fl[fl.length - 1]).id, true); }; box.appendChild(btn); continue; }
    for (const f of fl) {
      const btn = document.createElement("button");
      btn.textContent = f.name.replace(/ floor$/i, "") + (routeFloors.has(f.id) ? " •" : "");
      btn.className = f.id === S.floor ? "on" : "";
      btn.onclick = () => { S.follow = false; S.floorsOpen = false; showFloor(f.id, true); };
      box.appendChild(btn);
    }
  }
}

// ---------- route ----------
function update() {
  setField("#fromBtn", S.from); setField("#toBtn", S.to);
  const p = new URLSearchParams(location.search);
  S.from ? p.set("from", S.from) : p.delete("from"); S.to ? p.set("to", S.to) : p.delete("to");
  history.replaceState(null, "", "?" + p.toString());
  S.r = null; S.v = null; S.dirs = null;
  if (S.from && S.to && S.from !== S.to) {
    S.r = route(S.map, S.from, S.to, {}, S.idx);
    if (S.r) {
      S.v = routeLine(S.map, S.r, S.idx);
      S.dirs = directions(S.map, S.idx, S.v, { unit });
      for (const d of S.dirs) if (d.kind) S.v[d.at].event = d.kind;
      const start = S.v[0];
      if (start.floor !== S.floor) showFloor(start.floor, true);
    }
  }
  renderSheet(); renderFloors(); draw();
}
function setField(sel, id) {
  const n = id && S.idx.node.get(id);
  $(sel + " .v").textContent = n ? `${nodeLabel(n)} · ${where(n)}` : sel === "#fromBtn" ? "Choose start" : "Choose destination";
}
function renderSheet() {
  const sh = $("#sheet");
  if (!S.from || !S.to) { sh.hidden = true; return; }
  sh.hidden = false;
  if (!S.r) { sh.innerHTML = `<p><b>No walkable route between these two places yet.</b></p><p class="muted">The map may be missing a link. Tell the campus admin.</p><button id="clear">Clear</button>`; $("#clear").onclick = clear; return; }
  const total = S.r.length;
  const est = S.v.some(x => floorOf(x.floor)?.est);
  sh.innerHTML = `<h3>About ${steps(total)} steps</h3><div class="muted">${Math.round(total)} m${est ? " · approximate, distances not measured on foot yet" : ""}</div>
    <div class="row"><button class="primary" id="go">Start walking</button><button id="clear">Clear</button><button id="dirsBtn">Directions</button></div>
    <ol id="dirs" hidden>${S.dirs.map((d, i) => `<li data-i="${i}">${esc(d.text)} <small>${esc(floorOf(d.floor)?.name || "")}</small></li>`).join("")}</ol>`;
  $("#go").onclick = startLive; $("#clear").onclick = clear;
  $("#dirsBtn").onclick = () => { $("#dirs").hidden = !$("#dirs").hidden; };
  for (const li of sh.querySelectorAll("li")) li.onclick = () => { const d = S.dirs[+li.dataset.i]; const x = S.v[d.at]; showFloor(d.floor); view.centerOn(x.x, x.y, Math.max(view.t.k, 0.8)); };
}
function clear() { stopLive(); S.from = S.to = null; update(); }

function draw() {
  const L = view.layers;
  L.route.innerHTML = ""; L.top.innerHTML = ""; L.overlay.innerHTML = "";
  const dot = !S.live && S.gpsShow && gpsSpot();
  if (dot && dot.floor === S.floor) {
    el("circle", { cx: dot.x, cy: dot.y, r: dot.acc / dot.mpp, class: "gps-acc" }, L.overlay);
    el("circle", { cx: dot.x, cy: dot.y, r: 7, class: "gps-dot" }, L.overlay).style.r = "calc(7px / var(--k))";
  }
  for (const p of SH?.visible() || []) {
    if (p.f !== S.floor) continue;
    const g = el("g", { class: "peer", transform: `translate(${p.x} ${p.y})` }, L.top);
    el("circle", { r: 7 }, g).style.r = "calc(7px / var(--k))";
    const t = el("text", { dy: "-1em", "text-anchor": "middle" }, g); t.textContent = p.n || "Someone";
  }
  if (!S.v) return;
  const done = S.live ? S.live.s : -1;
  // Runs of the route on this floor.
  let run = [];
  const flush = () => {
    if (run.length > 1) {
      const pts = run.map(x => `${x.x},${x.y}`).join(" ");
      el("polyline", { points: pts, class: "r-casing" }, L.route);
      el("polyline", { points: pts, class: "r-line" }, L.route);
      if (done > 0) {
        const dpts = []; for (let i = 0; i < run.length; i++) { const a = run[i]; if (a.d <= done) dpts.push(`${a.x},${a.y}`); else { const b = run[i - 1]; if (b) { const t = (done - b.d) / (a.d - b.d || 1); dpts.push(`${b.x + t * (a.x - b.x)},${b.y + t * (a.y - b.y)}`); } break; } }
        if (dpts.length > 1) el("polyline", { points: dpts.join(" "), class: "r-done" }, L.route);
      }
    }
    run = [];
  };
  for (const x of S.v) { if (x.floor !== S.floor) flush(); else run.push(x); }
  flush();
  // Floor-change markers.
  for (let i = 0; i + 1 < S.v.length; i++) {
    const a = S.v[i], b = S.v[i + 1];
    if (a.floor === b.floor) continue;
    for (const [p, q, txt] of [[a, b, transitionText(S.map, S.idx, a, b, b.edge)], [b, a, `From ${floorOf(a.floor).name.toLowerCase()}`]]) {
      if (p.floor !== S.floor) continue;
      const g = el("g", { class: "mk" }, L.top);
      el("circle", { cx: p.x, cy: p.y, r: 9, fill: "#6d28d9", class: "pin" }, g).style.r = "calc(9px / var(--k))";
      const t = el("text", { x: p.x, y: p.y, dy: "-1.1em", "text-anchor": "middle" }, g); t.textContent = txt;
      g.style.cursor = "pointer"; g.addEventListener("click", () => showFloor(q.floor, true));
    }
  }
  const s = S.v[0], e = S.v[S.v.length - 1];
  if (s.floor === S.floor) el("circle", { cx: s.x, cy: s.y, r: 8, fill: "#12805c", class: "pin" }, L.top).style.r = "calc(8px / var(--k))";
  if (e.floor === S.floor) el("circle", { cx: e.x, cy: e.y, r: 8, fill: "#d92d20", class: "pin" }, L.top).style.r = "calc(8px / var(--k))";
  if (S.live) {
    const p = S.live.pos();
    if (p.floor === S.floor) {
      const g = el("g", { transform: `translate(${p.x} ${p.y})` }, L.top);
      const sc = 1 / view.t.k;
      const head = S.live.heading != null && S.live.expected(p) != null ? (p.bearing + S.live.facing()) : p.bearing;
      el("path", { d: "M0,-14 L9,10 L0,5 L-9,10 Z", class: "me", transform: `scale(${sc}) rotate(${head})` }, g);
    }
  }
}

// ---------- search ----------
function openSearch(which) {
  S.picking = which;
  $("#search").hidden = false; $("#q").value = ""; $("#results").innerHTML = "";
  const chips = $("#chips"); chips.innerHTML = "";
  if (which === "to" && S.from) { const b = document.createElement("button"); b.textContent = "Nearest toilet"; b.onclick = nearestToilet; chips.appendChild(b); }
  if (which === "from" && wifiAvailable() && S.map.wifi?.length) { const b = document.createElement("button"); b.textContent = "Find me (WiFi)"; b.onclick = wifiLocation; chips.appendChild(b); }
  if (which === "from" && geoFloor()) { const b = document.createElement("button"); b.textContent = "My location"; b.onclick = myLocation; chips.appendChild(b); }
  setTimeout(() => $("#q").focus(), 50);
  showResults("");
}
function showResults(q) {
  const list = q ? search(S.map, q, S.idx) : S.map.nodes.filter(n => n.type === "entrance");
  const box = $("#results"); box.innerHTML = "";
  if (!list.length && q) box.innerHTML = '<div class="muted">Nothing found.</div>';
  for (const n of list.slice(0, 100)) {
    const d = document.createElement("div");
    d.innerHTML = `${esc(nodeLabel(n))}<small>${esc(where(n))}</small>`;
    d.onclick = () => pick(n.id);
    box.appendChild(d);
  }
}
function pick(id) { S[S.picking] = id; $("#search").hidden = true; stopLive(); update(); }
function nearestToilet() {
  let best = null;
  for (const n of S.map.nodes) { if (n.type !== "toilet") continue; const r = route(S.map, S.from, n.id, {}, S.idx); if (r && (!best || r.length < best.len)) best = { id: n.id, len: r.length }; }
  if (!best) return toast("No toilet reachable from here.");
  pick(best.id);
}
$("#fromBtn").onclick = () => openSearch("from");
$("#toBtn").onclick = () => openSearch("to");
$("#searchBack").onclick = () => { $("#search").hidden = true; };
$("#q").oninput = e => showResults(e.target.value);
$("#swap").onclick = () => { [S.from, S.to] = [S.to, S.from]; stopLive(); update(); };

// ---------- live mode ----------
async function startLive() {
  if (!S.v) return;
  const L = new Live({
    v: S.v, stride: stride(),
    floorUp: fid => floorOf(fid)?.up ?? null,
    onUpdate: p => liveUpdate(p),
    onHold: i => liveHold(i),
    onOffRoute: () => offRouteCard(),
    log: ev => S.logRows.push([Math.round(performance.now()), ev]),
  });
  L.autoBridge = localStorage.getItem("bridgeMode") === "auto";
  S.live = L; S.follow = true; S.logRows = []; S.offWarned = false;
  await L.start();
  if (S.v.some(x => floorOf(x.floor)?.geo)) startGps();
  $("#gpsBtn").hidden = true;
  $("#sheet").hidden = true; $("#top").hidden = true; $("#campusBar").hidden = true; $("#banner").hidden = false;
  renderLiveBar(); liveUpdate(L.pos());
  view.onPan = () => { if (S.live) { S.follow = false; $("#recenter").hidden = false; } };
}
function stopLive() {
  if (!S.live) return;
  S.live.stop(); S.live = null; view.t.rot = 0; if (!S.gpsShow) stopGps(); $("#gpsBtn").hidden = !floorOf(S.floor)?.geo; view.apply(); view.onPan = null;
  $("#banner").hidden = true; $("#card").hidden = true; $("#liveBar").hidden = true; $("#top").hidden = false; $("#campusBar").hidden = false; $("#recenter").hidden = true; $("#tools").hidden = true;
  renderSheet(); draw();
}
$("#recenter").onclick = () => { S.follow = true; $("#recenter").hidden = true; if (S.live) liveUpdate(S.live.pos()); };
function liveUpdate(p) {
  const L = S.live; if (!L) return;
  if (p.floor !== S.floor) { S.follow = true; $("#recenter").hidden = true; showFloor(p.floor); }
  if (S.follow) {
    if (localStorage.getItem("turnMap") !== "0") view.t.rot = -p.bearing;
    const f = floorOf(p.floor), want = Math.min(Math.max($("#mapwrap").clientWidth / (25 / (f.mpp || 0.05)), 0.3), 6);
    view.centerOn(p.x, p.y, S._k ?? want); S._k = view.t.k;
  }
  const left = S.v[S.v.length - 1].d - L.s;
  const next = S.dirs.find(d => d.d > L.s + (d.kind === "floor" ? -0.01 : 0.5));
  let big = next ? next.text.replace(/^Walk [^,]+, then (.)/, (m, c) => c.toUpperCase()) : "You have arrived";
  let small = next ? `In ${unit(next.d - L.s)}` : "";
  if (L.hold >= 0) { big = transitionText(S.map, S.idx, S.v[L.hold], S.v[L.hold + 1], S.v[L.hold + 1].edge); small = "Tap the button when you get there"; }
  else if (L.isBridge(L.seg())) { const i = L.seg(); big = transitionText(S.map, S.idx, S.v[i], S.v[i + 1], S.v[i + 1].edge); small = `${unit(S.v[i + 1].d - L.s)} to the end of the bridge`; }
  else if (L.wrongWay()) { big = "Turn around"; small = L.rev ? "You are walking away from the route" : "The route goes the other way"; }
  if (left < 0.5) { big = `You have arrived at ${nodeLabel(S.v[S.v.length - 1].node)}`; small = ""; }
  $("#banner").innerHTML = `<div class="big">${esc(big)}</div><div>${esc(small)}${small ? " · " : ""}${unit(Math.max(0, left))} left</div>`;
  renderLiveBar(); draw();
}
function offRouteCard() {
  const c = $("#card"); c.hidden = false;
  c.innerHTML = `<b>You may be off route.</b><div class="row"><button class="primary" id="offFix">Choose where I am</button><button id="offOk">I'm on route</button></div>`;
  $("#offOk").onclick = () => { c.hidden = true; S.live?.onRoute(); };
  $("#offFix").onclick = () => { c.hidden = true; stopLive(); openSearch("from"); };
  try { navigator.vibrate?.([80, 60, 80]); } catch {}
}
function liveHold() { renderLiveBar(); try { navigator.vibrate?.([100, 60, 100]); } catch {} }
function renderLiveBar() {
  const L = S.live, bar = $("#liveBar"); if (!L) return;
  bar.hidden = false;
  if (L.hold >= 0) {
    const f = floorOf(S.v[L.hold + 1].floor);
    const e = S.v[L.hold + 1].edge, b = bOf(f);
    bar.innerHTML = `<button id="floorBtn" class="primary">${e?.kind === "entrance" ? (b?.outdoor ? "I'm outside" : `I'm inside ${esc(b?.name || "")}`) : L.isBridge(L.hold) ? `I've crossed into ${esc(b?.name || "the next block")}` : `I'm on the ${esc(f.name.toLowerCase())}`}</button>`;
    $("#floorBtn").onclick = () => L.confirmFloor();
    return;
  }
  const br = L.bridgeAhead(), bb = br >= 0 && bOf(floorOf(S.v[br + 1].floor));
  bar.innerHTML = `${br >= 0 ? `<button id="floorBtn" class="primary">I've crossed into ${esc(bb?.name || "the next block")}</button>` : ""}<button id="stop">Stop</button><span class="grow muted">${L.steps} steps counted</span><button id="whereBtn">Where am I?</button><button id="toolsBtn" aria-label="Sensor tools">⚙</button>`;
  $("#stop").onclick = stopLive;
  if (br >= 0) $("#floorBtn").onclick = () => L.confirmFloor();
  $("#whereBtn").onclick = () => { stopLive(); openSearch("from"); };
  $("#toolsBtn").onclick = () => { const t = $("#tools"); t.hidden = !t.hidden; renderTools(); };
}
function renderTools() {
  const t = $("#tools"), L = S.live; if (!L || t.hidden) return;
  t.innerHTML = `<div class="row"><b>Sensor tools</b><span class="grow"></span><button id="closeTools">Close</button></div>
    <div class="muted">Heading ${L.heading == null ? "none" : Math.round(L.heading) + "°"} · direction ${L.offset != null || floorOf(L.pos().floor)?.up != null ? "known" : "learning"}</div>
    ${phoneStepSensor() ? `<div class="row">Steps from: ${L.det.source === "phone" ? "phone's step sensor" : "accelerometer"} <button id="stepSrc">Use ${localStorage.getItem("stepSource") === "accel" ? "step sensor" : "accelerometer"} next time</button></div>` : ""}
    <label class="row">Step sensitivity <input id="sens" type="range" min="0.4" max="3" step="0.1" value="${L.sens}"> <span id="sensV">${L.sens}</span></label>
    <label class="row">Step length (m) <input id="stride" type="number" step="0.01" min="0.3" max="1.2" value="${stride()}" style="width:80px"></label>
    <div class="row"><button id="addStep">Add a step</button><button id="turnMap">Turn map: ${localStorage.getItem("turnMap") === "0" ? "off" : "on"}</button><button id="dlLog">Download log</button></div>
    <div class="row"><button id="bridgeMode">Bridges: ${L.autoBridge ? "move automatically" : "tap to confirm"}</button></div>`;
  $("#closeTools").onclick = () => { t.hidden = true; };
  $("#sens").oninput = e => { L.sens = +e.target.value; $("#sensV").textContent = L.sens; localStorage.setItem("stepSens", L.sens); };
  $("#stride").onchange = e => { const v = parseFloat(e.target.value); if (v > 0.2 && v < 1.5) { localStorage.setItem("stride", v); L.stride = v; } };
  $("#addStep").onclick = () => L.step();
  $("#stepSrc")?.addEventListener("click", () => { localStorage.setItem("stepSource", localStorage.getItem("stepSource") === "accel" ? "phone" : "accel"); renderTools(); });
  $("#turnMap").onclick = () => { localStorage.setItem("turnMap", localStorage.getItem("turnMap") === "0" ? "1" : "0"); if (localStorage.getItem("turnMap") === "0") { view.t.rot = 0; view.apply(); } renderTools(); };
  $("#bridgeMode").onclick = () => { L.autoBridge = !L.autoBridge; localStorage.setItem("bridgeMode", L.autoBridge ? "auto" : "tap"); renderTools(); renderLiveBar(); };
  $("#dlLog").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["t_ms,event\n" + S.logRows.map(r => r.join(",")).join("\n")], { type: "text/csv" })); a.download = "livelog.csv"; a.click(); };
}
// ---------- GPS (outdoor map only) ----------
const geoFloor = () => S.map.floors.find(f => f.geo && bOf(f)?.outdoor);
const gps = new Gps({ onFix: f => onFix(f), onError: e => { if (!gps.fix || Date.now() - gps.fix.t > 30000) locCard(gpsProblem(e)); } });
function startGps() { if (!gps.on) { S.cardShown = false; gps.start(); } }
function stopGps() { gps.stop(); }
// Closest point of a same-floor path edge to (x, y): { x, y, d (m), e }.
function proj(e, f, x, y) {
  const a = S.idx.node.get(e.a), b = S.idx.node.get(e.b);
  if (!a || !b || a.floor !== f.id || b.floor !== f.id) return null;
  const vx = b.x - a.x, vy = b.y - a.y, L2 = vx * vx + vy * vy || 1;
  const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / L2));
  const px = a.x + t * vx, py = a.y + t * vy;
  return { x: px, y: py, d: Math.hypot(px - x, py - y) * f.mpp, e };
}
function nearestPath(f, x, y) {
  let best = null;
  for (const e of S.map.edges) { if (e.closed) continue; const p = proj(e, f, x, y); if (p && (!best || p.d < best.d)) best = p; }
  return best;
}
// Where to draw the browsing dot. Snaps to a path only when it's clearly the one (strict, as in the old site).
function gpsSpot() {
  const fx = gps.fix, f = geoFloor(); if (!fx || !f) return null;
  const [x, y] = toPx(f.geo, fx.lat, fx.lon), out = { floor: f.id, x, y, acc: fx.acc, mpp: f.mpp };
  const n = nearestPath(f, x, y);
  if (!n || fx.acc > 25 || n.d > 15) { S.snapE = null; return out; }
  const stick = S.snapE && proj(S.snapE, f, x, y);
  if (stick && stick.d <= 15 && n.d > stick.d - 5) return { ...out, x: stick.x, y: stick.y };
  let second = Infinity; // the nearest other path whose closest point is more than 6 m from this one
  for (const e of S.map.edges) {
    const p = e !== n.e && !e.closed && proj(e, f, x, y);
    if (p && Math.hypot(p.x - n.x, p.y - n.y) * f.mpp > 6) second = Math.min(second, p.d);
  }
  if (second - n.d < 5) { S.snapE = null; return out; }
  S.snapE = n.e; return { ...out, x: n.x, y: n.y };
}
function onFix(fx) {
  const f = geoFloor(); if (!f) return;
  const [x, y] = toPx(f.geo, fx.lat, fx.lon), n = nearestPath(f, x, y);
  if (fx.acc > 1500) locCard(gpsProblem(null, fx));
  else if (n && n.d > 45 && !S.cardShown && !S.live) locCard("You're not on this campus, so your location isn't shown on the map.");
  if (S.live) liveFix(fx, f);
  else if (S.gpsShow) { if (S.gpsCentre && fx.acc <= 60 && n && n.d <= 45) { S.gpsCentre = false; if (S.floor !== f.id) showFloor(f.id); view.centerOn(x, y, Math.max(view.t.k, $("#mapwrap").clientWidth / (90 / f.mpp))); } draw(); }
}
function locCard(msg) {
  if (!msg || S.cardShown) return; S.cardShown = true;
  const c = $("#card"); c.hidden = false;
  c.innerHTML = `<div>${esc(msg)}</div><div class="row"><button id="cardRetry">Try again</button><button id="cardClose">Close</button></div>`;
  $("#cardClose").onclick = () => { c.hidden = true; };
  $("#cardRetry").onclick = () => { c.hidden = true; stopGps(); startGps(); };
}
$("#gpsBtn").onclick = () => {
  const f = geoFloor();
  if (S.gpsShow && gps.fix) { S.gpsCentre = true; return onFix(gps.fix); }
  S.gpsShow = true; S.gpsCentre = true; $("#gpsBtn").classList.add("on"); startGps();
  if (S.floor !== f.id) showFloor(f.id, true);
};
async function myLocation() {
  const f = geoFloor(); $("#results").innerHTML = '<div class="muted">Finding you…</div>';
  const fx = await gps.get(10000, 40, 20000);
  if (!fx) { $("#results").innerHTML = '<div class="muted">No good GPS fix yet. Move into the open, or pick a place.</div>'; return; }
  const [x, y] = toPx(f.geo, fx.lat, fx.lon), n = nearestPath(f, x, y);
  if (!n || n.d > 45) { $("#results").innerHTML = '<div class="muted">You\'re not on this campus. Pick a place instead.</div>'; return; }
  placeMe(f, n);
}
// A temporary start point on the nearest path, joined to both ends of it.
function placeMe(f, n) {
  S.map.nodes = S.map.nodes.filter(m => m.id !== "__me"); S.map.edges = S.map.edges.filter(e => e.a !== "__me");
  S.map.nodes.push({ id: "__me", floor: f.id, x: n.x, y: n.y, type: "place", name: "My location" });
  for (const id of [n.e.a, n.e.b]) S.map.edges.push({ id: "__me_" + id, a: "__me", b: id });
  S.idx = index(S.map); pick("__me");
}
// WiFi (Android app): match a scan against the admin's survey points.
function wifiLocation() {
  const box = $("#results"); box.innerHTML = '<div class="muted">Scanning WiFi… keep still for a few seconds.</div>';
  let done = false, tries = 0;
  const sc = new WifiScanner(scan => {
    if (done) return;
    const ap = {}; for (const r of scan) ap[r.b] = r.l;
    const g = locate(S.map.wifi, ap); tries++;
    if (!g && tries < 3) return;
    done = true; sc.stop(); clearTimeout(tm);
    const f = g && floorOf(g.floor), n = f && nearestPath(f, g.x, g.y);
    if (!n) { box.innerHTML = '<div class="muted">This spot doesn\'t match the WiFi survey. Pick a place instead.</div>'; return; }
    placeMe(f, n); toast(`WiFi puts you on ${bOf(f)?.name || ""} ${f.name.toLowerCase()}. Check the start point.`, 4000);
  });
  if (!sc.start()) { box.innerHTML = '<div class="muted">Allow location for Campnav (Android needs it for WiFi scans), then try again.</div>'; return; }
  const tm = setTimeout(() => { if (!done) { done = true; sc.stop(); box.innerHTML = '<div class="muted">No WiFi results. Turn on WiFi and location, then try again.</div>'; } }, 15000);
}
// Live mode outdoors: a good fix moves the position along the route; steps fill in between fixes.
function liveFix(fx, f) {
  const L = S.live; if (!L || fx.acc > 40 || L.hold >= 0 || L.pos().floor !== f.id) return;
  const [x, y] = toPx(f.geo, fx.lat, fx.lon), st = stride();
  let best = null;
  for (let i = 0; i + 1 < S.v.length; i++) {
    const a = S.v[i], b = S.v[i + 1];
    if (a.floor !== f.id || b.floor !== f.id || b.d < L.s - 15 * st || a.d > L.s + 250 * st) continue;
    const vx = b.x - a.x, vy = b.y - a.y, L2 = vx * vx + vy * vy || 1, t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / L2));
    const d = Math.hypot(a.x + t * vx - x, a.y + t * vy - y) * f.mpp;
    if (!best || d < best.d) best = { d, s: a.d + t * (b.d - a.d) };
  }
  if (!best) return;
  S.logRows.push([Math.round(performance.now()), `gps ${fx.acc.toFixed(0)} ${best.d.toFixed(0)}`]);
  if (best.d > 30) { if (!S.offWarned) { S.offWarned = true; toast("GPS puts you away from the route.", 4000); } return; }
  // Near a building entrance (within 15 m) the route waits for the tap.
  const k = S.v.findIndex((x, i) => i >= L.seg() && L.needsTap(i) && !L.passed.has(i));
  if (k >= 0 && S.v[k].floor === f.id && S.v[k].d - best.s <= 15) best.s = Math.max(best.s, S.v[k].d + 0.01);
  if (best.s > L.s) L.advance(best.s - L.s); else L.setS(best.s);
}

// ---------- live location sharing (published maps, signed in) ----------
let SH = null, shareSent = false;
async function initSharing() {
  $("#peopleBtn").hidden = false;
  $("#peopleBtn").onclick = () => { $("#people").hidden = false; renderPeople(); };
  if (!navigator.onLine) return;
  const cloud = await import("../cloud.js");
  const me = await cloud.me().catch(() => null);
  if (!me) return;
  const { Sharing } = await import("../share.js");
  SH = new Sharing({ campusId: S.map.campus.id, me: me.user.id, name: me.profile?.display_name || "Someone", onChange: () => { draw(); if (!$("#people").hidden) renderPeople(); } });
  try { await SH.start(); } catch (err) { SH = null; return; }
  setInterval(() => {
    if (!SH) return;
    const p = SH.mode !== "off" && myPos();
    if (p) { SH.send(p); shareSent = true; } else if (shareSent) { SH.send(null); shareSent = false; }
    draw();
  }, 3000);
  addEventListener("pagehide", () => SH?.send(null));
}
// Where I am: the live-mode arrow, else the GPS dot on campus.
function myPos() {
  if (S.live) return S.live.pos();
  const d = S.gpsShow && gpsSpot(), f = d && floorOf(d.floor), n = f && nearestPath(f, d.x, d.y);
  return n && n.d <= 45 ? d : null;
}
async function renderPeople() {
  const box = $("#people");
  const head = `<div class="row"><button id="pBack">←</button><b class="grow">Live location</b></div>`;
  if (!SH) {
    box.innerHTML = head + `<p>Sign in to share where you are with friends, or with everyone on this campus, and to see people who share with you.</p><button id="pSign" class="primary">Sign in</button>`;
    $("#pSign").onclick = async () => { await signInDialog({ title: "Sign in to share your location" }); location.reload(); };
  } else {
    const opt = (v, t) => `<label class="opt"><input type="radio" name="mode" value="${v}" ${SH.mode === v ? "checked" : ""}> ${t}</label>`;
    const seen = new Map(SH.visible().map(p => [p.u, p]));
    box.innerHTML = head + `<h3>Share my location</h3>${opt("off", "Off")}${opt("chosen", "With the people I choose")}${opt("campus", `With everyone signed in on ${esc(S.map.name)}`)}
      <p class="muted small">Your position is sent only while Campnav is open, and is never stored. ${SH.mode === "off" ? "" : myPos() ? "Sending now." : "Nothing to send yet: start walking a route, or tap ◎ outdoors."}</p>
      <h3>People I share with</h3>${SH.out.map(r => `<div class="person"><span>${esc(r.viewer_name)}</span><button data-o="${r.owner}" data-v="${r.viewer}">Remove</button></div>`).join("") || '<p class="muted">Nobody yet.</p>'}
      <form id="pAdd" class="row"><input name="email" type="email" placeholder="Their account email" required class="grow"><button class="primary">Add</button></form><p id="pErr" class="muted"></p>
      <h3>Sharing with me</h3>${SH.in.map(r => `<div class="person"><span>${esc(r.owner_name)} <small class="muted">${seen.has(r.owner) ? "on the map now" : "not sharing right now"}</small></span><button data-o="${r.owner}" data-v="${r.viewer}">Stop seeing</button></div>`).join("") || '<p class="muted">Nobody yet.</p>'}
      ${SH.mode === "campus" || SH.visible().length ? `<p class="muted small">${SH.visible().length} ${SH.visible().length === 1 ? "person" : "people"} on the map now.</p>` : ""}`;
    for (const r of box.querySelectorAll("[name=mode]")) r.onchange = () => { SH.setMode(r.value); shareSent = false; renderPeople(); };
    const share = await import("../share.js");
    for (const b of box.querySelectorAll("button[data-o]")) b.onclick = async () => { await share.removeShare(b.dataset.o, b.dataset.v).catch(e => toast(e.message)); await SH.restart(); };
    $("#pAdd").onsubmit = async e => {
      e.preventDefault();
      try {
        const [p] = await share.findPerson(new FormData(e.target).get("email"));
        if (!p) { $("#pErr").textContent = "No Campnav account with that email."; return; }
        await share.addShare(p.id); await SH.restart(); toast(`Sharing with ${p.display_name} when sharing is on "With the people I choose".`, 4000);
      } catch (err) { $("#pErr").textContent = /duplicate/i.test(err.message) ? "You already share with them." : err.message; }
    };
  }
  $("#pBack").onclick = () => { box.hidden = true; };
}

// Drop a map file (or an old Campnav site folder) on the viewer to open it.
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", async e => {
  e.preventDefault();
  const { importFiles, droppedFiles } = await import("../studio/importer.js");
  try { const { id } = await importFiles(await droppedFiles(e.dataTransfer)); location.href = `?local=${encodeURIComponent(id)}`; }
  catch (err) { toast(err.message, 5000); }
});
document.addEventListener("keydown", e => { if (e.code === "Space" && S.live && !e.target.matches("input")) { e.preventDefault(); S.live.step(); } });

init();
