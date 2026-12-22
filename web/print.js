// Turns the printed parts of a model into pieces, puts them on the printer's bed and counts the prints.
// No drawing in here: the page previews exactly the triangles that go into the files. Millimetres, z is up on the bed.
import { Bench } from './bench3d.js';
import { area, contains, toEdge, triangulate } from './polygon.js';

const MARGIN = 3, GAP = 4; // mm to the edge of the bed, and between pieces
const INFILL = .15, SKIN = 1.2, DENSITY = 1.27; // for the filament estimate: 15% infill, 1.2 mm walls, PETG in g/cm³
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], norm = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const grow = (tris) => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const t of tris) for (const p of t) for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; } return { lo, hi }; };
const volume = (tris) => tris.reduce((s, [a, b, c]) => s + dot(a, cross(b, c)), 0) / 6;

// Closed shells with every triangle facing out and matching corners exactly equal.
export function shells(shapes) {
  const S = Bench.STRIDE;
  return Bench.solids(shapes).map(({ shape, V, axes, at }) => {
    const seen = new Map(), key = (x, y, z) => x + ',' + y + ',' + z, weld = (i) => { // points closer than 0.001 mm are the same corner
      const p = [V[i] * 10, V[i + 1] * 10, V[i + 2] * 10], c = p.map((v) => Math.floor(v * 500)), o = p.map((v, k) => v * 500 - c[k] < .5 ? -1 : 1);
      for (let k = 0; k < 8; k++) { const q = seen.get(key(c[0] + (k & 1 ? o[0] : 0), c[1] + (k & 2 ? o[1] : 0), c[2] + (k & 4 ? o[2] : 0))); if (q && Math.hypot(...sub(p, q)) < .001) return q; }
      seen.set(key(...c), p); return p;
    }, tris = [];
    for (let i = 0; i < V.length; i += 3 * S) {
      const a = weld(i), b = weld(i + S), c = weld(i + 2 * S); if (a === b || b === c || a === c) continue;
      const n = add(add(V.slice(i + 3, i + 6), V.slice(i + S + 3, i + S + 6)), V.slice(i + 2 * S + 3, i + 2 * S + 6));
      tris.push(dot(cross(sub(b, a), sub(c, a)), n) < 0 ? [a, c, b] : [a, b, c]);
    }
    return { shape, tris, axes, at, flat: Bench.profile(shape, true), ...grow(tris), kind: shape.finish === 'rubber' ? 'flexible' : 'rigid' };
  });
}

// Is point p inside a shell, or within tol of it?
export function inside(s, p, tol = 0) {
  for (let k = 0; k < 3; k++) if (p[k] < s.lo[k] - tol || p[k] > s.hi[k] + tol) return false;
  const m = s.shape, d = sub(p, s.at), [x, y, z] = s.axes.map((a) => dot(d, a));
  if (m.shape === 'sphere') return Math.hypot(x, y, z) <= m.radius + tol;
  if (m.shape === 'tube') { const q = [x, y, z], line = Bench.curve(m.path); return line.slice(1).some((b, i) => { const a = line[i], u = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(q, a), u) / (dot(u, u) || 1))); return Math.hypot(...sub(q, add(a, mul(u, t)))) <= m.radius + tol; }); }
  const h = (m.shape === 'box' ? m.size[1] : m.height) / 2; if (Math.abs(y) > h + tol) return false;
  if (s.flat) {
    const q = [x, z], within = (o, t) => contains(o, q) ? t >= 0 || toEdge(o, q) >= -t : t > 0 && toEdge(o, q) <= t;
    return within(s.flat.outline, tol) && !s.flat.holes.some((o) => contains(o, q) && toEdge(o, q) > tol);
  }
  if (m.shape === 'box') { const r = Math.min(m.round || 0, m.size[0] / 2, m.size[2] / 2), a = Math.abs(x) - m.size[0] / 2 + r, b = Math.abs(z) - m.size[2] / 2 + r; return (a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b)) <= r + tol; }
  const r1 = m.radiusBottom ?? m.radius, r2 = m.radiusTop ?? m.radius, r = r1 + (r2 - r1) * (y + h) / (2 * h), q = Math.hypot(x, z);
  return q <= r + tol && !(m.wall && q < r - m.wall - tol);
}
// Small patches of a shell's surface: {p, n, a}
function patches(s, step = 4) {
  const out = [];
  for (const [a, b, c] of s.tris) {
    const n = cross(sub(b, a), sub(c, a)), l = Math.hypot(...n); if (l < 1e-9) continue;
    const u = mul(n, 1 / l), k = Math.min(60, Math.max(1, Math.ceil(Math.max(Math.hypot(...sub(b, a)), Math.hypot(...sub(c, b)), Math.hypot(...sub(a, c))) / step))), e1 = mul(sub(b, a), 1 / k), e2 = mul(sub(c, a), 1 / k), w = l / 2 / k / k;
    for (let i = 0; i < k; i++) for (let j = 0; j < k - i; j++) { const q = add(a, add(mul(e1, i), mul(e2, j))); out.push({ p: add(q, mul(add(e1, e2), 1 / 3)), n: u, a: w }); if (j < k - i - 1) out.push({ p: add(q, mul(add(e1, e2), 2 / 3)), n: u, a: w }); }
  }
  return out;
}
const NEAR = .15; // shapes this close count as joined
const apart = (a, b) => [0, 1, 2].some((k) => a.lo[k] > b.hi[k] + NEAR || b.lo[k] > a.hi[k] + NEAR);
const joined = (a, b) => !apart(a, b) && [[a, b], [b, a]].some(([p, q]) => p.patches.some((x) => inside(q, x.p, NEAR)) || p.tris.some((t) => t.some((v) => inside(q, v, NEAR))));

// Groups of shapes that hold together. Rubber shapes are kept apart from hard ones if the printer has flexible filament.
function bodies(list, flex) {
  for (const s of list) s.patches = patches(s);
  const root = list.map((_, i) => i), find = (i) => root[i] === i ? i : (root[i] = find(root[i]));
  list.forEach((a, i) => { for (let j = i + 1; j < list.length; j++) if ((!flex || a.kind === list[j].kind) && find(i) !== find(j) && joined(a, list[j])) root[find(j)] = find(i); });
  const groups = new Map(); list.forEach((s, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(s); });
  return [...groups.values()].map((all) => { const skin = all.flatMap((s) => s.patches.filter((x) => { const q = add(x.p, mul(x.n, .05)); return !all.some((o) => o !== s && inside(o, q)); })); return { all, skin }; });
}

// ---- which side goes down
function sides({ all, skin }, tris) {
  const ups = [], big = all.slice().sort((a, b) => volume(b.tris) - volume(a.tris)).slice(0, 12);
  for (const s of big) for (const a of s.axes) for (const k of [1, -1]) { const u = mul(norm(a), k); if (!ups.some((v) => dot(u, v) > .9995)) ups.push(u); }
  const pts = tris.flat();
  return ups.map((up) => {
    let lo = 1e9, hi = -1e9; for (const p of pts) { const h = dot(p, up); if (h < lo) lo = h; if (h > hi) hi = h; }
    let rests = 0, over = 0; for (const x of skin) { const d = dot(x.n, up); if (d < -.72) { if (d < -.98 && dot(x.p, up) - lo < .3) rests += x.a; else over += x.a; } }
    const height = hi - lo, shaky = rests < .2 * height * height;
    return { up, height, over, rests, cost: over + 2 * height + (shaky ? 4000 : 0) - Math.min(rests, 400) * .1 };
  }).sort((a, b) => a.cost - b.cost);
}
const turned = (tris, x, y, z) => { const seen = new Map(), f = (p) => { if (!seen.has(p)) seen.set(p, [dot(p, x), dot(p, y), dot(p, z)]); return seen.get(p); }; return tris.map((t) => t.map(f)); };
// Turn on the bed so the piece takes the smallest rectangle.
function flatTurns({ all }, up, tris) {
  const angles = new Set([0]), base = norm(cross(Math.abs(up[0]) > .8 ? [0, 1, 0] : [1, 0, 0], up)), side = cross(up, base);
  for (const s of all.slice(0, 12)) for (const a of s.axes) { const u = dot(a, base), v = dot(a, side); if (Math.hypot(u, v) > .5) angles.add(Math.round(((Math.atan2(v, u) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2) * 1e6) / 1e6); }
  for (let k = 1; k < 18; k++) angles.add(k * Math.PI / 36);
  const pts = [...new Set(tris.flat())].map((p) => [dot(p, base), dot(p, side)]);
  return [...angles].map((t) => { const c = Math.cos(t), s = Math.sin(t); let a = 1e9, b = -1e9, d = 1e9, e = -1e9; for (const [x, y] of pts) { const u = x * c + y * s, v = y * c - x * s; if (u < a) a = u; if (u > b) b = u; if (v < d) d = v; if (v > e) e = v; } return { w: b - a, d: e - d, x: add(mul(base, c), mul(side, s)), y: add(mul(side, c), mul(base, -s)) }; }).sort((p, q) => p.w * p.d - q.w * q.d);
}

// ---- cutting a piece that is larger than the bed
function split(tris, axis, pos) { // returns the part below and the part above, both closed
  const low = [], high = [], u = (axis + 1) % 3, v = (axis + 2) % 3, next = new Map(), made = new Map(), id = (p) => p.join();
  const meet = (a, b) => { // the same edge gives the same point, whichever way it runs
    const flip = a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2]; if (flip) [a, b] = [b, a];
    const k = id(a) + '|' + id(b); if (!made.has(k)) { const t = (pos - a[axis]) / (b[axis] - a[axis]), p = add(a, mul(sub(b, a), t)); p[axis] = pos; made.set(k, p); } return made.get(k);
  };
  for (const t of tris) {
    const n = t.filter((p) => p[axis] < pos).length;
    if (n === 3) { low.push(t); continue; } if (!n) { high.push(t); continue; }
    const i = t.findIndex((p, k) => (p[axis] < pos) === (n === 1) && (t[(k + 1) % 3][axis] < pos) !== (n === 1) && (t[(k + 2) % 3][axis] < pos) !== (n === 1)); // the corner on its own
    const a = t[i], b = t[(i + 1) % 3], c = t[(i + 2) % 3], p = meet(a, b), q = meet(a, c), one = [[a, p, q]], two = [[p, b, c], [p, c, q]];
    (n === 1 ? low : high).push(...one); (n === 1 ? high : low).push(...two);
    if (n === 1) next.set(q, p); else next.set(p, q); // along the cut, with the material of the lower part on the left when seen from above
  }
  const loops = [], open = new Set(next.keys());
  while (open.size) { const start = open.values().next().value, loop = []; let p = start; while (open.has(p)) { open.delete(p); loop.push(p); p = next.get(p); } if (loop.length > 2) loops.push(loop); }
  const flat = loops.map((l) => ({ l, q: l.map((p) => [p[u], p[v]]) })).map((o) => ({ ...o, a: area(o.q) })), sign = Math.sign(flat.reduce((m, o) => Math.abs(o.a) > Math.abs(m) ? o.a : m, 0));
  const outer = flat.filter((o) => Math.sign(o.a) === sign), holes = flat.filter((o) => Math.sign(o.a) === -sign);
  for (const o of outer) {
    const mine = holes.filter((h) => contains(o.q, h.q[0])), back = new Map(); for (const x of [o, ...mine]) x.q.forEach((q, i) => back.set(q, x.l[i]));
    for (const t of triangulate(o.q, mine.map((h) => h.q))) { const [a, b, c] = t.map((q) => back.get(q)); low.push([a, b, c]); high.push([a, c, b]); }
  }
  return [low, high];
}
function cutUp(list, size, room) { // list: shells of one piece, already standing on the bed
  let sections = [list]; const parts = size.map((s, k) => s <= room[k] ? 1 : Math.ceil(s / (room[k] - .7)));
  for (let k = 0; k < 3; k++) for (let i = 1; i < parts[k]; i++) {
    let pos = size[k] * i / parts[k] + .31 * (k + 1) - .3; // off centre, so that cuts never meet in the same corner
    while (list.some((t) => t.some((q) => q.some((p) => Math.abs(p[k] - pos) < 5e-4)))) pos += .0037;
    sections = sections.flatMap((s) => { const a = [], b = []; for (const t of s) { const [l, h] = split(t, k, pos); if (l.length) a.push(l); if (h.length) b.push(h); } return [a, b].filter((x) => x.length); });
  }
  return sections;
}
const rest = (list) => { const { lo, hi } = grow(list.flat()), seen = new Map(), f = (p) => { if (!seen.has(p)) seen.set(p, sub(p, lo)); return seen.get(p); }; return { shells: list.map((s) => s.map((t) => t.map(f))), size: sub(hi, lo) }; };

// ---- pieces
export function pieces(model, { bed, flex = false, cut = true }) {
  const room = [bed[0] - 2 * MARGIN, bed[1] - 2 * MARGIN, bed[2]], out = [];
  const fits = (w, d, h) => h <= room[2] && ((w <= room[0] && d <= room[1]) || (w <= room[1] && d <= room[0]));
  for (const part of model.parts.filter((p) => p.source === 'printed' && p.shapes)) {
    const metal = part.shapes.filter((s) => s.finish === 'metal').length, list = shells(part.shapes.filter((s) => s.finish !== 'metal')); if (!list.length) continue;
    const groups = bodies(list, flex).sort((a, b) => b.skin.length - a.skin.length), hard = groups.filter((g) => !flex || g.all[0].kind === 'rigid');
    groups.forEach((g) => {
      const kind = flex ? g.all[0].kind : 'rigid', tris = g.all.flatMap((s) => s.tris), mates = kind === 'rigid' ? hard : groups.filter((x) => !hard.includes(x));
      const name = part.name + (kind === 'flexible' && hard.length ? ', rubber' : '') + (mates.length > 1 ? ` ${mates.indexOf(g) + 1} of ${mates.length}` : '');
      const real = Math.abs(g.skin.reduce((s, x) => s + dot(x.p, x.n) * x.a, 0) / 3), shell = g.skin.reduce((s, x) => s + x.a, 0), solid = Math.min(real, shell * SKIN), grams = (solid + (real - solid) * INFILL) * DENSITY / 1000;
      const options = sides(g, tris); let pick = null;
      for (const o of options) { if (o.cost > options[0].cost + 1500) break; const f = flatTurns(g, o.up, tris).find((t) => fits(t.w, t.d, o.height)); if (f) { pick = { o, f }; break; } }
      const small = !!pick; if (!pick) { const o = options[0]; pick = { o, f: flatTurns(g, o.up, tris)[0] }; }
      const stand = rest(g.all.map((s) => turned(s.tris, pick.f.x, pick.f.y, pick.o.up))), base = { part: part.id, color: g.all.reduce((a, b) => volume(b.tris) > volume(a.tris) ? b : a).shape.color, kind, supports: pick.o.over > 120, metal: metal > 0 };
      let made = [{ ...stand, name, grams }];
      if (!small && cut) {
        const [w, d, h] = stand.size, count = (r) => Math.ceil(w / r[0]) * Math.ceil(d / r[1]), best = count(room) <= count([room[1], room[0]]) ? room : [room[1], room[0], room[2]];
        const sections = cutUp(stand.shells, [w, d, h], best), vol = sections.map((s) => s.reduce((t, x) => t + volume(x), 0)), all = vol.reduce((a, b) => a + b, 0);
        made = sections.map((s, i) => ({ ...rest(s), name: `${name}, section ${i + 1} of ${sections.length}`, grams: grams * vol[i] / all, cut: sections.length }));
      }
      for (let q = 0; q < (part.qty || 1); q++) for (const m of made) out.push({ ...base, ...m, copy: part.qty > 1 ? q + 1 : null, tooBig: !small && !cut });
    });
  }
  return out;
}

// ---- plates. Fills free rectangles, the largest pieces first, and keeps the order that needs the fewest plates.
function pack(list, w, d) {
  let best = null;
  for (const key of [(p) => p.size[0] * p.size[1], (p) => Math.max(p.size[0], p.size[1]), (p) => Math.min(p.size[0], p.size[1]), (p) => p.size[0] + p.size[1]]) {
    const plates = [];
    for (const p of list.slice().sort((a, b) => key(b) - key(a))) {
      const tryOn = (pl) => { let hit = null; for (const f of pl.free) for (const turn of [false, true]) { const a = p.size[turn ? 1 : 0] + GAP, b = p.size[turn ? 0 : 1] + GAP; if (a <= f.w + .001 && b <= f.d + .001) { const s = Math.min(f.w - a, f.d - b); if (!hit || s < hit.s) hit = { s, x: f.x, y: f.y, a, b, turn }; } } return hit; };
      let pl, hit = null; for (pl of plates) if ((hit = tryOn(pl))) break;
      if (!hit) { pl = { free: [{ x: 0, y: 0, w: w + GAP, d: d + GAP }], put: [] }; plates.push(pl); hit = tryOn(pl); }
      pl.put.push({ piece: p, x: hit.x, y: hit.y, turn: hit.turn });
      const cutOut = pl.free.flatMap((f) => { if (hit.x >= f.x + f.w || hit.x + hit.a <= f.x || hit.y >= f.y + f.d || hit.y + hit.b <= f.y) return [f]; const r = []; if (hit.x > f.x) r.push({ ...f, w: hit.x - f.x }); if (hit.x + hit.a < f.x + f.w) r.push({ ...f, x: hit.x + hit.a, w: f.x + f.w - hit.x - hit.a }); if (hit.y > f.y) r.push({ ...f, d: hit.y - f.y }); if (hit.y + hit.b < f.y + f.d) r.push({ ...f, y: hit.y + hit.b, d: f.y + f.d - hit.y - hit.b }); return r; });
      pl.free = cutOut.filter((f, i) => f.w > 1 && f.d > 1 && !cutOut.some((g, j) => i !== j && f.x >= g.x && f.y >= g.y && f.x + f.w <= g.x + g.w && f.y + f.d <= g.y + g.d && (j < i || f.w * f.d < g.w * g.d)));
    }
    if (!best || plates.length < best.length) best = plates;
  }
  return best;
}

// The whole plan. Every plate is one print.
export function plan(model, setup) {
  const all = pieces(model, setup), good = all.filter((p) => !p.tooBig), [W, D] = setup.bed, plates = [];
  for (const kind of ['rigid', 'flexible']) for (const pl of pack(good.filter((p) => p.kind === kind), W - 2 * MARGIN, D - 2 * MARGIN)) {
    const w = Math.max(...pl.put.map((q) => q.x + q.piece.size[q.turn ? 1 : 0])), d = Math.max(...pl.put.map((q) => q.y + q.piece.size[q.turn ? 0 : 1])), ox = (W - w) / 2, oy = (D - d) / 2;
    plates.push({ n: plates.length + 1, kind, grams: pl.put.reduce((s, q) => s + q.piece.grams, 0), height: Math.max(...pl.put.map((q) => q.piece.size[2])), supports: pl.put.some((q) => q.piece.supports),
      items: pl.put.map(({ piece, x, y, turn }) => { const at = [x + ox, y + oy], [sw, sd] = turn ? [piece.size[1], piece.size[0]] : piece.size, seen = new Map(), f = (p) => { if (!seen.has(p)) seen.set(p, turn ? [piece.size[1] - p[1] + at[0], p[0] + at[1], p[2]] : [p[0] + at[0], p[1] + at[1], p[2]]); return seen.get(p); }; return { ...piece, at, foot: [sw, sd], shells: piece.shells.map((s) => s.map((t) => t.map(f))) }; }) });
  }
  const grams = (k) => Math.round(plates.filter((p) => p.kind === k).reduce((s, p) => s + p.grams, 0));
  return { bed: setup.bed, plates, pieces: good.length, tooBig: all.filter((p) => p.tooBig).map((p) => ({ part: p.part, name: p.name, size: p.size.map(Math.round) })), cut: [...new Set(good.filter((p) => p.cut).map((p) => p.part))], grams: { rigid: grams('rigid'), flexible: grams('flexible') } };
}

// Filament the plan needs and the shopping list lacks.
export function filament(model, grams) {
  const names = (model.supplies || []).map((s) => s.name), has = (re) => names.some((n) => re.test(n)), out = [];
  if (grams.rigid) out.push({ name: 'PETG or PLA filament', grams: grams.rigid, listed: names.some((n) => /filament|petg|\bpla\b|\babs\b|\basa\b/i.test(n) && !/tpu|flex/i.test(n)) });
  if (grams.flexible) out.push({ name: 'Flexible filament (TPU)', grams: grams.flexible, listed: has(/tpu|flexible/i) });
  return out;
}
