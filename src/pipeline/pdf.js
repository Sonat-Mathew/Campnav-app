// PDF extraction with mupdf.js. The mupdf module is passed in so this runs in the browser and in Node.

const isDark = c => !!c && c.length > 0 && c.every(v => v < 0.25);

export function openPdf(mupdf, bytes) {
  return mupdf.Document.openDocument(bytes, "application/pdf");
}

export function pageSize(page) {
  const b = page.getBounds();
  return { w: b[2] - b[0], h: b[3] - b[1], x0: b[0], y0: b[1] };
}

// Words with bounding boxes in page units.
export function words(mupdf, page) {
  const out = [];
  let cur = null;
  const flush = () => { if (cur && cur.text.trim()) out.push(cur); cur = null; };
  page.toStructuredText("preserve-whitespace").walk({
    beginLine() { flush(); },
    onChar(c, origin, font, size, quad) {
      if (c === " " || c === "\t") { flush(); return; }
      const xs = [quad[0], quad[2], quad[4], quad[6]], ys = [quad[1], quad[3], quad[5], quad[7]];
      const bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      if (cur && bb[0] - cur.bbox[2] > size * 0.6) flush();
      if (!cur) cur = { text: "", bbox: bb, size };
      cur.text += c;
      cur.bbox = [Math.min(cur.bbox[0], bb[0]), Math.min(cur.bbox[1], bb[1]), Math.max(cur.bbox[2], bb[2]), Math.max(cur.bbox[3], bb[3])];
    },
    endLine() { flush(); },
  });
  flush();
  return out;
}

// Render only dark vector lines and dark fills (walls, outlines), no text or images.
// Returns {w, h, data: Uint8Array (1 = ink)} at `scale` pixels per page unit.
export function lineMask(mupdf, page, scale) {
  const { w, h } = pageSize(page);
  const W = Math.ceil(w * scale), H = Math.ceil(h * scale);
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, W, H], false);
  pix.clear(255);
  const draw = new mupdf.DrawDevice(mupdf.Matrix.scale(scale, scale), pix);
  page.run(new mupdf.Device({
    fillPath(p, eo, ctm, cs, c, a) { if (isDark(c)) draw.fillPath(p, eo, ctm, cs, c, a); },
    strokePath(p, st, ctm, cs, c, a) { if (isDark(c)) draw.strokePath(p, st, ctm, cs, c, a); },
    clipPath(p, eo, ctm) { draw.clipPath(p, eo, ctm); },
    clipStrokePath(p, s, ctm) { draw.clipStrokePath(p, s, ctm); },
    clipText(t, ctm) { draw.clipText(t, ctm); },
    clipStrokeText(t, s, ctm) { draw.clipStrokeText(t, s, ctm); },
    clipImageMask(i, ctm) { draw.clipImageMask(i, ctm); },
    popClip() { draw.popClip(); },
  }), mupdf.Matrix.identity);
  draw.close();
  const px = pix.getPixels(), stride = pix.getStride();
  const data = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = px[y * stride + x] < 160 ? 1 : 0;
  return { w: W, h: H, data };
}

// Full-colour render of the page, for the floor background image.
export function renderPng(mupdf, page, scale, clip) {
  const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
  return pix.asPNG();
}
