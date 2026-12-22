// Screws and nuts: how they look, what to buy, and whether they fit the holes. Millimetres, y is up.
import { Bench } from './bench3d.js';
import { shells, inside } from './print.js';

const num = (v) => typeof v === 'number' && Number.isFinite(v), vec = (v) => Array.isArray(v) && v.length === 3 && v.every(num);
const add = (a, b) => a.map((v, i) => v + b[i]), mul = (a, k) => a.map((v) => v * k), ZERO = [0, 0, 0];
// Standard sizes. Heads are [diameter, height]; hex is the key for a socket head, flat the one for a button or countersunk head.
const SIZES = {
  M2: { d: 2, pitch: .4, socket: [3.8, 2], button: [3.5, 1.3], pan: [4, 1.6], countersunk: [3.8, 1.2], hex: 1.5, flat: 1.3, nut: [4, 1.6] },
  'M2.5': { d: 2.5, pitch: .45, socket: [4.5, 2.5], button: [4.7, 1.5], pan: [5, 2.1], countersunk: [4.7, 1.5], hex: 2, flat: 1.5, nut: [5, 2] },
  M3: { d: 3, pitch: .5, socket: [5.5, 3], button: [5.7, 1.65], pan: [5.6, 2.4], countersunk: [5.5, 1.65], hex: 2.5, flat: 2, nut: [5.5, 2.4] },
  M4: { d: 4, pitch: .7, socket: [7, 4], button: [7.6, 2.2], pan: [8, 3.1], countersunk: [8.4, 2.7], hex: 3, flat: 2.5, nut: [7, 3.2] },
  M5: { d: 5, pitch: .8, socket: [8.5, 5], button: [9.5, 2.75], pan: [9.5, 3.7], countersunk: [9.3, 2.7], hex: 4, flat: 3, nut: [8, 4.7] },
  M6: { d: 6, pitch: 1, socket: [10, 6], button: [10.5, 3.3], pan: [12, 4.6], countersunk: [11.3, 3.3], hex: 5, flat: 4, nut: [10, 5.2] },
  M8: { d: 8, pitch: 1.25, socket: [13, 8], button: [14, 4.4], pan: [16, 6], countersunk: [15.8, 4.65], hex: 6, flat: 5, nut: [13, 6.8] },
};
const HEADS = { socket: 'socket head', button: 'button head', pan: 'pan head', countersunk: 'countersunk', set: 'set screw' };
const own = (s) => typeof s.size === 'number'; // a pointed screw for wood, plastic or a wall plug, by its diameter
const spec = (s) => own(s) ? { d: s.size, pitch: s.size * .42, pan: [s.size * 2, s.size * .65], countersunk: [s.size * 2, s.size * .6] } : SIZES[s.size];
const headOf = (s) => s.head || (own(s) ? 'pan' : 'socket');
const host = (s) => s.moves || s.holds[0];

export function screwErrors(list, ids) {
  if (!Array.isArray(list)) return ['"screws" must be a list'];
  return list.flatMap((s, i) => {
    const w = `screws[${i}]`, e = []; if (!s || typeof s !== 'object') return [`${w}: must be an object`];
    if (own(s) ? !(s.size >= 1 && s.size <= 12) : !Object.hasOwn(SIZES, s.size)) return [`${w}: "size" must be one of ${Object.keys(SIZES).join(', ')}, or the diameter in mm of a pointed screw`];
    if (!(num(s.length) && s.length > 0 && s.length <= 300)) e.push(`${w}: "length" must be a number above 0`);
    if (s.head !== undefined && !(own(s) ? ['pan', 'countersunk'] : Object.keys(HEADS)).includes(s.head)) e.push(`${w}: "head" must be ${(own(s) ? ['pan', 'countersunk'] : Object.keys(HEADS)).join(', ')}`);
    if (!Array.isArray(s.at) || !s.at.length || s.at.length > 500 || !s.at.every(vec)) e.push(`${w}: "at" must be a list of points like [[x, y, z]]`);
    if (!vec(s.into) || Math.hypot(...s.into) < 1e-6) e.push(`${w}: "into" must be the direction the screw goes in, like [0, -1, 0]`);
    if (!Array.isArray(s.holds) || !s.holds.length || !s.holds.every((id) => ids.has(id))) e.push(`${w}: "holds" must list the ids of the parts it joins, the one under the head first`);
    for (const k of ['from', 'moves']) if (s[k] !== undefined && !ids.has(s[k])) e.push(`${w}: "${k}" must be the id of a part`);
    if (s.nut !== undefined && !(num(s.nut) && s.nut >= 0 && !own(s))) e.push(`${w}: "nut" must be the distance in mm from the head to the nut, and needs an M size`);
    return e;
  });
}

const dir = (s) => mul(s.into, 1 / Math.hypot(...s.into));
// The turn that points a screw drawn along -y into its direction.
const turnOf = ([x, y, z]) => [Math.asin(Math.max(-1, Math.min(1, -z))) * 180 / Math.PI, 0, Math.hypot(x, y) < 1e-9 ? 0 : Math.atan2(x, -y) * 180 / Math.PI];
const hexagon = (across) => Array.from({ length: 6 }, (_, i) => { const a = i / 3 * Math.PI, r = across / Math.sqrt(3); return [r * Math.cos(a), r * Math.sin(a)]; });
const STEEL = { color: '#c3c7cd', finish: 'metal' }, DARK = { color: '#17181c', finish: 'matte' };

// One screw along -y. The point under its head is [0, 0, 0]; a countersunk or set screw starts there with its top.
function drawn(s) {
  const z = spec(s), head = headOf(s), [D, k] = z[head] || [0, 0], L = s.length, r = z.d / 2, sunk = head === 'countersunk', out = [], put = (m, y) => out.push({ ...STEEL, ...m, at: [0, y, 0] });
  const slot = (y) => { if (own(s) || head === 'pan') for (const size of [[D * .5, .08, D * .11], [D * .11, .08, D * .5]]) put({ ...DARK, shape: 'box', size }, y); else put({ ...DARK, shape: 'plate', height: .08, outline: hexagon(z.flat) }, y); };
  if (head === 'socket') { put({ shape: 'cylinder', radius: D / 2, height: k * .45 }, k * .225); put({ shape: 'cylinder', radius: D / 2, height: k * .55, holes: [{ outline: hexagon(z.hex) }] }, k * .725); put({ ...DARK, shape: 'plate', height: .06, outline: hexagon(z.hex * .98) }, k * .45 + .03); }
  else if (sunk) { put({ shape: 'cylinder', radiusBottom: r, radiusTop: D / 2, height: k }, -k / 2); slot(.03); }
  else if (head === 'set') put({ ...DARK, shape: 'plate', height: .08, outline: hexagon(z.d / 2) }, .03);
  else { put({ shape: 'cylinder', radius: D / 2, height: k * .4 }, k * .2); put({ shape: 'cylinder', radiusBottom: D / 2, radiusTop: D * .33, height: k * .6 }, k * .7); slot(k + .03); }
  const top = sunk ? k : 0, tip = own(s) ? Math.min(z.d * 1.2, L / 3) : 0, body = L - top - tip, step = Math.max(z.pitch * 2, body / 60), n = Math.max(1, Math.floor(body / step));
  put({ shape: 'cylinder', radius: r * .84, height: body }, -top - body / 2);
  out.push({ ...STEEL, shape: 'cylinder', radiusBottom: r * .84, radiusTop: r, height: step * .55, at: [0, -top - step * .5, 0], down: step, count: n });
  if (tip) put({ shape: 'cylinder', radiusBottom: r * .08, radiusTop: r * .84, height: tip }, -L + tip / 2);
  if (s.nut !== undefined) put({ shape: 'plate', height: z.nut[1], outline: hexagon(z.nut[0]), holes: [{ at: [0, 0], radius: r * .9 }] }, -s.nut - z.nut[1] / 2);
  return out;
}

export function screwName(s) {
  const head = headOf(s); return own(s) ? `${s.size} × ${s.length} mm screw, ${HEADS[head]}` : `${s.size} × ${s.length} ${head === 'set' ? 'set screw' : `screw, ${HEADS[head]}`}`;
}
const namesOf = (model) => new Map(model.parts.map((p) => [p.id, p.name]));
const kindOf = (s, names) => `screw ${screwName(s)}${s.from ? ` from ${names.get(s.from)}` : ''}`;

// What the 3D view needs: one entry per line of the list. It follows the part it sits on and comes out along "out" in the exploded view.
export function screwScene(model) {
  const names = namesOf(model);
  return (model.screws || []).map((s, i) => {
    const d = dir(s), rotate = turnOf(d), one = drawn(s);
    const shapes = s.at.flatMap((at) => one.map(({ down, count, ...m }) => ({ ...m, rotate, at: add(at, Bench.rotate(m.at, rotate)), ...(count > 1 ? { repeat: { count, step: Bench.rotate([0, -down, 0], rotate) } } : {}) })));
    return { id: `screw:${i}`, kind: kindOf(s, names), follows: host(s), out: mul(d, -(s.length + 8)), shapes };
  });
}

// One row per kind of screw or nut. "included" ones come with a part, so they are not on the shopping list.
export function screwList(model) {
  const rows = new Map(), names = namesOf(model);
  const row = (id, name, more) => { if (!rows.has(id)) rows.set(id, { id, name, count: 0, included: null, ...more, places: [] }); return rows.get(id); };
  for (const s of model.screws || []) {
    const n = s.at.length, z = spec(s), head = headOf(s), r = row(kindOf(s, names), screwName(s), { included: s.from ? names.get(s.from) : null, key: own(s) || head === 'pan' ? null : head === 'socket' ? z.hex : head === 'set' ? z.d / 2 : z.flat });
    r.count += n; r.places.push({ count: n, parts: [...new Set(s.holds.map((id) => names.get(id)).concat(s.wall ? ['the wall'] : []))], note: s.note || null });
    if (s.nut !== undefined) { const q = row(`nut ${s.size}`, `${s.size} nut`, { key: null }); q.count += n; }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}
export const screwText = (model) => screwList(model).filter((r) => !r.included).map((r) => `${r.count} × ${r.name}`);

// Compares every screw with the real geometry: does it reach, bite and clear, and does every small hole have one?
export function screwProblems(model, catalog) {
  const list = model.screws || [], out = new Set(), solid = new Map(), parts = model.parts.filter((p) => p.shapes || catalog.get(p.catalog));
  const place = (p, v) => add(Bench.rotate(v, p.rotate || ZERO), p.at || ZERO);
  const back = (p, v) => { const d = v.map((x, i) => x - (p.at || ZERO)[i]), ax = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((a) => Bench.rotate(a, p.rotate || ZERO)); return ax.map((a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2]); };
  const of = (p) => { if (!solid.has(p.id)) solid.set(p.id, shells(p.shapes || catalog.get(p.catalog).shapes)); return solid.get(p.id); };
  const hit = (p, v) => { const q = back(p, v); return of(p).some((s) => inside(s, q, -.02)); };
  const lines = list.flatMap((s) => { const d = dir(s); return s.at.map((at) => ({ at, d, L: s.length, holds: s.holds })); });
  for (const s of list) {
    const z = spec(s), d = dir(s), u = Math.abs(d[1]) < .9 ? [0, 1, 0] : [1, 0, 0], a = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]], e = mul(a, 1 / Math.hypot(...a)), f = [d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]];
    const ring = (at, y, r) => Array.from({ length: 12 }, (_, k) => { const t = k / 6 * Math.PI; return add(add(at, mul(d, y)), add(mul(e, r * Math.cos(t)), mul(f, r * Math.sin(t)))); });
    const [D, k] = z[headOf(s)] || [0, 0], sunk = ['countersunk', 'set'].includes(headOf(s)), held = s.holds.map((id) => parts.find((p) => p.id === id)).filter(Boolean), others = parts.filter((p) => !s.holds.includes(p.id));
    s.at.forEach((at) => {
      const who = `${screwName(s)} at ${at.map((v) => Math.round(v * 10) / 10).join(', ')}`, depth = (p, r, share) => { let n = 0; for (let y = .25; y < s.length; y += .5) if (ring(at, y, r).filter((q) => hit(p, q)).length >= share) n += .5; return n; };
      // A slot is wide one way only, so it still has material on two opposite sides of the screw.
      const slot = (p) => { for (let y = .25; y < s.length; y += .5) { const q = ring(at, y, z.d / 2 + .6).map((v) => hit(p, v)); if (q.some((v, k) => v && q[(k + 6) % 12])) return true; } return false; };
      held.forEach((p, i) => {
        if (!depth(p, z.d / 2 + .6, 6) && !slot(p)) { out.add(`${who} does not go through ${p.name}`); return; }
        if (p.source !== 'printed' || s.wall || s.from) return;
        const last = i === held.length - 1 && s.nut === undefined, bite = depth(p, z.d / 2 - .06, 8);
        if (last && bite < z.d) out.add(`${who} holds only ${bite} mm of ${p.name}. Make it longer, or the hole narrower`);
        if (!last && bite) out.add(`${who} bites into ${p.name}, so it cannot pull the parts together. Make that hole wider`);
      });
      if (s.nut !== undefined && s.nut + z.nut[1] > s.length) out.add(`${who} is too short for its nut`);
      if (!sunk) { const p = parts.find((q) => [k * .2, k * .9].some((y) => ring(at, -y, D / 2 + .1).some((v) => hit(q, v)))); if (p) out.add(`The head of ${who} runs into ${p.name}`); }
      for (let y = .5; y < s.length; y += 1) { const p = others.find((q) => ring(at, y, z.d / 2 - .1).some((v) => hit(q, v))); if (p) { out.add(`${who} also runs into ${p.name}`); break; } }
    });
  }
  // round holes the size of a screw in printed parts, with nothing in them
  for (const p of parts.filter((q) => q.source === 'printed')) {
    let n = 0, first = null;
    for (const s of of(p)) for (const h of s.shape.holes || []) {
      if (!(h.radius >= .7 && h.radius <= 2.8) || h.use) continue;
      const H = (s.shape.shape === 'box' ? s.shape.size[1] : s.shape.height) / 2, on = (y) => place(p, s.at.map((v, i) => v + s.axes[0][i] * h.at[0] + s.axes[1][i] * y + s.axes[2][i] * h.at[1]));
      const spots = Array.from({ length: 9 }, (_, i) => on(H * (i / 4.5 - .89)));
      const filled = lines.some((l) => [on(-H), on(H)].some((v) => { const w = v.map((x, i) => x - l.at[i]), t = w[0] * l.d[0] + w[1] * l.d[1] + w[2] * l.d[2]; return Math.hypot(...w.map((x, i) => x - l.d[i] * t)) < .6 && (l.holds.includes(p.id) || (t > -2 * H - 1 && t < l.L + 2 * H + 1)); })) || parts.some((q) => q !== p && spots.some((v) => hit(q, v)));
      if (!filled) { n++; first ||= on(0).map((v) => Math.round(v * 10) / 10 + 0); }
    }
    if (n) out.add(`${n} small ${n === 1 ? 'hole' : 'holes'} in ${p.name} ${n === 1 ? 'has' : 'have'} no screw, the first at ${first.join(', ')}. Add the screws, or give a hole that is not for a screw a "use"`);
  }
  return [...out].map((t) => `screws: ${t}`);
}
