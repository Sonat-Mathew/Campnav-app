// WiFi fingerprints (Android app only): a survey point stores the mean signal of each access point heard there;
// a new scan is placed at the weighted mean of the closest stored points.
import { native, nativeInfo } from "./native.js";

export const wifiAvailable = () => !!nativeInfo?.wifi;

// Calls onScan([{ b: bssid, l: dBm }]) with each fresh set of results.
export class WifiScanner {
  constructor(onScan) { this.onScan = onScan; this._r = e => this.onScan(e.detail.filter(r => r.age <= 30)); }
  start() { addEventListener("nativewifi", this._r); return native.startWifi(); }
  stop() { removeEventListener("nativewifi", this._r); native.stopWifi(); }
}

// Mean level of each access point heard in at least half of the scans.
export function fingerprint(scans) {
  const seen = new Map();
  for (const s of scans) for (const r of s) { const a = seen.get(r.b) || []; a.push(r.l); seen.set(r.b, a); }
  const ap = {};
  for (const [b, ls] of seen) if (ls.length * 2 >= scans.length) ap[b] = Math.round(ls.reduce((x, y) => x + y, 0) / ls.length);
  return ap;
}

const MISSING = -100;
function distance(a, b) {
  let sum = 0, n = 0, common = 0;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k] ?? MISSING, y = b[k] ?? MISSING;
    if (k in a && k in b) common++;
    sum += (x - y) ** 2; n++;
  }
  return common >= 3 ? Math.sqrt(sum / n) : Infinity;
}

// Best guess { floor, x, y, err } from the k nearest survey points (all on the floor most of them share), or null.
export function locate(points, ap, k = 3) {
  const near = points.map(p => ({ p, d: distance(p.ap, ap) })).filter(x => x.d < Infinity).sort((a, b) => a.d - b.d).slice(0, k);
  if (!near.length) return null;
  const votes = new Map(); for (const x of near) votes.set(x.p.floor, (votes.get(x.p.floor) || 0) + 1 / (x.d + 1));
  const floor = [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const use = near.filter(x => x.p.floor === floor);
  let w = 0, x = 0, y = 0; for (const u of use) { const k2 = 1 / (u.d + 1) ** 2; w += k2; x += u.p.x * k2; y += u.p.y * k2; }
  return { floor, x: x / w, y: y / w, err: near[0].d };
}
