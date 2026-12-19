// Thin wrapper over watchPosition. fix = { lat, lon, acc (m), t (ms) }.
export class Gps {
  constructor({ onFix, onError } = {}) { this.onFix = onFix; this.onError = onError; this.fix = null; this.id = null; }
  get on() { return this.id != null; }
  start() {
    if (this.on) return;
    if (!navigator.geolocation) { this.onError?.({ code: 0, message: "This browser has no location." }); return; }
    this.id = navigator.geolocation.watchPosition(
      p => { this.fix = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }; this.onFix?.(this.fix); },
      err => this.onError?.(err),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  stop() { if (this.on) navigator.geolocation.clearWatch(this.id); this.id = null; }
  // A fix no older than maxAge ms and no worse than maxAcc m, waiting up to wait ms.
  get(maxAge = 10000, maxAcc = 40, wait = 20000) {
    const good = f => f && Date.now() - f.t <= maxAge && f.acc <= maxAcc;
    if (good(this.fix)) return Promise.resolve(this.fix);
    const was = this.on; this.start();
    return new Promise(res => {
      const prev = this.onFix, done = f => { this.onFix = prev; clearTimeout(tm); if (!was) this.stop(); res(f); };
      const tm = setTimeout(() => done(null), wait);
      this.onFix = f => { prev?.(f); if (good(f)) done(f); };
    });
  }
}
// What went wrong, in words for a location card.
export function gpsProblem(err, fix) {
  if (err?.code === 1) return "Location is blocked for this site. Allow it in the browser's site settings, then try again.";
  if (err?.code === 2) return "Your phone can't find its location. Turn on location (GPS) and try again.";
  if (err?.code === 3) return "No location yet. Move into the open and try again.";
  if (err) return err.message || "Location isn't available.";
  if (fix && fix.acc > 1500) return "Only approximate location is shared. Allow precise location for this site.";
  return null;
}
