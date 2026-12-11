// Runs the draft pipeline on real floor plans. Set PLANS_DIR to a folder of vector PDFs; skipped otherwise.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as mupdf from "../vendor/mupdf/mupdf.js";
import { processPdf } from "../src/pipeline/index.js";

const dir = process.env.PLANS_DIR;
const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith(".pdf")) : [];

test("draft pipeline finds floors, rooms and corridors", { skip: !files.length && "PLANS_DIR not set" }, () => {
  for (const f of files) {
    const floors = processPdf(mupdf, fs.readFileSync(path.join(dir, f)), f);
    assert.ok(floors.length > 0, `${f}: no floors`);
    for (const fl of floors) {
      const rooms = fl.nodes.filter(n => n.type === "room" || n.type === "toilet").length;
      const corr = fl.nodes.filter(n => n.type === "passage").length;
      console.log(`${f} ${fl.title?.name}: ${rooms} rooms, ${corr} corridor points, ${fl.issues.length} problems`);
      assert.ok(rooms > 0 && corr > 0, `${f} ${fl.title?.name}`);
    }
  }
});
