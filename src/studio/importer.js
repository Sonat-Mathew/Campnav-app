// Import map files into this device's projects: a .campnav.json, or the original Campnav site files
// (data/graph.json, data/outdoor.json and the floor images). Returns the new project id.
import * as store from "./store.js";
import { uid } from "../core/map.js";
import { fromLegacy } from "../core/legacy.js";

export async function importFiles(files) {
  files = [...files];
  const byName = new Map(files.map(f => [f.name.toLowerCase(), f]));
  const graph = byName.get("graph.json");
  if (graph) {
    const outdoor = byName.get("outdoor.json");
    const m = fromLegacy(JSON.parse(await graph.text()), outdoor ? JSON.parse(await outdoor.text()) : null, "Imported campus");
    const missing = [];
    for (const f of m.floors) {
      const file = byName.get(f.imageFile.split("/").pop().toLowerCase());
      if (file) await store.put("images", f.id, file); else missing.push(f.imageFile);
      delete f.imageFile;
    }
    for (const p of missing) m.issues.push({ id: uid("i_"), floor: m.floors.find(f => p.endsWith(f.id + ".png") || p.endsWith(f.id + ".jpg"))?.id, kind: "no-image", msg: `Floor image ${p} wasn't among the files.` });
    await store.put("projects", m.id, m);
    return { id: m.id, missing };
  }
  const json = files.find(f => /\.json$/i.test(f.name));
  if (!json) throw new Error("Choose a .campnav.json file, or graph.json + outdoor.json + the floor images.");
  const m = JSON.parse(await json.text());
  if (m.format !== "campnav-map/1") throw new Error(`${json.name} isn't a Campnav map file.`);
  m.id = uid(); delete m.cloud;
  for (const f of m.floors) {
    if (typeof f.image === "string" && f.image.startsWith("data:")) { await store.put("images", f.id, await (await fetch(f.image)).blob()); delete f.image; }
  }
  await store.put("projects", m.id, m);
  return { id: m.id, missing: [] };
}

// Files from a drop, including the contents of dropped folders.
export async function droppedFiles(dt) {
  const out = [];
  const walk = entry => new Promise(res => {
    if (entry.isFile) entry.file(f => { out.push(f); res(); }, () => res());
    else if (entry.isDirectory) { const r = entry.createReader(); const all = []; const read = () => r.readEntries(async es => { if (!es.length) { for (const e of all) await walk(e); res(); } else { all.push(...es); read(); } }, () => res()); read(); }
    else res();
  });
  const entries = [...dt.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) { for (const e of entries) await walk(e); return out; }
  return [...dt.files];
}
