// Step detection: the phone's step sensor in the Android app, else the accelerometer
// (smoothed magnitude minus a slow gravity estimate, counted once three steps are in rhythm).
import { native, nativeInfo } from "./native.js";

export const phoneStepSensor = () => !!nativeInfo?.stepSensor;

export class StepDetector {
  constructor({ onStep, log }) {
    this.onStep = onStep; this.log = log || (() => {});
    this.sens = parseFloat(localStorage.getItem("stepSens")) || 1.2;
    this.sig = { lp: 9.8, g: 9.8, armed: true, last: 0, cands: [], t: 0 };
    this._motion = e => this.onMotion(e);
  }
  async start() {
    if (phoneStepSensor() && localStorage.getItem("stepSource") !== "accel") {
      this._ns = () => this.fuse("n", 1);
      addEventListener("nativestep", this._ns);
      if (native.startSteps()) { this.source = "phone"; addEventListener("devicemotion", this._motion); return; }
      removeEventListener("nativestep", this._ns); native.stopSteps(); this._ns = null;
    }
    this.source = "accel";
    try { if (typeof DeviceMotionEvent?.requestPermission === "function") await DeviceMotionEvent.requestPermission(); } catch {}
    addEventListener("devicemotion", this._motion);
  }
  stop() {
    if (this._ns) { removeEventListener("nativestep", this._ns); native.stopSteps(); this._ns = null; }
    removeEventListener("devicemotion", this._motion);
  }
  fuse(src, k) {
    const t = performance.now();
    let b = this.bout;
    if (!b || t - b.last > 3000) b = this.bout = { a: 0, n: 0, out: 0, lead: null, t0: 0 };
    b.last = t; b[src] += k;
    if (src === "n" && !b.t0) b.t0 = t;
    if (src === "n" && b.lead == null && t - b.t0 > 2000) { b.lead = Math.max(0, b.a - b.n); this.log("lead " + b.lead); }
    const want = b.lead == null ? Math.max(b.a, b.n) : b.n + b.lead;
    if (want > b.out) { this.onStep(want - b.out); b.out = want; }
  }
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
      const n = s.cands.length === 3 ? 3 : s.cands.length > 3 ? 1 : 0; // the rhythm is confirmed: count the first three
      if (n) this.source === "phone" ? this.fuse("a", n) : this.onStep(n);
    } else if (!s.armed && x < this.sens * 0.4) s.armed = true;
  }
}
