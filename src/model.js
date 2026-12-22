// Reads and checks model.json, the file the agent owns. All lengths are millimetres, y is up.
import { guideErrors, guideMissing } from '../web/guide.js';
import { simErrors, powerBudget } from '../web/sim.js';
import { pinNames } from '../web/wires.js';
import { screwErrors } from '../web/screws.js';
import { Bench } from '../web/bench3d.js';
import { area, contains, toEdge } from '../web/polygon.js';

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const vec = (v) => Array.isArray(v) && v.length === 3 && v.every(num);
const ID = /^[a-zA-Z][a-zA-Z0-9_-]{0,40}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const SOURCES = ['printed', 'bought', 'owned', 'supply'];
const KINDS = ['power', 'signal', 'ground'];
const FINISHES = ['matte', 'plastic', 'gloss', 'rubber', 'metal', 'brushed'];
const MOST = 20000; // copies of one shape, so a typo cannot freeze the page

const pair = (v) => Array.isArray(v) && v.length === 2 && v.every(num);
// One outline that never touches itself.
function loop(p) {
  if (!Array.isArray(p) || p.length < 3 || p.length > 2000 || !p.every(pair) || Math.abs(area(p)) < 1e-6) return false;
  const turn = (o, a, b) => Math.sign((a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])), n = p.length;
  if (p.some((a, i) => Math.hypot(a[0] - p[(i + 1) % n][0], a[1] - p[(i + 1) % n][1]) < 1e-3)) return false;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (!i && j === n - 1) continue; const [a, b, c, d] = [p[i], p[i + 1], p[j], p[(j + 1) % n]]; if (turn(a, b, c) !== turn(a, b, d) && turn(c, d, a) !== turn(c, d, b)) return false; }
  return true;
}
// Holes must lie inside the shape and apart from each other, or there is no solid left to print.
function holeErrors(s, where) {
  if (!Array.isArray(s.holes)) return [`${where}: "holes" must be a list`];
  if (s.shape === 'sphere' || s.shape === 'tube') return [`${where}: a ${s.shape} cannot have "holes"`];
  const good = (h) => h && (h.outline ? loop(h.outline) : pair(h.at) && (h.radius !== undefined ? num(h.radius) && h.radius > 0 : pair(h.size) && h.size.every((v) => v > 0)) && (h.round === undefined || (num(h.round) && h.round >= 0)));
  const bad = s.holes.findIndex((h) => !good(h)); if (bad >= 0) return [`${where}: holes[${bad}] needs "at": [x, z] with "radius" or "size": [x, z], or an "outline"`];
  if (s.shape === 'plate' ? !loop(s.outline) : s.shape === 'box' ? !vec(s.size) : !num(s.radius)) return []; // reported already
  const { outline, holes } = Bench.profile(s), e = [];
  holes.forEach((h, i) => {
    if (!h.every((q) => contains(outline, q) && toEdge(outline, q) > .05) || outline.some((q) => contains(h, q))) e.push(`${where}: holes[${i}] reaches the edge of the shape`);
    holes.slice(0, i).forEach((g, k) => { if (h.some((q) => contains(g, q) || toEdge(g, q) < .05) || g.some((q) => contains(h, q) || toEdge(h, q) < .05)) e.push(`${where}: holes[${k}] and holes[${i}] touch`); });
  });
  return e;
}

function shapeErrors(s, where) {
  const e = [], pos = (k) => { if (!(num(s[k]) && s[k] > 0)) e.push(`${where}: "${k}" must be a number above 0`); };
  if (!s || typeof s !== 'object') return [`${where}: must be an object`];
  if (s.shape === 'box') { if (!(vec(s.size) && s.size.every((v) => v > 0))) e.push(`${where}: "size" must be [width, height, depth] above 0`); if (s.round !== undefined && !(num(s.round) && s.round >= 0)) e.push(`${where}: "round" must be 0 or more`); }
  else if (s.shape === 'sphere') pos('radius');
  else if (s.shape === 'tube') { pos('radius'); if (!(Array.isArray(s.path) && s.path.length > 1 && s.path.length <= 500 && s.path.every(vec) && s.path.every((p, i) => !i || Math.hypot(...p.map((v, k) => v - s.path[i - 1][k])) > .01))) e.push(`${where}: "path" must be a list of 2 to 500 different [x, y, z] points`); }
  else if (s.shape === 'cylinder') {
    pos('height');
    if (s.radius === undefined) { pos('radiusBottom'); pos('radiusTop'); } else pos('radius');
    if (s.axis !== undefined && !['x', 'y', 'z'].includes(s.axis)) e.push(`${where}: "axis" must be x, y or z`);
    if (s.wall !== undefined && !(num(s.wall) && s.wall > 0)) e.push(`${where}: "wall" must be a number above 0`);
    if ((s.holes || []).length && (s.radius === undefined || s.wall !== undefined)) e.push(`${where}: "holes" need a plain cylinder with "radius" and no "wall"`);
  } else if (s.shape === 'plate') {
    pos('height');
    if (!loop(s.outline)) e.push(`${where}: "outline" must be a list of at least three [x, z] points that do not cross`);
  } else e.push(`${where}: "shape" must be box, cylinder, sphere, plate or tube`);
  if (s.holes !== undefined) e.push(...holeErrors(s, where));
  if (s.at !== undefined && !vec(s.at)) e.push(`${where}: "at" must be [x, y, z]`);
  if (s.rotate !== undefined && !vec(s.rotate)) e.push(`${where}: "rotate" must be [x, y, z] degrees`);
  if (s.color !== undefined && !COLOR.test(s.color)) e.push(`${where}: "color" must look like #a1b2c3`);
  if (s.finish !== undefined && !FINISHES.includes(s.finish)) e.push(`${where}: "finish" must be one of ${FINISHES.join(', ')}`);
  if (s.repeat !== undefined) {
    const rules = [].concat(s.repeat);
    if (!rules.length || !rules.every((u) => u && Number.isInteger(u.count) && u.count > 0 && (vec(u.step) !== vec(u.turn)))) e.push(`${where}: "repeat" needs a whole "count" and either "step" or "turn" as [x, y, z]`);
    else if (rules.reduce((n, u) => n * u.count, 1) > MOST) e.push(`${where}: "repeat" makes too many copies`);
  }
  return e;
}

export function checkModel(m, catalog) {
  const errors = [], warnings = [], ids = new Map();
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { errors: ['model.json must hold an object'], warnings };
  if (m.version !== 1) errors.push('"version" must be 1');
  if (typeof m.title !== 'string' || !m.title.trim()) errors.push('"title" is missing');
  if (m.budget !== undefined && !(num(m.budget) && m.budget >= 0)) errors.push('"budget" must be a number');
  if (!Array.isArray(m.parts)) return { errors: [...errors, '"parts" must be a list'], warnings };
  m.parts.forEach((p, i) => {
    const w = `parts[${i}]${p && p.id ? ` (${p.id})` : ''}`;
    if (!p || typeof p !== 'object') { errors.push(`${w}: must be an object`); return; }
    if (!ID.test(p.id || '')) errors.push(`${w}: "id" must start with a letter and use only letters, digits, - and _`);
    else if (ids.has(p.id)) errors.push(`${w}: the id is used twice`);
    ids.set(p.id, p);
    if (typeof p.name !== 'string' || !p.name) errors.push(`${w}: "name" is missing`);
    if (!SOURCES.includes(p.source)) errors.push(`${w}: "source" must be one of ${SOURCES.join(', ')}`);
    if (p.at !== undefined && !vec(p.at)) errors.push(`${w}: "at" must be [x, y, z]`);
    if (p.rotate !== undefined && !vec(p.rotate)) errors.push(`${w}: "rotate" must be [x, y, z] degrees`);
    if (p.qty !== undefined && !(Number.isInteger(p.qty) && p.qty > 0)) errors.push(`${w}: "qty" must be a whole number above 0`);
    if (p.price !== undefined && !(num(p.price) && p.price >= 0)) errors.push(`${w}: "price" must be a number`);
    if (p.catalog !== undefined && !catalog.has(p.catalog)) errors.push(`${w}: "${p.catalog}" is not in the catalog. Remove "catalog" and give the part its own "shapes" and "price"`);
    if (p.shapes === undefined) { if (!catalog.has(p.catalog)) errors.push(`${w}: needs "shapes" or a "catalog" id`); }
    else if (!Array.isArray(p.shapes) || !p.shapes.length) errors.push(`${w}: "shapes" must be a list with at least one shape`);
    else p.shapes.forEach((s, k) => errors.push(...shapeErrors(s, `${w} shapes[${k}]`)));
    if (p.pins !== undefined && !(p.pins && typeof p.pins === 'object' && Object.values(p.pins).every(vec))) errors.push(`${w}: "pins" must look like {"+": [x, y, z]}`);
    if (p.electric !== undefined && !(p.electric && typeof p.electric === 'object' && Object.values(p.electric).every((v) => v === true || (num(v) && v >= 0)) && p.electric.converter !== 0)) errors.push(`${w}: "electric" must hold numbers`);
    if (p.source === 'bought' && !p.catalog && p.price === undefined) warnings.push(`${w}: bought, but has no "catalog" id or "price", so the cart cannot total it`);
  });
  if (m.supplies !== undefined) {
    if (!Array.isArray(m.supplies)) errors.push('"supplies" must be a list');
    else m.supplies.forEach((s, i) => { if (!s || typeof s.name !== 'string' || !num(s.price) || s.price < 0) errors.push(`supplies[${i}]: needs "name" and "price"`); });
  }
  if (m.code !== undefined) {
    if (!Array.isArray(m.code)) errors.push('"code" must be a list');
    else m.code.forEach((c, i) => {
      const w = `code[${i}]${c && c.id ? ` (${c.id})` : ''}`, texts = (v) => v === undefined || (Array.isArray(v) && v.every((s) => typeof s === 'string' && s));
      if (!c || typeof c !== 'object') { errors.push(`${w}: must be an object`); return; }
      if (!/^[a-z][a-z0-9_]{0,40}$/.test(c.id || '')) errors.push(`${w}: "id" must start with a letter and use only a-z, 0-9 and _`);
      else if (m.code.findIndex((x) => x && x.id === c.id) !== i) errors.push(`${w}: the id is used twice`);
      if (typeof c.name !== 'string' || !c.name) errors.push(`${w}: "name" is missing`);
      const part = ids.get(c.board), board = part && catalog.get(part.catalog)?.program;
      if (!part) errors.push(`${w}: "board" must be the id of a part`);
      else if (!board && !c.fqbn && c.upload !== 'ssh') errors.push(`${w}: ${c.board} is not a board the catalog knows, so set "fqbn", or "upload": "ssh" for a small Linux computer`);
      if (c.fqbn !== undefined && !/^[\w-]+:[\w-]+:[\w-]+(:[\w=,.-]+)?$/.test(c.fqbn)) errors.push(`${w}: "fqbn" must look like esp32:esp32:esp32`);
      if (!texts(c.libraries) || (c.libraries || []).some((l) => !/^[A-Za-z0-9][\w .-]*(@[\w.-]+)?$/.test(l))) errors.push(`${w}: "libraries" must be a list of Arduino library names, such as "VL53L1X@1.3.1"`);
      if (!texts(c.before) || !texts(c.after)) errors.push(`${w}: "before" and "after" must be lists of steps`);
    });
  }
  if (m.screws !== undefined) errors.push(...screwErrors(m.screws, ids));
  if (m.guide !== undefined) { const e = guideErrors(m.guide, ids); errors.push(...e); if (!e.length) for (const p of guideMissing(m)) warnings.push(`guide: no step adds ${p.name}`); }
  if (m.simulate !== undefined) errors.push(...simErrors(m.simulate, ids));
  if (m.wiring !== undefined) {
    if (!Array.isArray(m.wiring)) errors.push('"wiring" must be a list');
    else m.wiring.forEach((w, i) => checkWire(w, i, ids, catalog, errors, warnings));
  }
  if (!errors.length) warnings.push(...powerBudget(m, catalog).problems.map((t) => 'power: ' + t));
  return { errors, warnings };
}

const split = (s) => { const i = String(s).indexOf('.'); return [String(s).slice(0, i), String(s).slice(i + 1)]; };
function checkWire(w, i, ids, catalog, errors, warnings) {
  const at = `wiring[${i}]`;
  if (!w || typeof w.from !== 'string' || typeof w.to !== 'string') { errors.push(`${at}: needs "from" and "to" as "partId.pin"`); return; }
  if (!KINDS.includes(w.kind)) errors.push(`${at}: "kind" must be ${KINDS.join(', ')}`);
  const [a, ap] = split(w.from), [b, bp] = split(w.to);
  let ok = true;
  for (const [id, pin, end] of [[a, ap, w.from], [b, bp, w.to]]) if (!ids.has(id) || !pin) { errors.push(`${at}: "${end}" does not name a part and a pin`); ok = false; }
  if (!ok) return;
  const A = catalog.get(ids.get(a).catalog), B = catalog.get(ids.get(b).catalog);
  if (w.count !== undefined && !(Number.isInteger(w.count) && w.count > 0 && w.count <= 50)) errors.push(`${at}: "count" must be a whole number above 0`);
  if (w.via !== undefined && !(Array.isArray(w.via) && w.via.length && w.via.length <= 50 && w.via.every(vec))) errors.push(`${at}: "via" must be a list of up to 50 points like [x, y, z]`);
  for (const [part, c, pin] of [[ids.get(a), A, ap], [ids.get(b), B, bp]]) { const known = { ...(c ? c.pins : {}), ...part.pins }; if (Object.keys(known).length && !pinNames(pin).some((n) => Object.hasOwn(known, n))) warnings.push(`${at}: ${part.id} has no pin "${pin}". Its pins are ${Object.keys(known).join(', ')}`); }
  if (w.kind === 'power') {
    if (!num(w.volts)) { warnings.push(`${at}: ${w.from} to ${w.to} has no "volts"`); return; }
    const r = B && B.power && B.power[bp];
    if (r && (w.volts < r[0] || w.volts > r[1])) warnings.push(`${at}: ${w.to} takes ${r[0]} to ${r[1]} V, but gets ${w.volts} V`);
  }
  if (w.kind === 'signal' && A && B) {
    const max = B.logicMax ?? B.logic;
    if (A.logic > (max === 3.3 ? 3.6 : max ?? Infinity)) warnings.push(`${at}: ${w.from} sends ${A.logic} V, but ${w.to} takes ${max} V. Add a level shifter`);
  }
}

// One row per thing to buy, merged by catalog id.
export function cartOf(m, catalog, overrides = {}) {
  const rows = new Map();
  for (const p of m.parts) {
    if (p.source !== 'bought') continue;
    const c = catalog.get(p.catalog), twin = !c && [...rows.values()].find((r) => !r.catalog && r.name === p.name && r.price === (p.price ?? null)), key = p.catalog || (twin ? twin.key : `part-${p.id}`), n = p.qty || 1, row = rows.get(key);
    if (row) { row.qty += n; if (p.use && !row.use.includes(p.use)) row.use += `, ${p.use}`; }
    else rows.set(key, { key, catalog: !!c, name: c ? c.name : p.name, spec: c ? c.spec : p.spec || '', use: p.use || p.name, price: p.price ?? (c ? c.price : null), qty: n, url: typeof p.url === 'string' && /^https:\/\//.test(p.url) ? p.url : null });
  }
  (m.supplies || []).forEach((s, i) => rows.set(`supply-${i}`, { key: `supply-${i}`, name: s.name, spec: '', use: s.use || '', price: s.price, qty: s.qty || 1, url: null }));
  const list = [...rows.values()].map(({ catalog: _, ...r }) => ({ ...r, needed: r.qty, qty: overrides[r.key] ?? r.qty }));
  return { rows: list, total: Math.round(list.reduce((t, r) => t + (r.price || 0) * r.qty, 0) * 100) / 100, unpriced: list.filter((r) => r.price === null).length };
}
