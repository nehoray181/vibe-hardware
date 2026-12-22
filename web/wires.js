// Finds a tidy way for every wire through the 3D model, along surfaces and around parts, and measures it.
// Millimetres. Used by the page, the command line and the tests.
import { Bench } from './bench3d.js';

const OUTER = { 10: 5.5, 12: 4.5, 14: 3.5, 16: 3, 18: 2.3, 20: 1.8, 22: 1.7, 24: 1.6, 26: 1.5, 28: 1.2 }; // typical silicone wire, outside
const COLORS = /\b(red|black|orange|blue|yellow|green|white|brown|gray|grey|purple)\b/i;
const SPARE = 1.15, ENDS = 40; // slack for bends and tidy bundles, plus 20 mm at each end to strip and connect
const add = (a, b) => a.map((v, i) => v + b[i]), sub = (a, b) => a.map((v, i) => v - b[i]), dist = (a, b) => Math.hypot(...sub(a, b)), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
export const pathLength = (p) => p.slice(1).reduce((s, q, i) => s + dist(p[i], q), 0);
export const pinNames = (text) => [text, ...text.split(/\s*[/+,]\s+|\s+[/+,]\s*/)].map((s) => s.trim()).filter(Boolean);

// Cheapest path on a grid. Solid cells are very expensive but not forbidden, so there is always an answer.
function router(cells, n, solid, near) {
  const size = n[0] * n[1] * n[2], best = new Float32Array(size), from = new Int32Array(size), step = [1, -1, n[0], -n[0], n[0] * n[1], -n[0] * n[1]];
  const xyz = (i) => [i % n[0], Math.floor(i / n[0]) % n[1], Math.floor(i / n[0] / n[1])];
  return (a, b, used) => {
    best.fill(Infinity); from.fill(-1);
    const heap = [], keys = [], goal = xyz(b), guess = (i) => { const p = xyz(i); return (Math.abs(p[0] - goal[0]) + Math.abs(p[1] - goal[1]) + Math.abs(p[2] - goal[2])) * .8; };
    const push = (i, k) => { let c = heap.length; heap.push(i); keys.push(k); while (c) { const p = (c - 1) >> 1; if (keys[p] <= k) break; heap[c] = heap[p]; keys[c] = keys[p]; c = p; } heap[c] = i; keys[c] = k; };
    const pop = () => { const top = heap[0], i = heap.pop(), k = keys.pop(), m = heap.length; if (m) { let c = 0; for (;;) { let d = 2 * c + 1; if (d >= m) break; if (d + 1 < m && keys[d + 1] < keys[d]) d++; if (keys[d] >= k) break; heap[c] = heap[d]; keys[c] = keys[d]; c = d; } heap[c] = i; keys[c] = k; } return top; };
    const done = new Uint8Array(size); best[a] = 0; push(a, 0);
    while (heap.length) {
      const i = pop(); if (i === b) break; if (done[i]) continue; done[i] = 1; const p = xyz(i);
      for (let d = 0; d < 6; d++) {
        const ax = d >> 1, q = p[ax] + (d & 1 ? -1 : 1); if (q < 0 || q >= n[ax]) continue;
        const j = i + step[d]; if (done[j]) continue;
        let c = solid[j] ? 30 : near[j] ? 1 : 2.2; if (used[j] && !solid[j]) c *= .8; // follow surfaces and other wires
        if (from[i] >= 0 && i - from[i] !== step[d]) c += .7; // fewer corners
        if (best[i] + c < best[j]) { best[j] = best[i] + c; from[j] = i; push(j, best[j] + guess(j)); }
      }
    }
    const out = []; for (let i = b; i >= 0; i = from[i]) out.push(i); return out.reverse();
  };
}

function rounded(pts, r) { // drop points on straight runs, then round the corners
  const p = pts.filter((q, i) => !i || dist(q, pts[i - 1]) > .01).filter((q, i, a) => !i || i === a.length - 1 || dist(a[i - 1], q) + dist(q, a[i + 1]) - dist(a[i - 1], a[i + 1]) > .001);
  const out = [p[0]];
  for (let i = 1; i < p.length - 1; i++) {
    const a = dist(p[i - 1], p[i]), b = dist(p[i], p[i + 1]), k = Math.min(r, a / 2, b / 2), s = mix(p[i], p[i - 1], k / a), e = mix(p[i], p[i + 1], k / b);
    for (let t = 0; t <= 5; t++) out.push(mix(mix(s, p[i], t / 5), mix(p[i], e, t / 5), t / 5));
  }
  if (p.length > 1) out.push(p[p.length - 1]);
  return out;
}

// moves: {partId: [x, y, z]} not yet written into the model
export function routeWires(model, catalog, moves = {}) {
  const wires = model.wiring || []; if (!wires.length) return [];
  const S = Bench.STRIDE, parts = new Map(model.parts.map((p) => {
    const c = catalog.get(p.catalog), at = add(p.at || [0, 0, 0], moves[p.id] || [0, 0, 0]), V = Bench.mesh(p.shapes || c.shapes, { at, rotate: p.rotate }).V, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < V.length; i += S) for (let k = 0; k < 3; k++) { const v = V[i + k] * 10; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    return [p.id, { p, at, V, lo, hi, pins: { ...(c && !p.shapes ? c.pins : {}), ...p.pins } }];
  }));
  const all = [...parts.values()], lo = [0, 1, 2].map((k) => Math.min(...all.map((q) => q.lo[k]))), hi = [0, 1, 2].map((k) => Math.max(...all.map((q) => q.hi[k])));
  const cell = Math.max(4, Math.max(...sub(hi, lo)) / 48), o = [lo[0] - 2 * cell, lo[1], lo[2] - 2 * cell], n = [0, 1, 2].map((k) => Math.ceil((hi[k] - o[k]) / cell) + 2), size = n[0] * n[1] * n[2];
  const at = (p) => { const c = p.map((v, k) => Math.max(0, Math.min(n[k] - 1, Math.floor((v - o[k]) / cell)))); return c[0] + n[0] * (c[1] + n[1] * c[2]); };
  const mid = (i) => [i % n[0], Math.floor(i / n[0]) % n[1], Math.floor(i / n[0] / n[1])].map((v, k) => o[k] + (v + .5) * cell);
  const solid = new Uint8Array(size), near = new Uint8Array(size), used = new Uint8Array(size);
  for (const { V } of all) for (let i = 0; i < V.length; i += S * 3) { // mark every cell a surface goes through
    const [a, b, c] = [0, 1, 2].map((k) => [V[i + k * S] * 10, V[i + k * S + 1] * 10, V[i + k * S + 2] * 10]), m = Math.max(1, Math.ceil(Math.max(dist(a, b), dist(b, c), dist(c, a)) / cell * 1.7));
    for (let u = 0; u <= m; u++) for (let v = 0; v <= m - u; v++) solid[at(a.map((x, k) => x + (b[k] - x) * u / m + (c[k] - x) * v / m))] = 1;
  }
  const step = [1, n[0], n[0] * n[1]];
  for (let i = 0; i < size; i++) if (solid[i]) for (const s of step) { if (i + s < size) near[i + s] = 1; if (i >= s) near[i - s] = 1; }
  for (let x = 0; x < n[0]; x++) for (let z = 0; z < n[2]; z++) near[x + n[0] * n[1] * z] = 1; // the ground
  const find = router(size, n, solid, near), end = (text) => {
    const i = text.indexOf('.'), q = parts.get(text.slice(0, i)), name = pinNames(text.slice(i + 1)).find((k) => Object.hasOwn(q.pins, k));
    return name ? { id: q.p.id, exact: true, p: add(Bench.rotate(q.pins[name], q.p.rotate || [0, 0, 0]), q.at) } : { id: q.p.id, exact: false, p: [(q.lo[0] + q.hi[0]) / 2, q.hi[1], (q.lo[2] + q.hi[2]) / 2] };
  };
  return wires.map((w, i) => {
    const a = end(w.from), b = end(w.to), via = w.via || [], leg = (p, q) => { const path = find(at(p), at(q), used); path.forEach((c) => { used[c] = 1; }); return path.slice(1, -1).map(mid); };
    const cells = via.length ? [...leg(a.p, via[0]), ...via, ...leg(via[via.length - 1], b.p)] : leg(a.p, b.p), line = rounded([a.p, ...cells, b.p], cell * 1.4), length = pathLength(line);
    // neighbours in a bundle are drawn next to each other
    const g = i % 9, lane = [(g % 3 - 1) * cell * .28, Math.floor(g / 3) * cell * .22, (g % 3 - 1) * cell * .28], drawn = rounded([a.p, ...cells.map((c) => add(c, lane)), b.p], cell * 1.4);
    const text = w.wire || '', gauge = +(/(\d+)\s*AWG/i.exec(text) || [])[1] || null, color = (COLORS.exec(text) || [])[1], count = w.count || (/\s\/\s/.test(w.from) || /\s\/\s/.test(w.to) ? 2 : 1);
    return { i, from: a.id, to: b.id, points: drawn, length, cut: Math.ceil((length * SPARE + ENDS) / 10) * 10, exact: a.exact && b.exact, gauge, color: color ? color.toLowerCase() : null, count, text, radius: (OUTER[gauge] || 1.6) / 2 };
  });
}

// What to buy, one row per gauge and colour. A two-core run counts as one red and one black wire.
export function wireList(routes) {
  const rows = new Map();
  for (const r of routes) for (const color of r.count === 2 ? ['red', 'black'] : Array(r.count).fill(r.color)) {
    const name = r.gauge ? `${r.gauge} AWG${color ? ' ' + color : ''}` : r.text.split(',')[0] || 'Wire, gauge not set', key = name.toLowerCase(), row = rows.get(key) || { name, gauge: r.gauge, pieces: 0, needed: 0, longest: 0 };
    row.pieces++; row.needed += r.cut; row.longest = Math.max(row.longest, r.cut); rows.set(key, row);
  }
  return [...rows.values()].map((r) => ({ ...r, buy: r.gauge ? Math.ceil(r.needed / 500) / 2 : null })).sort((a, b) => (a.gauge ?? 99) - (b.gauge ?? 99) || a.name.localeCompare(b.name)); // buy: metres, in steps of half a metre
}
