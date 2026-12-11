// IndexedDB storage for projects and floor images (local, before publishing).
const DB = "campnav-studio", VER = 1;
let dbp;
function db() {
  dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("projects"); d.createObjectStore("images"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(store, mode); const r = fn(t.objectStore(store)); t.oncomplete = () => res(r?.result); t.onerror = () => rej(t.error); });
}
export const put = (store, key, val) => tx(store, "readwrite", s => s.put(val, key));
export const get = (store, key) => tx(store, "readonly", s => s.get(key));
export const del = (store, key) => tx(store, "readwrite", s => s.delete(key));
export const keys = (store) => tx(store, "readonly", s => s.getAllKeys());
