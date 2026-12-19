// Load a map: ?c=<campus link name> (published), ?local=<id> (studio draft on this device) or ?map=<url to .campnav.json>.
import * as store from "../studio/store.js";

const cacheKey = slug => new URL(`__maps/${encodeURIComponent(slug)}.json`, location.href).href;

export async function loadMap() {
  const q = new URLSearchParams(location.search);
  if (q.get("c")) return loadCampus(q.get("c"));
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

// Published map, kept on the device so it opens offline next time.
async function loadCampus(slug) {
  const caches_ = "caches" in self ? await caches.open("campnav-maps") : null;
  try {
    if (!navigator.onLine) throw new Error("offline");
    const cloud = await import("../cloud.js");
    const c = await cloud.campusBySlug(slug);
    if (!c || !c.published_version || c.hidden) throw Object.assign(new Error("This campus map isn't available."), { gone: true });
    const m = await cloud.loadPublished(c);
    m.campus = c;
    await caches_?.put(cacheKey(slug), new Response(JSON.stringify(m), { headers: { "content-type": "application/json" } }));
    if (caches_) caches.open("campnav-images").then(ic => { for (const f of m.floors) if (f.url) ic.match(f.url).then(hit => hit || ic.add(f.url)).catch(() => {}); });
    return m;
  } catch (err) {
    if (err.gone) { await caches_?.delete(cacheKey(slug)); throw err; }
    const hit = await caches_?.match(cacheKey(slug));
    if (hit) { const m = await hit.json(); m.offline = true; return m; }
    throw new Error(navigator.onLine ? `Couldn't load the map: ${err.message}` : "You're offline and this map hasn't been opened on this device before.");
  }
}
