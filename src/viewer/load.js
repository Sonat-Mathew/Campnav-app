// Load a map: ?local=<id> (studio draft on this device) or ?map=<url to .campnav.json>.
import * as store from "../studio/store.js";

export async function loadMap() {
  const q = new URLSearchParams(location.search);
  if (q.get("local")) {
    const m = await store.get("projects", q.get("local"));
    if (!m) throw new Error("That draft isn't on this device.");
    for (const f of m.floors) { const b = await store.get("images", f.id); f.url = b ? URL.createObjectURL(b) : ""; }
    return m;
  }
  if (q.get("map")) {
    const url = new URL(q.get("map"), location.href);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Map not found (${res.status})`);
    const m = await res.json();
    for (const f of m.floors) f.url = f.image ? new URL(f.image, url).href : "";
    return m;
  }
  return null;
}
