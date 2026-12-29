// Offline support: app files network-first (fresh when online, cached for offline); floor images cache-first.
const APP = "campnav-app-v5", IMG = "campnav-images";
const SHELL = ["./", "index.html", "src/ui/style.css", "src/viewer/viewer.css", "src/viewer/app.js", "src/viewer/load.js", "src/viewer/live.js", "src/viewer/home.js",
  "src/ui/mapview.js", "src/ui/account.js", "src/ui/gps.js", "src/ui/steps.js", "src/ui/native.js", "src/ui/wifi.js", "src/core/map.js", "src/core/geo.js", "src/core/directions.js", "src/cloud.js", "src/share.js", "src/config.js", "src/studio/store.js", "vendor/supabase.js"];

self.addEventListener("install", e => { e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("campnav-app-") && k !== APP).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET") return;
  const u = new URL(r.url);
  if (u.pathname.includes("/storage/v1/object/public/maps/")) {
    e.respondWith(caches.open(IMG).then(async c => (await c.match(r)) || fetch(r).then(res => { if (res.ok) c.put(r, res.clone()); return res; })));
    return;
  }
  if (u.origin !== location.origin || u.pathname.includes("/vendor/mupdf/")) return;
  e.respondWith(fetch(r, { cache: "no-cache" }).then(res => { if (res.ok) { const copy = res.clone(); caches.open(APP).then(c => c.put(r, copy)); } return res; })
    .catch(() => caches.match(r, { ignoreSearch: u.pathname.endsWith("/") || u.pathname.endsWith("index.html") })));
});
