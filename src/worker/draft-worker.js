import * as mupdf from "../../vendor/mupdf/mupdf.js";
import { processPdf } from "../pipeline/index.js";
import { openPdf, pageSize, renderPng } from "../pipeline/pdf.js";

self.onmessage = (ev) => {
  const { id, bytes, name, render, rules } = ev.data;
  try {
    if (render) {
      const page = openPdf(mupdf, new Uint8Array(bytes)).loadPage(0), { w, h } = pageSize(page);
      const png = renderPng(mupdf, page, render / Math.max(w, h));
      return self.postMessage({ id, png }, [png.buffer]);
    }
    const floors = processPdf(mupdf, new Uint8Array(bytes), name, (i, n) => self.postMessage({ id, progress: [i, n] }), rules);
    self.postMessage({ id, floors }, floors.map(f => f.image.buffer));
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
self.postMessage({ ready: true });
