// The exploded view: every part leaves the way it is put on, far enough to clear what is already there. Millimetres, y is up.
import { Bench } from './bench3d.js';
import { screwScene } from './screws.js';
import { guideSteps } from './guide.js';

const ZERO = [0, 0, 0], AX = [0, 1, 2];
const add = (a, b) => a.map((v, i) => v + b[i]), mul = (a, k) => a.map((v) => v * k), unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const move = (b, by) => ({ lo: add(b.lo, by), hi: add(b.hi, by) });
const around = (list) => ({ lo: AX.map((k) => Math.min(...list.map((b) => b.lo[k]))), hi: AX.map((k) => Math.max(...list.map((b) => b.hi[k]))) });
const middle = (b) => mul(add(b.lo, b.hi), .5);
const TOUCH = 1; // parts that only touch sideways can slide past each other

// How far a must travel along u until it is past b with a gap; 0 when it never meets b.
function past(a, b, u, gap) {
  let from = -Infinity, to = Infinity;
  for (const k of AX) {
    const g = Math.abs(u[k]) > .3 ? gap : -TOUCH, lo = b.lo[k] - g - a.hi[k], hi = b.hi[k] + g - a.lo[k];
    if (Math.abs(u[k]) < 1e-6) { if (lo >= 0 || hi <= 0) return 0; continue; }
    const s = lo / u[k], e = hi / u[k]; from = Math.max(from, Math.min(s, e)); to = Math.min(to, Math.max(s, e));
  }
  return from < to ? Math.max(0, to) : 0;
}

// {part id: [x, y, z]}: where each part goes when the view is fully open.
export function explodeLayout(model, shapesOf) {
  const { steps } = guideSteps(model, shapesOf), solid = (p) => { const s = shapesOf(p).filter((m) => m.shape !== 'tube'); return s.length ? s : shapesOf(p); }; // a long hose or cable would push everything away
  const box = new Map(model.parts.map((p) => [p.id, [Bench.measure(solid(p), p)]])), thin = new Set(model.parts.filter((p) => shapesOf(p).every((m) => m.shape === 'tube')).map((p) => p.id)), off = new Map(model.parts.map((p) => [p.id, ZERO]));
  const all = around([...box.values()].flat()), gap = Math.max(8, Math.hypot(...all.hi.map((v, k) => v - all.lo[k])) * .05);
  for (const s of screwScene(model)) { const b = Bench.measure(s.shapes); box.get(s.follows).push(around([b, move(b, s.out)])); } // room for the screws that come out of a part
  const at = (ids) => ids.flatMap((id) => box.get(id).map((b) => move(b, off.get(id))));
  const block = (ids) => at(ids.filter((id) => !thin.has(id)));
  // Moves units (lists of parts that stay together) out along u. Units in each other's way go one behind the other, the rest side by side.
  const send = (units, u, placed) => {
    const list = units.map((ids) => ({ ids, boxes: at(ids), row: 0 })).sort((a, b) => { const f = (x) => middle(around(x.boxes)).reduce((n, v, k) => n + v * u[k], 0); return f(a) - f(b); }), rows = [];
    const meet = (a, b) => a.boxes.some((x) => b.boxes.some((y) => past(x, y, u, 1e4) > 0));
    list.forEach((x, i) => { for (const y of list.slice(0, i)) if (meet(x, y)) x.row = Math.max(x.row, y.row + 1); (rows[x.row] ||= []).push(x); });
    for (const row of rows) {
      const D = Math.max(gap, ...row.flatMap((x) => x.boxes.flatMap((a) => placed.map((b) => past(a, b, u, gap)))));
      for (const x of row) { for (const id of x.ids) off.set(id, add(off.get(id), mul(u, D))); placed.push(...block(x.ids)); }
    }
  };
  const on = [], bench = new Map();
  steps.forEach((s, i) => {
    if (s.trial || !s.fresh.length) return;
    const units = new Map(); for (const id of s.fresh) { const k = bench.has(id) ? bench.get(id) : id; if (!units.has(k)) units.set(k, []); units.get(k).push(id); bench.delete(id); }
    const ways = new Map(); for (const ids of units.values()) { const f = s.from[ids[0]], k = Math.hypot(...f) < 1 ? '' : unit(f).map((v) => v.toFixed(2)).join(); if (!ways.has(k)) ways.set(k, { u: unit(f), units: [] }); ways.get(k).units.push(ids); }
    const placed = s.apart ? [] : block(on), still = ways.has('') ? '' : placed.length ? null : ways.keys().next().value;
    if (still !== null) { placed.push(...block(ways.get(still).units.flat())); ways.delete(still); }
    for (const w of ways.values()) send(w.units, w.u, placed);
    if (s.apart) for (const id of s.fresh) bench.set(id, 'step ' + i); else on.push(...s.fresh);
  });
  // parts no step puts on leave sideways, away from the middle
  for (const p of model.parts) if (!on.includes(p.id)) {
    const d = middle(box.get(p.id)[0]).map((v, k) => (v - middle(all)[k]) / (all.hi[k] - all.lo[k] || 1)), k = d.map(Math.abs).indexOf(Math.max(...d.map(Math.abs)));
    send([[p.id]], AX.map((i) => i === k ? Math.sign(d[k]) || 1 : 0), block(on)); on.push(p.id);
  }
  return Object.fromEntries(off);
}
