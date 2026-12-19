// Live mode: position = distance along the planned route, moved by step counting.
// Compass turns snap the position to route corners. Stairs and lifts wait for a tap.
import { bearing, angleDiff } from "../core/directions.js";

export class Live {
  constructor({ v, stride, floorUp, onUpdate, onHold, log }) {
    Object.assign(this, { v, stride, floorUp, onUpdate, onHold, log: log || (() => {}) });
    this.s = 0; this.steps = 0; this.hold = -1; this.passed = new Set();
    this.heading = null; this.offset = null; this.calib = [];
    this.sens = parseFloat(localStorage.getItem("stepSens")) || 1.2;
    this.sig = { lp: 9.8, g: 9.8, armed: true, last: 0, cands: [], t: 0 };
    this.turn = { ref: null, active: false, start: 0, stable: 0, prev: null, lastStep: 0 };
    this.buzzed = new Set();
    this._motion = e => this.onMotion(e);
    this._orient = e => this.onOrient(e);
  }

  async start() {
    try { if (typeof DeviceMotionEvent?.requestPermission === "function") await DeviceMotionEvent.requestPermission(); } catch {}
    try { if (typeof DeviceOrientationEvent?.requestPermission === "function") await DeviceOrientationEvent.requestPermission(); } catch {}
    addEventListener("devicemotion", this._motion);
    if ("ondeviceorientationabsolute" in window) addEventListener("deviceorientationabsolute", this._orient);
    else addEventListener("deviceorientation", this._orient);
    try { this.wake = await navigator.wakeLock?.request("screen"); } catch {}
    this._vis = async () => { if (document.visibilityState === "visible" && this.wake?.released !== false) { try { this.wake = await navigator.wakeLock?.request("screen"); } catch {} } };
    document.addEventListener("visibilitychange", this._vis);
    this.timer = setInterval(() => this.checkTurn(), 300);
    this.update();
  }
  stop() {
    removeEventListener("devicemotion", this._motion);
    removeEventListener("deviceorientationabsolute", this._orient);
    removeEventListener("deviceorientation", this._orient);
    document.removeEventListener("visibilitychange", this._vis);
    clearInterval(this.timer);
    try { this.wake?.release(); } catch {}
  }

  // ---- sensors ----
  onMotion(e) {
    const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
    const t = e.timeStamp / 1000, s = this.sig;
    const dt = s.t ? Math.min(0.2, t - s.t) : 0.02; s.t = t;
    const m = Math.hypot(a.x, a.y, a.z);
    s.lp += (m - s.lp) * (dt / (0.04 + dt));
    s.g += (m - s.g) * (dt / (2 + dt));
    const x = s.lp - s.g;
    const r = e.rotationRate, spin = r ? Math.hypot(r.alpha || 0, r.beta || 0, r.gamma || 0) : 0;
    if (s.armed && x > this.sens) {
      s.armed = false;
      if (spin > 200) { this.log("twist-ignored"); return; }
      if (t - s.last < 0.3) return;
      if (t - s.last > 1.5) s.cands = [];
      s.last = t; s.cands.push(t);
      if (s.cands.length === 3) for (let k = 0; k < 3; k++) this.step(); // the rhythm is confirmed: count the first three
      else if (s.cands.length > 3) this.step();
    } else if (!s.armed && x < this.sens * 0.4) s.armed = true;
  }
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
    let i = 0; while (i < v.length - 2 && v[i + 1].d <= s) i++;
    return i;
  }
  pos() {
    const v = this.v, i = this.seg();
    const a = v[i], b = v[i + 1] || a;
    if (a.floor !== b.floor) {
      const half = (a.d + b.d) / 2;
      const p = this.s < half ? a : b;
      return { floor: p.floor, x: p.x, y: p.y, i, bearing: this.lastBearing ?? 0 };
    }
    const t = b.d > a.d ? Math.min(1, Math.max(0, (this.s - a.d) / (b.d - a.d))) : 0;
    const br = Math.hypot(b.x - a.x, b.y - a.y) > 0.5 ? bearing(a, b) : (this.lastBearing ?? 0);
    this.lastBearing = br;
    return { floor: a.floor, x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), i, bearing: br };
  }
  needsTap(i) { const a = this.v[i], b = this.v[i + 1]; return b && a.floor !== b.floor && (b.edge?.kind === "stairs" || b.edge?.kind === "lift" || b.edge?.kind === "entrance" || a.node.type === "stairs" || a.node.type === "lift"); }
  step(n = 1) {
    this.steps += n;
    this.turn.lastStep = performance.now();
    this.calibrate();
    this.advance(this.stride * n);
  }
  advance(dm) {
    if (this.hold >= 0) return;
    let s = Math.min(this.s + dm, this.v[this.v.length - 1].d);
    for (let i = this.seg(); i < this.v.length - 1; i++) {
      if (this.v[i].d > s) break;
      if (this.needsTap(i) && !this.passed.has(i)) { s = this.v[i].d; this.hold = i; this.log("hold " + i); this.onHold?.(i); break; }
    }
    this.s = s;
    this.update();
  }
  confirmFloor() {
    if (this.hold < 0) return;
    this.passed.add(this.hold);
    this.s = this.v[this.hold + 1].d;
    this.hold = -1; this.log("stairs-done");
    this.offset = null; this.calib = [];
    this.update();
  }
  setS(s) { this.s = Math.max(0, Math.min(s, this.v[this.v.length - 1].d)); this.hold = -1; this.update(); }

  // Compass offset: from the floor's known direction, else learned after 5 steady steps along a straight part.
  expected(p) {
    const up = this.floorUp(p.floor);
    if (up != null) return (up + p.bearing) % 360;
    if (this.offset != null) return (this.offset + p.bearing) % 360;
    return null;
  }
  calibrate() {
    if (this.heading == null) return;
    const p = this.pos();
    if (this.floorUp(p.floor) != null) return;
    const i = p.i, a = this.v[i], b = this.v[i + 1];
    if (!b || a.floor !== b.floor || b.d - a.d < 3) { this.calib = []; return; }
    this.calib.push((this.heading - p.bearing + 360) % 360);
    if (this.calib.length > 5) this.calib.shift();
    if (this.calib.length === 5 && this.offset == null) {
      const c = this.calib[0];
      if (this.calib.every(x => Math.abs(angleDiff(c, x)) < 25)) { this.offset = c; this.log("calibrated " + c.toFixed(0)); }
    } else if (this.offset != null && Math.abs(angleDiff(this.offset, this.calib[this.calib.length - 1])) < 40) {
      this.offset = (this.offset + angleDiff(this.offset, this.calib[this.calib.length - 1]) * 0.05 + 360) % 360;
    }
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
    if (Math.abs(net) < 50 || performance.now() - T.lastStep > 3000 || this.hold >= 0) return;
    const v = this.v, maxAhead = 8 * this.stride, maxBack = 3 * this.stride;
    let best = null;
    for (let k = 1; k < v.length - 1; k++) {
      const a = v[k - 1], b = v[k], c = v[k + 1];
      if (a.floor !== b.floor || b.floor !== c.floor) continue;
      if (b.d < this.s - maxBack || b.d > this.s + maxAhead) continue;
      const rt = angleDiff(bearing(a, b), bearing(b, c));
      if (Math.abs(rt) < 35 || Math.sign(rt) !== Math.sign(net) || Math.abs(rt - net) > 60) continue;
      if (!best || Math.abs(b.d - this.s) < Math.abs(best.d - this.s)) best = b;
    }
    if (!best) { this.log("turn-no-corner " + net.toFixed(0)); return; }
    this.s += (best.d - this.s) * 0.7;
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
