// PDF bytes -> draft floors ready for the studio.
import { openPdf } from "./pdf.js";
import { draftPage } from "./draft.js";

export const IMG = 3; // floor image pixels per PDF point

export function processPdf(mupdf, bytes, fileName = "", onProgress = () => {}, rules = {}) {
  const doc = openPdf(mupdf, bytes);
  const n = doc.countPages(), floors = [], pages = [];
  for (let i = 0; i < n; i++) {
    onProgress(i, n);
    const page = doc.loadPage(i);
    pages.push({ page, d: draftPage(mupdf, page, i, rules) });
  }
  // Pages with no floor that has both rooms and a corridor (covers, site plans, room lists) are marked junk when other pages have one.
  const real = d => d.floors.some(fl => !fl.issues.some(s => s.kind === "no-corridor") && fl.graph.nodes.some(nd => nd.type === "room"));
  const anyReal = pages.some(p => real(p.d));
  for (const { page, d } of pages) {
    const i = d.page, junk = anyReal && !real(d);
    for (const fl of d.floors) {
      const SC = fl.rasterScale, k = IMG / SC;
      const clip = [fl.px[0] / SC, fl.px[1] / SC, (fl.px[2] + 1) / SC, (fl.px[3] + 1) / SC];
      const bbox = clip.map(v => Math.round(v * IMG));
      const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, bbox, false);
      pix.clear(255);
      const dev = new mupdf.DrawDevice(mupdf.Matrix.scale(IMG, IMG), pix);
      page.run(dev, mupdf.Matrix.identity);
      dev.close();
      const png = pix.asPNG();
      const nodes = fl.graph.nodes.map((nd, j) => ({ ...nd, id: j, x: +(nd.x * k).toFixed(1), y: +(nd.y * k).toFixed(1), area: nd.area ? nd.area.map(v => Math.round(v * k)) : undefined }));
      floors.push({
        source: { file: fileName, page: i, box: fl.box },
        title: fl.title,
        image: png, w: bbox[2] - bbox[0], h: bbox[3] - bbox[1],
        nodes, edges: fl.graph.edges.map(e => ({ a: e.a, b: e.b })),
        issues: fl.issues.map(s => ({ ...s, x: s.x != null ? s.x * k : undefined, y: s.y != null ? s.y * k : undefined })),
        scaleHints: fl.scaleHints.map(h => ({ ...h, mPerPx: h.mPerPx / k })),
        ...(junk && { junk }),
      });
    }
  }
  return floors;
}

// Best scale guess for a floor: printed sizes beat the assumed corridor width.
export function pickScale(hints) {
  const real = hints.filter(h => !h.guess).map(h => h.mPerPx).sort((a, b) => a - b);
  if (real.length) return { mpp: real[real.length >> 1], est: false, source: "printed sizes" };
  const g = hints.find(h => h.guess);
  return g ? { mpp: g.mPerPx, est: true, source: "assumed 2.5 m corridor" } : { mpp: 0.05, est: true, source: "default" };
}
