import { test } from "node:test";
import assert from "node:assert/strict";
import { fromLegacy, LEGACY_STRIDE } from "../src/core/legacy.js";
import { route } from "../src/core/map.js";

test("old Campnav step counts survive the conversion", () => {
  const graph = {
    version: "x", floors: [{ id: "C_1", block: "C", label: "First floor", image: "floors/C_1.png", w: 100, h: 100, scale: 0.5, up: 220 }, { id: "C_2", block: "C", label: "Second floor", image: "floors/C_2.png", w: 100, h: 100, scale: 0.5 }],
    nodes: [{ id: "C_1_C215", floor: "C_1", name: "C215 Class room", type: "room", x: 0, y: 0 }, { id: "C_1_S1", floor: "C_1", type: "stairs", x: 40, y: 0 }, { id: "C_2_S1", floor: "C_2", type: "stairs", x: 40, y: 0 }, { id: "C_2_C315", floor: "C_2", name: "C315 Lab", type: "room", x: 40, y: 30 }],
    edges: [{ a: "C_1_C215", b: "C_1_S1" }, { a: "C_1_S1", b: "C_2_S1", w: 26 }, { a: "C_2_S1", b: "C_2_C315", w: 9 }],
  };
  const m = fromLegacy(graph, null);
  const r = route(m, "C_1_C215", "C_2_C315");
  assert.ok(Math.abs(r.length / LEGACY_STRIDE - (40 * 0.5 + 26 + 9)) < 1e-6);
  const n = m.nodes.find(x => x.id === "C_1_C215");
  assert.equal(n.ref, "C215"); assert.equal(n.name, "Class room");
  assert.equal(m.edges.find(e => e.a === "C_1_S1").kind, "stairs");
  assert.equal(m.floors[0].up, 220); assert.equal(m.floors[1].level, 2);
});
