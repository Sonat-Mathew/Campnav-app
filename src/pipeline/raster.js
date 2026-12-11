// Binary mask helpers. A mask is {w, h, data: Uint8Array}.

export function labelComponents(mask, value) {
  const { w, h, data } = mask;
  const lab = new Int32Array(w * h).fill(-1);
  const comps = [];
  const q = new Int32Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (data[s] !== value || lab[s] !== -1) continue;
    const id = comps.length;
    let head = 0, tail = 0, n = 0, x0 = w, y0 = h, x1 = 0, y1 = 0, sx = 0, sy = 0;
    q[tail++] = s; lab[s] = id;
    while (head < tail) {
      const p = q[head++], x = p % w, y = (p - x) / w;
      n++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && data[p - 1] === value && lab[p - 1] === -1) { lab[p - 1] = id; q[tail++] = p - 1; }
      if (x < w - 1 && data[p + 1] === value && lab[p + 1] === -1) { lab[p + 1] = id; q[tail++] = p + 1; }
      if (y > 0 && data[p - w] === value && lab[p - w] === -1) { lab[p - w] = id; q[tail++] = p - w; }
      if (y < h - 1 && data[p + w] === value && lab[p + w] === -1) { lab[p + w] = id; q[tail++] = p + w; }
    }
    comps.push({ id, area: n, bbox: [x0, y0, x1, y1], cx: sx / n, cy: sy / n });
  }
  return { labels: lab, comps };
}

export function dilate(mask, r) {
  if (r <= 0) return mask;
  const { w, h, data } = mask;
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) { if (data[y * w + x]) last = x; if (x - last <= r) tmp[y * w + x] = 1; }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (data[y * w + x]) last = x; if (last - x <= r) tmp[y * w + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) { if (tmp[y * w + x]) last = y; if (y - last <= r) out[y * w + x] = 1; }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) last = y; if (last - y <= r) out[y * w + x] = 1; }
  }
  return { w, h, data: out };
}

export function invert(mask) {
  const out = new Uint8Array(mask.data.length);
  for (let i = 0; i < out.length; i++) out[i] = mask.data[i] ? 0 : 1;
  return { w: mask.w, h: mask.h, data: out };
}

// Zhang-Suen thinning. Returns a new mask of 1-pixel-wide centre lines.
export function thin(mask) {
  const { w, h } = mask;
  const d = Uint8Array.from(mask.data);
  for (let x = 0; x < w; x++) { d[x] = 0; d[(h - 1) * w + x] = 0; }
  for (let y = 0; y < h; y++) { d[y * w] = 0; d[y * w + w - 1] = 0; }
  let changed = true;
  const del = [];
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      del.length = 0;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!d[i]) continue;
        const p2 = d[i - w], p3 = d[i - w + 1], p4 = d[i + 1], p5 = d[i + w + 1], p6 = d[i + w], p7 = d[i + w - 1], p8 = d[i - 1], p9 = d[i - w - 1];
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const A = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
        if (A !== 1) continue;
        if (pass === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue;
        del.push(i);
      }
      for (const i of del) d[i] = 0;
      if (del.length) changed = true;
    }
  }
  return { w, h, data: d };
}

// Chamfer distance (in pixels) from every 1-pixel to the nearest 0-pixel.
export function distance(mask) {
  const { w, h, data } = mask;
  const INF = 1e9, d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = data[i] ? INF : 0;
  const a = 1, b = Math.SQRT2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + a);
    if (y > 0) { v = Math.min(v, d[i - w] + a); if (x > 0) v = Math.min(v, d[i - w - 1] + b); if (x < w - 1) v = Math.min(v, d[i - w + 1] + b); }
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x < w - 1) v = Math.min(v, d[i + 1] + a);
    if (y < h - 1) { v = Math.min(v, d[i + w] + a); if (x < w - 1) v = Math.min(v, d[i + w + 1] + b); if (x > 0) v = Math.min(v, d[i + w - 1] + b); }
    d[i] = v;
  }
  return d;
}

// Turn a 1-pixel skeleton into a graph: {nodes: [{x,y}], edges: [{a,b,path:[[x,y]...]}]}.
export function skeletonGraph(skel) {
  const { w, h, data } = skel;
  const N8 = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  const deg = i => { let n = 0; for (const o of N8) if (data[i + o]) n++; return n; };
  const nodeOf = new Int32Array(w * h).fill(-1);
  const nodes = [];
  for (let i = 0; i < w * h; i++) {
    if (!data[i] || nodeOf[i] !== -1 || deg(i) === 2) continue;
    const id = nodes.length, st = [i]; nodeOf[i] = id;
    let sx = 0, sy = 0, n = 0;
    while (st.length) {
      const p = st.pop(); sx += p % w; sy += (p / w) | 0; n++;
      for (const o of N8) { const q = p + o; if (data[q] && nodeOf[q] === -1 && deg(q) !== 2) { nodeOf[q] = id; st.push(q); } }
    }
    nodes.push({ x: sx / n, y: sy / n });
  }
  const seen = new Uint8Array(w * h), edges = [];
  const walk = (start, from) => {
    const path = [[start % w, (start / w) | 0]];
    let prev = from, cur = start;
    seen[cur] = 1;
    for (;;) {
      let next = -1;
      for (const o of N8) { const q = cur + o; if (!data[q] || q === prev) continue; if (nodeOf[q] !== -1 && q !== from) { if (nodeOf[q] !== nodeOf[from] || path.length > 2) return { end: nodeOf[q], path }; continue; } if (!seen[q] && nodeOf[q] === -1) { next = q; break; } }
      if (next === -1) return { end: -1, path };
      seen[next] = 1; prev = cur; cur = next; path.push([cur % w, (cur / w) | 0]);
    }
  };
  for (let i = 0; i < w * h; i++) {
    if (nodeOf[i] === -1) continue;
    for (const o of N8) {
      const q = i + o;
      if (!data[q] || nodeOf[q] !== -1 || seen[q]) continue;
      const r = walk(q, i);
      if (r.end >= 0) edges.push({ a: nodeOf[i], b: r.end, path: r.path });
    }
  }
  // Loops with no junction at all.
  for (let i = 0; i < w * h; i++) {
    if (!data[i] || seen[i] || nodeOf[i] !== -1) continue;
    const id = nodes.length; nodes.push({ x: i % w, y: (i / w) | 0 }); nodeOf[i] = id; seen[i] = 1;
    for (const o of N8) { const q = i + o; if (data[q] && !seen[q] && nodeOf[q] === -1) { const r = walk(q, i); if (r.end >= 0) edges.push({ a: id, b: r.end, path: r.path }); break; } }
  }
  for (const e of edges) e.len = pathLen([[nodes[e.a].x, nodes[e.a].y], ...e.path, [nodes[e.b].x, nodes[e.b].y]]);
  return { nodes, edges };
}

export function pathLen(p) { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return s; }

export function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1;
    let best = -1, bd = tol;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > bd) { bd = d; best = i; } }
    if (best >= 0) { keep[best] = 1; st.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
