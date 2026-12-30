// Live mode: position = distance along the planned route, moved by step counting.
// Compass turns snap the position to route corners. Stairs and lifts wait for a tap.
import { bearing, angleDiff } from "../core/directions.js";
import { StepDetector } from "../ui/steps.js";
import { native } from "../ui/native.js";

export class Live {
  constructor({ v, stride, floorUp, onUpdate, onHold, onOffRoute, log }) {
    Object.assign(this, { v, stride, floorUp, onUpdate, onHold, onOffRoute, log: log || (() => {}) });
    this.s = 0; this.steps = 0; this.hold = -1; this.passed = new Set();
    this.heading = null; this.offset = null; this.calib = []; this.offFloor = null;
    this.rev = 0; this.bad = 0; this.mute = 0;
    this.corners = [];
    for (let k = 1; k < v.length - 1; k++) {
      const a = v[k - 1], b = v[k], c = v[k + 1];
      if (a.floor !== b.floor || b.floor !== c.floor || Math.hypot(b.x - a.x, b.y - a.y) < 0.5 || Math.hypot(c.x - b.x, c.y - b.y) < 0.5) continue;
      const turn = angleDiff(bearing(a, b), bearing(b, c));
      if (Math.abs(turn) >= 35) this.corners.push({ d: b.d, turn, out: bearing(b, c) });
    }
    this.det = new StepDetector({ onStep: n => this.step(n), log: this.log });
    this.turn = { ref: null, active: false, start: 0, stable: 0, prev: null, lastStep: 0 };
    this.buzzed = new Set();
    this._orient = e => this.onOrient(e);
  }

  async start() {
    await this.det.start();
    try { if (typeof DeviceOrientationEvent?.requestPermission === "function") await DeviceOrientationEvent.requestPermission(); } catch {}
    if ("ondeviceorientationabsolute" in window) addEventListener("deviceorientationabsolute", this._orient);
    else addEventListener("deviceorientation", this._orient);
    native?.keepAwake(true);
    try { this.wake = await navigator.wakeLock?.request("screen"); } catch {}
    this._vis = async () => { if (document.visibilityState === "visible" && this.wake?.released !== false) { try { this.wake = await navigator.wakeLock?.request("screen"); } catch {} } };
    document.addEventListener("visibilitychange", this._vis);
    this.timer = setInterval(() => { this.checkTurn(); this.onUpdate?.(this.pos()); }, 300);
    this.update();
  }
  stop() {
    this.det.stop();
    removeEventListener("deviceorientationabsolute", this._orient);
    removeEventListener("deviceorientation", this._orient);
    document.removeEventListener("visibilitychange", this._vis);
    clearInterval(this.timer);
    try { this.wake?.release(); } catch {}
    native?.keepAwake(false);
  }

  // ---- sensors ----
  get sens() { return this.det.sens; }
  set sens(v) { this.det.sens = v; }
  onOrient(e) {
    let h = null;
    if (e.webkitCompassHeading != null) h = e.webkitCompassHeading;
    else if (e.absolute && e.alpha != null) h = (360 - e.alpha) % 360;
    if (h == null) return;
    const so = screen.orientation?.angle || 0;
    h = (h + so) % 360;
    this.heading = this.heading == null ? h : (this.heading + angleDiff(this.heading, h) * 0.3 + 360) % 360;
  }

  // ---- position ----
  seg(s = this.s) {
    const v = this.v;
    if (this.hold >= 0 && s === this.s) return this.hold;
    let i = 0; while (i < v.length - 2 && v[i + 1].d <= s) i++;
    return i;
  }
  pos() {
    const v = this.v, i = this.seg();
    const a = v[i], b = v[i + 1] || a;
    if (a.floor !== b.floor) {
      const half = (a.d + b.d) / 2;
      const p = this.hold === i || this.isBridge(i) || this.s < half ? a : b;
      return { floor: p.floor, x: p.x, y: p.y, i, bearing: this.lastBearing ?? 0 };
    }
    const t = b.d > a.d ? Math.min(1, Math.max(0, (this.s - a.d) / (b.d - a.d))) : 0;
    const br = Math.hypot(b.x - a.x, b.y - a.y) > 0.5 ? bearing(a, b) : (this.lastBearing ?? 0);
    this.lastBearing = br;
    return { floor: a.floor, x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), i, bearing: br };
  }
  isBridge(i) { const b = this.v[i + 1]; return !!b && this.v[i].floor !== b.floor && !this.needsTap(i); }
  nearBridge(back, ahead) {
    const lo = this.s - back * this.stride, hi = this.s + ahead * this.stride;
    for (let i = 0; i + 1 < this.v.length; i++) if (this.isBridge(i) && this.v[i + 1].d >= lo && this.v[i].d <= hi) return true;
    return false;
  }
  bridgeAhead() {
    if (this.autoBridge) return -1;
    for (let i = this.seg(); i + 1 < this.v.length; i++) {
      if (this.v[i].d > this.s + 5 * this.stride || (this.needsTap(i) && !this.passed.has(i))) return -1;
      if (this.isBridge(i) && !this.passed.has(i)) return i;
    }
    return -1;
  }
  needsTap(i) { const a = this.v[i], b = this.v[i + 1]; return b && a.floor !== b.floor && (b.edge?.kind === "stairs" || b.edge?.kind === "lift" || b.edge?.kind === "entrance" || a.node.type === "stairs" || a.node.type === "lift"); }
  step(n = 1) {
    for (let k = 0; k < n; k++) {
      this.steps++;
      this.turn.lastStep = performance.now();
      if (this.backwards()) continue;
      this.rev = 0;
      this.calibrate();
      this.advance(this.stride);
    }
  }
  nearCorner(steps) { return this.corners.some(c => Math.abs(c.d - this.s) < steps * this.stride); }
  // Compass heading in the floor image's frame (0 = up the image), or null.
  mapHeading() { this.syncOffset(); return this.heading == null || this.offset == null ? null : (this.heading - this.offset + 360) % 360; }
  // A step taken facing back along the route, with no nearby part of the route going that way, moves the arrow back.
  backwards() {
    const f = this.mapHeading(); if (f == null || this.hold >= 0 || this.nearBridge(0, 0)) return false;
    const p = this.pos();
    if (Math.abs(angleDiff(p.bearing, f)) <= 135) return false;
    const win = 4 * this.stride, v = this.v;
    for (let i = 0; i + 1 < v.length; i++) {
      const a = v[i], b = v[i + 1];
      if (a.floor !== b.floor || b.d < this.s - win || a.d > this.s + win || Math.hypot(b.x - a.x, b.y - a.y) < 0.5) continue;
      if (Math.abs(angleDiff(bearing(a, b), f)) <= 45) return false;
    }
    let min = 0; for (const i of this.passed) min = Math.max(min, this.v[i + 1].d);
    this.rev++; this.s = Math.max(this.s - this.stride, min);
    this.log("step-backwards"); this.update();
    return true;
  }
  // "Turn around": facing well away from the route, not right at a corner (a lower bar once walking backwards).
  wrongWay() {
    const f = this.facing();
    if (f == null || this.nearCorner(4) || this.hold >= 0 || this.nearBridge(0, 0)) return false;
    return Math.abs(f) > (this.rev ? 100 : 120);
  }
  onRoute() { this.bad = 0; this.mute = 20; }
  advance(dm) {
    if (this.hold >= 0) return;
    let s = Math.min(this.s + dm, this.v[this.v.length - 1].d);
    for (let i = this.seg(); i < this.v.length - 1; i++) {
      if (this.v[i].d > s) break;
      if (this.needsTap(i) && !this.passed.has(i)) { s = this.v[i].d; this.hold = i; this.log("hold " + i); this.onHold?.(i); break; }
      if (!this.autoBridge && this.isBridge(i) && !this.passed.has(i) && s >= this.v[i + 1].d) { s = this.v[i + 1].d - 1e-6; this.hold = i; this.log("hold bridge " + i); this.onHold?.(i); break; }
    }
    this.s = s;
    this.update();
  }
  confirmFloor() {
    const i = this.hold >= 0 ? this.hold : this.bridgeAhead();
    if (i < 0) return;
    this.passed.add(i);
    this.s = this.v[i + 1].d;
    this.hold = -1; this.log(this.isBridge(i) ? "bridge-done" : "stairs-done");
    this.calib = [];
    this.update();
  }
  setS(s) { this.s = Math.max(0, Math.min(s, this.v[this.v.length - 1].d)); this.hold = -1; this.update(); }

  // Compass offset (heading of the image's "up"): the floor's known direction, set on each floor change,
  // else learned after 5 steady steps along a straight part. Corrected a little on every good step and at corner snaps.
  syncOffset() {
    const f = this.pos().floor;
    if (f === this.offFloor) return;
    this.offFloor = f; this.calib = [];
    const up = this.floorUp(f);
    this.offset = up ?? null;
    if (up != null) this.log("direction-known " + up);
  }
  expected(p) { this.syncOffset(); return this.offset == null ? null : (this.offset + p.bearing) % 360; }
  calibrate() {
    if (this.heading == null) return;
    this.syncOffset();
    const p = this.pos(), a = this.v[p.i], b = this.v[p.i + 1];
    if (this.offset == null) {
      if (!b || a.floor !== b.floor || b.d - a.d < 3) { this.calib = []; return; }
      this.calib.push((this.heading - p.bearing + 360) % 360);
      if (this.calib.length > 5) this.calib.shift();
      const c = this.calib[4];
      if (this.calib.length === 5 && this.calib.every(x => Math.abs(angleDiff(c, x)) < 25)) { this.offset = c; this.log("calibrated " + c.toFixed(0)); }
    } else if (!this.nearBridge(2, 2)) {
      const d = angleDiff((this.offset + p.bearing) % 360, this.heading);
      if (Math.abs(d) < 40) { this.offset = (this.offset + 0.05 * d + 360) % 360; this.bad = 0; }
      else if (!this.nearCorner(6) && !this.turn.active && Math.abs(d) <= 135) this.bad++;
      if (this.bad >= 5 && !this.mute) { this.mute = 999; this.log("off-route"); this.onOffRoute?.(); }
    }
    if (this.mute > 0) this.mute--;
  }
  // Turn detection: a settled heading change of 50°+ moves the position toward a matching route corner.
  checkTurn() {
    const h = this.heading; if (h == null) return;
    const T = this.turn;
    if (T.ref == null) { T.ref = h; T.prev = h; return; }
    const ch = Math.abs(angleDiff(T.prev, h)); T.prev = h;
    if (!T.active) { if (Math.abs(angleDiff(T.ref, h)) > 25) { T.active = true; T.stable = 0; } else T.ref = h; return; }
    T.stable = ch < 5 ? T.stable + 1 : 0;
    if (T.stable < 2) return;
    const net = angleDiff(T.ref, h); T.active = false; T.ref = h;
    if (Math.abs(net) < 50 || performance.now() - T.lastStep > 3000 || this.hold >= 0 || this.nearBridge(4, 8)) return;
    const maxAhead = 8 * this.stride, maxBack = 3 * this.stride;
    let best = null;
    for (const c of this.corners) {
      if (c.d < this.s - maxBack || c.d > this.s + maxAhead) continue;
      if (Math.sign(c.turn) !== Math.sign(net) || Math.abs(c.turn - net) > 60) continue;
      if (!best || Math.abs(c.d - this.s) < Math.abs(best.d - this.s)) best = c;
    }
    if (!best) { this.log("turn-no-corner " + net.toFixed(0)); return; }
    this.s += (best.d - this.s) * 0.7;
    if (this.offset != null) { this.offset = (this.offset + 0.3 * angleDiff((this.offset + best.out) % 360, h) + 360) % 360; this.bad = 0; }
    this.log("snap " + best.d.toFixed(1));
    this.update();
  }
  facing() {
    if (this.heading == null) return null;
    const p = this.pos(), ex = this.expected(p);
    return ex == null ? null : angleDiff(ex, this.heading);
  }
  update() { this.buzz(); this.onUpdate?.(this.pos()); }
  buzz() {
    const ahead = 3 * this.stride;
    for (let k = this.seg() + 1; k < this.v.length; k++) {
      const b = this.v[k]; if (b.d - this.s > ahead) break;
      if (b.event && !this.buzzed.has(k)) { this.buzzed.add(k); try { navigator.vibrate?.(120); } catch {} }
    }
  }
}
