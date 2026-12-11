// Pan/zoom SVG view over a floor image. Used by the studio and the viewer.
const NS = "http://www.w3.org/2000/svg";
export const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};

export class MapView {
  constructor(host) {
    this.host = host;
    this.svg = el("svg", { class: "mapview" }, host);
    this.root = el("g", {}, this.svg);
    this.image = el("image", { x: 0, y: 0 }, this.root);
    this.layers = {};
    for (const k of ["areas", "edges", "route", "nodes", "overlay", "top"]) this.layers[k] = el("g", { class: "layer-" + k }, this.root);
    this.t = { x: 0, y: 0, k: 1, rot: 0 };
    this.w = 1; this.h = 1;
    this.onTap = null; this.onDragStart = null; this.onViewChange = null;
    this._gestures();
    new ResizeObserver(() => this.apply()).observe(host);
  }
  setImage(url, w, h) {
    this.image.setAttribute("href", url || "");
    this.image.setAttribute("width", w); this.image.setAttribute("height", h);
    this.w = w; this.h = h;
  }
  fit(pad = 16) {
    const r = this.host.getBoundingClientRect();
    const k = Math.min((r.width - 2 * pad) / this.w, (r.height - 2 * pad) / this.h) || 1;
    this.t = { x: (r.width - this.w * k) / 2, y: (r.height - this.h * k) / 2, k, rot: 0 };
    this.apply();
  }
  centerOn(x, y, k = this.t.k) {
    const r = this.host.getBoundingClientRect();
    this.t.k = k; this.t.x = r.width / 2 - x * k; this.t.y = r.height / 2 - y * k;
    this.apply();
  }
  apply() {
    const { x, y, k, rot } = this.t;
    const r = this.host.getBoundingClientRect();
    this.root.setAttribute("transform", rot ? `rotate(${rot} ${r.width / 2} ${r.height / 2}) translate(${x} ${y}) scale(${k})` : `translate(${x} ${y}) scale(${k})`);
    this.svg.style.setProperty("--k", k);
    this.onViewChange?.(this.t);
  }
  toMap(cx, cy) {
    const r = this.svg.getBoundingClientRect();
    let px = cx - r.left, py = cy - r.top;
    if (this.t.rot) {
      const a = -this.t.rot * Math.PI / 180, ox = r.width / 2, oy = r.height / 2, dx = px - ox, dy = py - oy;
      px = ox + dx * Math.cos(a) - dy * Math.sin(a); py = oy + dx * Math.sin(a) + dy * Math.cos(a);
    }
    return [(px - this.t.x) / this.t.k, (py - this.t.y) / this.t.k];
  }
  zoomAt(cx, cy, f) {
    const r = this.svg.getBoundingClientRect();
    const [mx, my] = this.toMap(cx, cy);
    const k = Math.max(0.02, Math.min(40, this.t.k * f));
    const [sx, sy] = [cx - r.left, cy - r.top];
    if (!this.t.rot) { this.t.x = sx - mx * k; this.t.y = sy - my * k; this.t.k = k; }
    else { this.t.k = k; const [nx, ny] = this.toMap(cx, cy); this.t.x += (nx - mx) * k; this.t.y += (ny - my) * k; }
    this.apply();
  }
  _gestures() {
    const pts = new Map();
    let pan = null, pinch = null, moved = false, drag = null;
    this.svg.addEventListener("wheel", e => { e.preventDefault(); this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    this.svg.addEventListener("pointerdown", e => {
      this.svg.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      moved = false;
      if (pts.size === 1) {
        drag = this.onDragStart?.(e, this.toMap(e.clientX, e.clientY)) || null;
        pan = drag ? null : { x: e.clientX, y: e.clientY, t: { ...this.t } };
      } else if (pts.size === 2) {
        drag = null;
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], k: this.t.k };
        pan = null;
      }
    });
    this.svg.addEventListener("pointermove", e => {
      if (!pts.has(e.pointerId)) return;
      const p0 = pts.get(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (Math.hypot(e.clientX - (pan?.x ?? p0[0]), e.clientY - (pan?.y ?? p0[1])) > 4) moved = true;
      if (drag) { drag.move?.(this.toMap(e.clientX, e.clientY), e); return; }
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        this.zoomAt(c[0], c[1], (pinch.k * d / pinch.d) / this.t.k);
        this._panBy(c[0] - pinch.c[0], c[1] - pinch.c[1]);
        pinch.c = c; moved = true;
      } else if (pan) {
        this.t.x = pan.t.x; this.t.y = pan.t.y;
        this._panBy(e.clientX - pan.x, e.clientY - pan.y, true);
      }
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (drag) { drag.end?.(this.toMap(e.clientX, e.clientY), moved, e); drag = null; if (!moved) this.onTap?.(this.toMap(e.clientX, e.clientY), e); return; }
      if (pts.size < 2) pinch = null;
      if (!pts.size) { if (!moved) this.onTap?.(this.toMap(e.clientX, e.clientY), e); pan = null; }
    };
    this.svg.addEventListener("pointerup", up);
    this.svg.addEventListener("pointercancel", up);
  }
  _panBy(dx, dy, fromStart) {
    if (this.t.rot) { const a = -this.t.rot * Math.PI / 180; [dx, dy] = [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)]; }
    this.t.x += dx; this.t.y += dy;
    this.apply();
    this.onPan?.();
  }
}
