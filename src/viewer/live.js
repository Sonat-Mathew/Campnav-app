// Live mode: position = distance along the planned route, moved by step counting.
// Compass turns snap the position to route corners. Stairs and lifts wait for a tap.
import { bearing, angleDiff } from "../core/directions.js";
import { StepDetector } from "../ui/steps.js";
import { native } from "../ui/native.js";

export class Live {
  constructor({ v, stride, floorUp, onUpdate, onHold, log }) {
    Object.assign(this, { v, stride, floorUp, onUpdate, onHold, log: log || (() => {}) });
    this.s = 0; this.steps = 0; this.hold = -1; this.passed = new Set();
    this.heading = null; this.offset = null; this.calib = [];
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
    this.timer = setInterval(() => this.checkTurn(), 300);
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
      const p = this.hold === i || this.s < half ? a : b;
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
