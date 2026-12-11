import * as mupdf from "../../vendor/mupdf/mupdf.js";
import { processPdf } from "../pipeline/index.js";

self.onmessage = (ev) => {
  const { id, bytes, name } = ev.data;
  try {
    const floors = processPdf(mupdf, new Uint8Array(bytes), name, (i, n) => self.postMessage({ id, progress: [i, n] }));
    self.postMessage({ id, floors }, floors.map(f => f.image.buffer));
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
self.postMessage({ ready: true });
