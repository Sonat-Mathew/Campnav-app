// GPS <-> floor-image pixels by a straight (affine) fit to pins: x = a·e + b·n + c, y = d·e + f·n + g,
// where e, n are metres east and north of (lat0, lon0).

const RAD = Math.PI / 180;
const local = (g, lat, lon) => [(lon - g.lon0) * g.kx, (lat - g.lat0) * g.ky];

export function fitGeo(pins) {
  if (pins.length < 3) return null;
  const lat0 = pins.reduce((s, p) => s + p.lat, 0) / pins.length, lon0 = pins.reduce((s, p) => s + p.lon, 0) / pins.length;
  const ky = 111132.954 - 559.822 * Math.cos(2 * lat0 * RAD), kx = 111412.84 * Math.cos(lat0 * RAD) - 93.5 * Math.cos(3 * lat0 * RAD);
  const g = { lat0, lon0, kx, ky };
  const rows = pins.map(p => local(g, p.lat, p.lon));
  const solve = vals => {
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
    rows.forEach(([e, n], i) => { const r = [e, n, 1]; for (let j = 0; j < 3; j++) { v[j] += r[j] * vals[i]; for (let k = 0; k < 3; k++) M[j][k] += r[j] * r[k]; } });
    return solve3(M, v);
  };
  const X = solve(pins.map(p => p.x)), Y = solve(pins.map(p => p.y));
  if (!X || !Y) return null;
  g.a = [...X, ...Y];
  const det = X[0] * Y[1] - X[1] * Y[0];
  if (!det) return null;
  const mpp = 1 / Math.sqrt(Math.abs(det));
  const err = pins.map(p => { const [x, y] = toPx(g, p.lat, p.lon); return Math.hypot(x - p.x, y - p.y) * mpp; });
  return { geo: g, mpp, up: upOf(g), err };
}

function solve3(M, v) {
  const A = M.map((r, i) => [...r, v[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 3; r++) if (r !== c) { const k = A[r][c] / A[c][c]; for (let j = c; j < 4; j++) A[r][j] -= k * A[c][j]; }
  }
  return [0, 1, 2].map(i => A[i][3] / A[i][i]);
}

export function toPx(g, lat, lon) {
  const [e, n] = local(g, lat, lon), a = g.a;
  return [a[0] * e + a[1] * n + a[2], a[3] * e + a[4] * n + a[5]];
}

export function toLatLon(g, x, y) {
  const a = g.a, det = a[0] * a[4] - a[1] * a[3];
  const dx = x - a[2], dy = y - a[5];
  const e = (a[4] * dx - a[1] * dy) / det, n = (-a[3] * dx + a[0] * dy) / det;
  return [g.lat0 + n / g.ky, g.lon0 + e / g.kx];
}

// Compass heading of the image's "up" direction.
export function upOf(g) {
  const a = g.a, det = a[0] * a[4] - a[1] * a[3];
  const e = a[1] / det, n = -a[0] / det; // (0, -1) in pixels, back to east/north
  return (Math.atan2(e, n) / RAD + 360) % 360;
}

// The original Campnav outdoor.json frame: e = (lon−lon0)·kx, n = (lat−lat0)·ky, x = (e−west_m)·ppm, y = (north_m−n)·ppm.
export function fromLegacyGeo(o) {
  const p = o.px_per_m;
  return { lat0: o.lat0, lon0: o.lon0, kx: o.kx, ky: o.ky, a: [p, 0, -o.west_m * p, 0, -p, o.north_m * p] };
}
