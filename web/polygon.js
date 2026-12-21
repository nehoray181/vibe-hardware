// Flat outlines with holes: used to draw plates with holes and to close a part after it is cut.
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
export const area = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
export const contains = (p, [x, y]) => { let on = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) on = !on; } return on; };
export const toEdge = (p, [x, y]) => Math.min(...p.map((a, i) => { const b = p[(i + 1) % p.length], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y); }));
export const circle = ([x, y], r, n) => Array.from({ length: n }, (_, i) => [x + r * Math.cos(i / n * 2 * Math.PI), y + r * Math.sin(i / n * 2 * Math.PI)]);
export function roundRect([x, y], w, h, r, n) { // corners in order, counter-clockwise
  r = Math.min(r, w / 2, h / 2); const a = w / 2 - r, b = h / 2 - r;
  if (!r) return [[x + a, y + b], [x - a, y + b], [x - a, y - b], [x + a, y - b]];
  const out = []; [[a, b, 0], [-a, b, 1], [-a, -b, 2], [a, -b, 3]].forEach(([cx, cy, q]) => { for (let k = 0; k <= n; k++) { const t = (q + k / n) * Math.PI / 2, p = [x + cx + r * Math.cos(t), y + cy + r * Math.sin(t)]; if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-9) out.push(p); } });
  if (same(out[0], out[out.length - 1])) out.pop(); return out;
}
const crosses = (a, b, c, d) => { // do two segments touch, other than at a shared end?
  if (same(a, c) || same(a, d) || same(b, c) || same(b, d)) return false;
  const p = cross(a, b, c), q = cross(a, b, d), r = cross(c, d, a), s = cross(c, d, b); return ((p > 0) !== (q > 0) || !p || !q) && ((r > 0) !== (s > 0) || !r || !s);
};
// Triangles that fill an outline minus its holes. Every corner is used and none is added, so neighbours still match edge to edge.
export function triangulate(outline, holes = []) {
  let ring = area(outline) > 0 ? outline.slice() : outline.slice().reverse();
  const left = holes.map((h) => area(h) < 0 ? h.slice() : h.slice().reverse()).sort((a, b) => Math.max(...b.map((p) => p[0])) - Math.max(...a.map((p) => p[0])));
  while (left.length) { // join each hole to the outline by a cut with no width
    const h = left.shift(), m = h.reduce((b, p, i) => p[0] > h[b][0] ? i : b, 0), M = h[m], near = ring.map((p, i) => [Math.hypot(p[0] - M[0], p[1] - M[1]), i]).sort((a, b) => a[0] - b[0]);
    const loops = [ring, h, ...left], clear = (i) => {
      const P = ring[i], A = ring[(i + ring.length - 1) % ring.length], B = ring[(i + 1) % ring.length], inside = cross(A, P, B) > 0 ? cross(A, P, M) > 0 && cross(P, B, M) > 0 : cross(A, P, M) > 0 || cross(P, B, M) > 0;
      return inside && loops.every((q) => q.every((a, k) => !crosses(P, M, a, q[(k + 1) % q.length])));
    };
    const i = (near.find((x) => clear(x[1])) || near[0])[1];
    ring = [...ring.slice(0, i + 1), ...h.slice(m), ...h.slice(0, m + 1), ...ring.slice(i)];
  }
  const out = [], next = ring.map((_, i) => (i + 1) % ring.length), prev = ring.map((_, i) => (i + ring.length - 1) % ring.length); let n = ring.length, i = 0, idle = 0;
  const ear = (i, eps) => {
    const a = ring[prev[i]], b = ring[i], c = ring[next[i]]; if (cross(a, b, c) <= eps) return false;
    for (let k = next[next[i]]; k !== prev[i]; k = next[k]) { const p = ring[k]; if (same(p, a) || same(p, b) || same(p, c)) continue; if (cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12) return false; }
    return true;
  };
  while (n > 3) {
    if (ear(i, 1e-9) || idle > n) { out.push([ring[prev[i]], ring[i], ring[next[i]]]); next[prev[i]] = next[i]; prev[next[i]] = prev[i]; n--; idle = 0; i = next[next[i]]; } else { i = next[i]; idle++; }
  }
  out.push([ring[prev[i]], ring[i], ring[next[i]]]); return out;
}
