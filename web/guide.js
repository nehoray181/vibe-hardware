// The assembly guide: which parts go on in which order, and the sheets that show it. Millimetres, y is up.
import { Bench } from './bench3d.js';
import { screwScene, screwList, screwName } from './screws.js';

const num = (v) => typeof v === 'number' && Number.isFinite(v), vec = (v) => Array.isArray(v) && v.length === 3 && v.every(num), ZERO = [0, 0, 0];
const add = (a, b) => a.map((v, i) => v + b[i]), sub = (a, b) => a.map((v, i) => v - b[i]), mul = (a, k) => a.map((v) => v * k), unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const texts = (v) => v === undefined || (Array.isArray(v) && v.every((s) => typeof s === 'string' && s.trim()));

export function guideErrors(g, ids) {
  if (!g || typeof g !== 'object' || Array.isArray(g)) return ['"guide" must be an object'];
  const e = []; if (!texts(g.tools) || !texts(g.before)) e.push('guide: "tools" and "before" must be lists of texts');
  if (g.steps === undefined) return e;
  if (!Array.isArray(g.steps) || !g.steps.length) return [...e, 'guide: "steps" must be a list with at least one step'];
  const on = new Set(), bench = new Set();
  g.steps.forEach((s, i) => {
    const w = `guide step ${i + 1}`; if (!s || typeof s !== 'object') { e.push(`${w}: must be an object`); return; }
    if (typeof s.title !== 'string' || !s.title.trim()) e.push(`${w}: "title" is missing`);
    if (s.text !== undefined && typeof s.text !== 'string') e.push(`${w}: "text" must be a text`);
    for (const k of ['add', 'take', 'show', 'join']) if (s[k] !== undefined && !(Array.isArray(s[k]) && s[k].every((id) => ids.has(id)))) e.push(`${w}: "${k}" must list ids of parts`);
    if (s.from !== undefined && !(vec(s.from) || (s.from && typeof s.from === 'object' && !Array.isArray(s.from) && Object.entries(s.from).every(([id, v]) => ids.has(id) && vec(v))))) e.push(`${w}: "from" must be [x, y, z] in mm, or one for each part like {"lid": [0, 80, 0]}`);
    for (const k of ['try', 'apart', 'wires']) if (s[k] !== undefined && typeof s[k] !== 'boolean') e.push(`${w}: "${k}" must be true or false`);
    if (s.view !== undefined && !(Array.isArray(s.view) && s.view.length === 2 && s.view.every(num))) e.push(`${w}: "view" must be [turn, tilt] in degrees`);
    if (!s.try && Array.isArray(s.add)) for (const id of s.add) { if (on.has(id)) e.push(`${w}: ${id} is added twice`); on.add(id); if (s.apart) bench.add(id); }
    if (Array.isArray(s.join)) for (const id of s.join) { if (!bench.delete(id)) e.push(`${w}: "join" can only bring parts from an earlier step with "apart": true, and ${id} is not one`); }
  });
  for (const id of bench) e.push(`guide: ${id} is put together apart, but no later step brings it in with "join"`);
  return e;
}
// Parts that a written guide never puts on.
export function guideMissing(model) { const s = model.guide && model.guide.steps; if (!s) return []; const on = new Set(s.flatMap((x) => x.add || [])); return model.parts.filter((p) => !on.has(p.id)); }

const sizeUp = (parts, shapesOf) => new Map(parts.map((p) => [p.id, Bench.measure(shapesOf(p), p)]));
const around = (boxes) => ({ lo: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.lo[k]))), hi: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.hi[k]))) });
const middle = (b) => mul(add(b.lo, b.hi), .5);
const bulk = (b) => b.size.reduce((n, v) => n * Math.max(v, 1), 1);

// An order for a model without written steps: start at the part with the most screws, then add what is screwed to it, then the rest from the bottom up.
function order(model, shapesOf, box) {
  const left = new Map(model.parts.map((p) => [p.id, p])), screws = model.screws || [], on = new Set(), steps = [];
  const like = (p) => JSON.stringify([p.source, p.catalog, p.shapes]), rank = (p) => [p.source === 'printed' ? 0 : 1, box.get(p.id).lo[1], -bulk(box.get(p.id))], first = (a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || Math.round(x[1] - y[1]) || x[2] - y[2]; };
  const floor = Math.min(...[...box.values()].map((b) => b.lo[1])), low = (p) => p.source === 'printed' && box.get(p.id).lo[1] < floor + 30 ? 0 : 1, holds = (p) => screws.reduce((n, s) => n + (s.holds.includes(p.id) && s.holds.length > 1 ? s.at.length : 0), 0);
  while (left.size) {
    const all = [...left.values()], tied = all.filter((p) => screws.some((s) => s.holds.includes(p.id) && s.holds.some((id) => on.has(id))));
    const p = !on.size ? all.slice().sort((a, b) => holds(b) - holds(a) || low(a) - low(b) || bulk(box.get(b.id)) - bulk(box.get(a.id)))[0] : (tied.length ? tied : all).sort(first)[0];
    const same = !on.size ? [p] : (tied.length ? tied : all).filter((q) => like(q) === like(p)), name = same.length > 1 ? same.map((q) => q.name).join(', ') : p.name;
    steps.push({ title: on.size ? `Add: ${name}` : `Start with: ${name}`, add: same.map((q) => q.id) }); for (const q of same) { on.add(q.id); left.delete(q.id); }
  }
  if ((model.wiring || []).length) steps.push({ title: 'Connect the wires', wires: true });
  return steps;
}

// Every step ready to draw: what is new, what is already there, which screws go in, and where each new part comes from.
export function guideSteps(model, shapesOf) {
  const box = sizeUp(model.parts, shapesOf), written = !!(model.guide && model.guide.steps), screws = model.screws || [], used = new Set(), on = [], bench = new Set();
  const steps = (written ? model.guide.steps : order(model, shapesOf, box)).map((s) => {
    const join = s.join || [], fresh = [...(s.add || []), ...join], take = s.take || [], base = (s.show || (s.apart ? [] : on.filter((id) => !bench.has(id)))).filter((id) => !fresh.includes(id) && !take.includes(id));
    join.forEach((id) => bench.delete(id)); const now = s.apart ? fresh : [...on.filter((id) => !bench.has(id)), ...fresh];
    const go = s.try ? [] : screws.map((x, i) => i).filter((i) => !used.has(i) && screws[i].holds.every((id) => now.includes(id)) && (!screws[i].moves || now.includes(screws[i].moves)) && !(s.apart && screws[i].holds.length === 1));
    go.forEach((i) => used.add(i));
    const rest = base.length ? around(base.map((id) => box.get(id))) : null, from = {};
    for (const id of [...fresh, ...take]) {
      const own = s.from && (Array.isArray(s.from) ? s.from : s.from[id]), b = box.get(id); if (own) { from[id] = own; continue; } if (!rest) { from[id] = ZERO; continue; }
      const x = screws.find((q, i) => go.includes(i) && q.holds.includes(id) && q.holds.some((o) => base.includes(o))); let d;
      if (x) d = mul(unit(x.into), x.holds[0] === id ? -1 : 1);
      else { // away from what it touches, along the axis where the two overlap least
        const near = base.map((o) => box.get(o)).filter((o) => o.lo.every((v, k) => v < b.hi[k] + 3 && o.hi[k] > b.lo[k] - 3)), o = near.length ? near.reduce((x, y) => bulk(y) > bulk(x) ? y : x) : rest, c = sub(middle(b), middle(o)), gap = c.map((v, k) => (Math.abs(v) - (b.hi[k] - b.lo[k] + o.hi[k] - o.lo[k]) / 2) + (k === 1 && v > 0 ? 4 : 0)), k = gap.indexOf(Math.max(...gap)); d = ZERO.map((_, i) => i === k ? Math.sign(c[k]) || 1 : 0); if (k === 1) d = [0, 1, 0]; }
      const deep = Math.abs(d[0]) * b.size[0] + Math.abs(d[1]) * b.size[1] + Math.abs(d[2]) * b.size[2]; from[id] = mul(d, Math.min(220, 45 + deep * .9));
    }
    const step = { title: s.title, text: s.text || '', view: s.view || [35, 25], fresh, take, base, screws: go, from, box, wires: !!s.wires, trial: !!s.try, apart: !!s.apart };
    if (!s.try) on.push(...fresh.filter((id) => !on.includes(id))); if (s.apart) fresh.forEach((id) => bench.add(id)); return step;
  });
  return { written, steps, loose: screws.map((_, i) => i).filter((i) => !used.has(i)) };
}

// ---- what a step looks like
const WALL = 'wall';
// The wall behind parts that are screwed to it: a plate behind all wall screws.
function wall(model, box) {
  const s = (model.screws || []).filter((x) => x.wall); if (!s.length) return null;
  const d = unit(s[0].into), k = d.map(Math.abs).indexOf(Math.max(...d.map(Math.abs))), way = Math.sign(d[k]), held = s.flatMap((x) => x.holds).map((id) => box.get(id)), at = way < 0 ? Math.min(...held.map((b) => b.lo[k])) : Math.max(...held.map((b) => b.hi[k]));
  const pts = s.flatMap((x) => x.at), lo = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i])) - 45), hi = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i])) + 45); lo[k] = way < 0 ? at - 8 : at; hi[k] = way < 0 ? at : at + 8;
  return { ids: new Set(s.flatMap((x) => x.holds)), shapes: [{ shape: 'box', size: sub(hi, lo), at: middle({ lo, hi }), color: '#ffffff' }] };
}
export function stepDrawing(model, step, shapesOf, moved = {}, wires = []) {
  const part = new Map(model.parts.map((p) => [p.id, p])), by = (id) => moved[id] || ZERO, items = [], arrows = [], dashes = [], scene = screwScene(model), onWall = wall(model, step.box);
  const item = (id, off, fresh) => { const p = part.get(id); items.push({ key: id, shapes: shapesOf(p), at: p.at, rotate: p.rotate, off: add(by(id), off), fresh }); };
  step.base.forEach((id) => item(id, ZERO, false)); for (const id of [...step.fresh, ...step.take]) item(id, step.from[id], true);
  if (onWall && [...step.base, ...step.fresh].some((id) => onWall.ids.has(id)) && (step.screws.some((i) => model.screws[i].wall) || step.done.some((i) => model.screws[i].wall))) items.push({ key: WALL, shapes: onWall.shapes, fresh: false });
  for (const i of step.done) { const s = model.screws[i]; const set = [step.base, step.fresh].findIndex((l) => s.holds.every((id) => l.includes(id))); if (set >= 0) items.push({ key: scene[i].id, shapes: scene[i].shapes, off: add(by(scene[i].follows), set ? step.from[s.holds[0]] : ZERO), fresh: !!set }); }
  for (const i of step.screws) {
    const s = model.screws[i], host = step.fresh.includes(s.holds[0]) ? step.from[s.holds[0]] : ZERO, out = mul(unit(s.into), -(s.length * 1.15 + 14)), off = add(add(by(scene[i].follows), host), out);
    items.push({ key: scene[i].id, shapes: scene[i].shapes, off, fresh: true });
    for (const at of s.at) dashes.push([add(add(at, off), mul(unit(s.into), s.length)), add(at, by(scene[i].follows))]);
  }
  if (step.wires) for (const w of wires) items.push({ key: 'wire', shapes: [w], fresh: true });
  // one arrow for parts that touch and move together
  const groups = []; for (const id of [...step.fresh, ...step.take]) {
    const f = step.from[id]; if (Math.hypot(...f) < 1) continue; const b = step.box.get(id), touch = (o) => step.from[o].join() === f.join() && step.take.includes(o) === step.take.includes(id) && step.box.get(o).lo.every((v, k) => v < b.hi[k] + 5 && step.box.get(o).hi[k] > b.lo[k] - 5);
    const near = groups.filter((g) => g.some(touch)), one = [id, ...near.flat()]; for (const g of near) groups.splice(groups.indexOf(g), 1); groups.push(one);
  }
  for (const ids of groups) {
    const f = step.from[ids[0]], u = unit(f), take = step.take.includes(ids[0]), b = around(ids.map((id) => step.box.get(id))), deep = Math.abs(u[0]) * (b.hi[0] - b.lo[0]) + Math.abs(u[1]) * (b.hi[1] - b.lo[1]) + Math.abs(u[2]) * (b.hi[2] - b.lo[2]), c = add(middle(b), by(ids[0]));
    const L = Math.min(110, Math.max(30, Math.hypot(...f) * .7)), near = add(c, mul(u, Math.hypot(...f) - deep / 2 - 4)), a = take ? add(near, mul(u, -L)) : near, z = take ? near : add(near, mul(u, -L)); arrows.push([a, z]);
  }
  return { items, arrows, dashes, yaw: step.view[0], pitch: step.view[1] };
}

export function toolList(model) {
  const g = model.guide || {}, rows = screwList(model), keys = [...new Set(rows.map((r) => r.key).filter(Boolean))].sort((a, b) => a - b), list = [...(g.tools || [])], has = (t) => list.some((x) => x.toLowerCase().includes(t));
  if (keys.length && !has('hex')) list.push(`Hex key${keys.length > 1 ? 's' : ''}: ${keys.join(', ')} mm`);
  if ((model.screws || []).some((s) => (s.head === 'pan' || typeof s.size === 'number')) && !has('screwdriver')) list.push('Phillips screwdriver');
  if ((model.screws || []).some((s) => s.nut !== undefined) && !has('pliers')) list.push('Small pliers, to hold the nuts');
  if ((model.screws || []).some((s) => s.wall)) { if (!has('drill')) list.push('Drill, with a bit that suits the wall plugs'); if (!has('level')) list.push('Spirit level'); }
  return list;
}

// ---- the sheets
let run = 0;
// h() makes an element, moved holds the person's own moves, wires is a list of {from, to, wire, length, shape}
export function guidePage(root, { h, model, shapesOf, moved, wires, big }) {
  const turn = ++run, jobs = [], G = guideSteps(model, shapesOf), done = [], all = new Map(model.parts.map((p) => [p.id, p])), names = (ids) => ids.map((id) => all.get(id).name).join(', ');
  const picture = (label, draw, width, height) => { const c = h('canvas', { role: 'img', 'aria-label': label, width, height }); jobs.push(() => { const d = draw(); if (!Bench.sketch(c, d.items, { ...d, width, height })) c.replaceWith(h('p', { class: 'soft' }, 'Drawings need WebGL 2 in this browser.')); }); return c; };
  const one = (s) => ({ items: [{ key: 'one', shapes: screwScene({ parts: model.parts, screws: [{ ...s, at: [[0, 0, 0]], into: [0, -1, 0] }] })[0].shapes, fresh: true }], yaw: 30, pitch: 14 });
  const tally = (list) => { const m = new Map(); for (const i of list) { const s = model.screws[i], n = screwName(s) + (s.nut !== undefined ? ' and nut' : ''), r = m.get(n) || { s, n, count: 0 }; r.count += s.at.length; m.set(n, r); } return [...m.values()]; };
  const hardware = (rows, size) => rows.map((r) => h('li', {}, h('b', {}, `${r.count}×`), picture(r.n, () => one(r.s), size, size), h('span', {}, r.n)));
  const finished = () => ({ items: [...model.parts.map((p) => ({ key: p.id, shapes: shapesOf(p), at: p.at, rotate: p.rotate, off: moved[p.id], fresh: true })), ...screwScene(model).map((s) => ({ key: s.id, shapes: s.shapes, off: moved[s.follows], fresh: true }))] });
  const kinds = new Map(); for (const p of model.parts) { const k = JSON.stringify([p.catalog, p.shapes, p.rotate]), r = kinds.get(k) || { p, count: 0, names: [] }; r.count++; r.names.push(p.name); kinds.set(k, r); }
  const before = (model.guide && model.guide.before) || [], sheet = (...kids) => h('section', { class: 'paper', dir: 'auto' }, ...kids), rows = [...kinds.values()], bits = tally((model.screws || []).map((_, i) => i));
  const steps = G.steps.map((s, i) => {
    s.done = done.slice(); done.push(...s.screws); const kit = tally(s.screws);
    return h('article', { class: 'step' }, h('header', {}, h('span', { class: 'n' }, String(i + 1)), h('div', { dir: 'auto' }, h('h2', {}, s.title), s.text ? h('p', {}, s.text) : null)),
      h('div', { class: 'show' }, picture(`Step ${i + 1}: ${s.title}. ${s.fresh.length ? 'Adds ' + names(s.fresh) : ''}`, () => stepDrawing(model, s, shapesOf, moved, wires.map((w) => w.shape)), 1240, big ? 1500 : 680), kit.length ? h('ul', { class: 'kit' }, hardware(kit, 150)) : null));
  });
  const per = big ? 1 : 2, sheets = []; for (let i = 0; i < steps.length; i += per) sheets.push(sheet(...steps.slice(i, i + per)));
  const lots = []; for (let i = 0; i < rows.length; i += 16) lots.push(rows.slice(i, i + 16));
  root.replaceChildren(
    sheet(h('div', { class: 'cover' }, h('h1', {}, model.title), h('p', {}, 'Assembly guide'), picture(`${model.title}, finished`, finished, 1240, 1240), h('p', { class: 'small' }, model.summary || ''))),
    sheet(h('h2', {}, 'Before you start'), before.length ? h('ul', { class: 'warnings' }, before.map((t) => h('li', { dir: 'auto' }, t))) : null, h('h3', {}, 'Tools'), h('ul', { class: 'tools' }, (toolList(model).length ? toolList(model) : ['None']).map((t) => h('li', { dir: 'auto' }, t))), bits.length ? [h('h3', {}, 'Screws and nuts'), h('ul', { class: 'bits' }, hardware(bits, 200))] : null),
    ...lots.map((lot, i) => sheet(h('h2', {}, i ? 'Parts, continued' : 'Parts'), h('ul', { class: 'bits parts' }, lot.map((r) => h('li', {}, h('b', {}, `${r.count}×`), picture(r.p.name, () => ({ items: [{ key: r.p.id, shapes: shapesOf(r.p), at: r.p.at, rotate: r.p.rotate, fresh: true }] }), 280, 220), h('span', { dir: 'auto' }, r.names.length > 3 ? `${r.names[0]} and ${r.names.length - 1} more` : r.names.join(', '))))))),
    ...sheets,
    ...(wires.length ? [sheet(h('h2', {}, 'Connect the wires'), h('p', {}, 'Battery and adapter disconnected. Tick each wire when it is in.'), h('table', {}, h('thead', {}, h('tr', {}, ['', 'From', 'To', 'Wire', 'Length'].map((t) => h('th', {}, t)))), h('tbody', {}, wires.map((w) => h('tr', {}, h('td', { class: 'box' }), h('td', {}, w.from), h('td', {}, w.to), h('td', {}, w.wire), h('td', {}, w.length))))))] : []));
  // one drawing at a time, so the page stays usable; printing waits for the last one
  let i = 0; const ready = new Promise((ok) => { const next = () => { if (turn !== run || !root.isConnected) return ok(false); const t = performance.now(); while (i < jobs.length && performance.now() - t < 24) jobs[i++](); if (i < jobs.length) setTimeout(next); else { Bench.sketched(); ok(true); } }; setTimeout(next); });
  return { ready, written: G.written, loose: G.loose.length, steps: G.steps.length };
}
export const leaveGuide = () => { run++; Bench.sketched(); };
