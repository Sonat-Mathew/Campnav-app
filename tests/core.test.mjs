import { test } from "node:test";
import assert from "node:assert/strict";
import { route, index, search, checks } from "../src/core/map.js";
import { routeLine, directions } from "../src/core/directions.js";

const map = {
  format: "campnav-map/1", name: "T", buildings: [{ id: "b", name: "A Block" }],
  floors: [{ id: "g", building: "b", name: "Ground floor", level: 0, w: 100, h: 100, mpp: 0.1 }, { id: "f", building: "b", name: "First floor", level: 1, w: 100, h: 100, mpp: 0.1 }],
  nodes: [
    { id: "r1", floor: "g", x: 0, y: 0, type: "room", ref: "A101", name: "Class" },
    { id: "p1", floor: "g", x: 0, y: 50, type: "passage" },
    { id: "s0", floor: "g", x: 50, y: 50, type: "stairs" },
    { id: "s1", floor: "f", x: 50, y: 50, type: "stairs" },
    { id: "p2", floor: "f", x: 50, y: 0, type: "passage" },
    { id: "r2", floor: "f", x: 90, y: 0, type: "room", ref: "A201" },
    { id: "t", floor: "g", x: 0, y: 90, type: "toilet" },
  ],
  edges: [{ a: "r1", b: "p1" }, { a: "p1", b: "s0" }, { a: "s0", b: "s1", kind: "stairs" }, { a: "s1", b: "p2" }, { a: "p2", b: "r2" }, { a: "p1", b: "t", closed: true }],
};

test("routes across floors with metre lengths", () => {
  const r = route(map, "r1", "r2");
  assert.deepEqual(r.path, ["r1", "p1", "s0", "s1", "p2", "r2"]);
  assert.ok(Math.abs(r.length - (5 + 5 + 12 + 5 + 4)) < 1e-9);
});

test("closed links are not used", () => {
  assert.equal(route(map, "r1", "t"), null);
});

test("directions name the turns and the stairs", () => {
  const idx = index(map), r = route(map, "r1", "r2", {}, idx);
  const d = directions(map, idx, routeLine(map, r, idx)).map(x => x.text);
  assert.equal(d[0], "Start at A101 Class");
  assert.ok(d.some(t => /stairs up to the first floor/.test(t)));
  assert.ok(d.some(t => /turn right/.test(t)), d.join(" | "));
  assert.match(d[d.length - 1], /arrive at A201/);
});

test("search matches number, name and floor words", () => {
  assert.deepEqual(search(map, "a101").map(n => n.id), ["r1"]);
  assert.deepEqual(search(map, "first a201").map(n => n.id), ["r2"]);
});

test("checks report the unreachable toilet", () => {
  assert.ok(checks(map).some(c => c.node === "t" && c.kind === "unreachable"));
});

test("GPS fit recovers a rotated, scaled map", async () => {
  const { fitGeo, toPx, toLatLon } = await import("../src/core/geo.js");
  const lat0 = 9.951, lon0 = 76.629, kx = 109645, ky = 110574, rot = 40 * Math.PI / 180, ppm = 2.5;
  const truth = (lat, lon) => { const e = (lon - lon0) * kx, n = (lat - lat0) * ky; const u = e * Math.cos(rot) - n * Math.sin(rot), v = e * Math.sin(rot) + n * Math.cos(rot); return [500 + u * ppm, 400 - v * ppm]; };
  const pins = [[0, 0], [0.001, 0.0005], [-0.0008, 0.0012], [0.0004, -0.001]].map(([a, b]) => { const [x, y] = truth(lat0 + a, lon0 + b); return { x, y, lat: lat0 + a, lon: lon0 + b }; });
  const r = fitGeo(pins);
  assert.ok(Math.abs(r.mpp - 1 / ppm) < 0.01);
  assert.ok(Math.max(...r.err) < 0.5);
  const [x, y] = toPx(r.geo, lat0 + 0.0003, lon0 + 0.0002), [tx, ty] = truth(lat0 + 0.0003, lon0 + 0.0002);
  assert.ok(Math.hypot(x - tx, y - ty) < 2);
  const [la, lo] = toLatLon(r.geo, x, y);
  assert.ok(Math.abs(la - lat0 - 0.0003) < 1e-6 && Math.abs(lo - lon0 - 0.0002) < 1e-6);
  assert.ok(Math.abs(((r.up - 40 + 540) % 360) - 180) < 1);
});
