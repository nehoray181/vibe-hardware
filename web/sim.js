// The simulation. No drawing in here, so the page, the command line and the tests all get the same numbers.
// Lengths in the model are millimetres; the physics below uses metres, kilograms and seconds.
const G = 9.81, AIR = 1.2; // m/s², kg/m³
const len = (v) => Math.hypot(...v);
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const clamp = (v) => Math.max(0, Math.min(1, v));
const round = (n, k = 1) => Math.round(n * 10 ** k) / 10 ** k;

export const rimSpeed = (rpm, radius) => rpm * 2 * Math.PI / 60 * radius / 1000; // m/s at the edge of a wheel, radius in mm

// Flight of a ball with air drag and no spin. Stops when the ball touches the ground (y = 0).
export function flight({ from, direction, speed, mass, radius, drag = .5 }) {
  const n = len(direction), r = radius / 1000, k = .5 * AIR * drag * Math.PI * r * r / (mass / 1000), dt = .002;
  let p = from.map((v) => v / 1000), v = direction.map((d) => d / n * speed), t = 0, top = p[1];
  const start = p, path = [[0, ...p]], pull = (u) => { const s = len(u); return [-k * s * u[0], -G - k * s * u[1], -k * s * u[2]]; };
  while (p[1] > r && t < 30) {
    const mid = v.map((x, i) => x + pull(v)[i] * dt / 2), a = pull(mid); // midpoint method
    const next = p.map((x, i) => x + mid[i] * dt); v = v.map((x, i) => x + a[i] * dt); t += dt;
    if (next[1] <= r) { const q = (p[1] - r) / (p[1] - next[1]); p = lerp(p, next, q); t -= dt * (1 - q); path.push([t, ...p]); break; }
    p = next; top = Math.max(top, p[1]); if (Math.round(t / dt) % 10 === 0) path.push([t, ...p]);
  }
  return { path, seconds: t, range: Math.hypot(p[0] - start[0], p[2] - start[2]), top, landing: len(v) };
}

// What the project's "simulate" block gives at a wheel speed.
export function results(sim, rpm = sim.rpm) {
  const out = { rpm };
  if (sim.throw) {
    const w = sim.throw, speed = rimSpeed(rpm, w.wheelRadius) * w.grip;
    out.throw = { speed, ...flight({ ...w, speed }) };
  }
  if (sim.drive) out.drive = { speed: rimSpeed(rpm, sim.drive.wheelRadius) };
  return out;
}

const THROW = { start: 1.4, feedSeconds: .6 };
export const launchAt = (sim) => (sim.throw.start ?? THROW.start) + (sim.throw.feedSeconds ?? THROW.feedSeconds);
// Length of one run in seconds. A drive has no end.
export const duration = (sim, res) => sim.throw ? launchAt(sim) + res.throw.seconds + .4 : Infinity;

function along(points, t) { // t from 0 to 1, even speed
  const d = points.slice(1).map((p, i) => len(p.map((v, k) => v - points[i][k]))); let left = clamp(t) * d.reduce((a, b) => a + b, 0);
  for (let i = 0; i < d.length; i++) { if (left <= d[i]) return lerp(points[i], points[i + 1], d[i] ? left / d[i] : 0); left -= d[i]; }
  return points[points.length - 1];
}
export function flightPoint(path, t) { // metres
  let i = 1; while (i < path.length - 1 && path[i][0] < t) i++;
  const [a, b] = [path[i - 1], path[i]]; return lerp(a, b, clamp((t - a[0]) / (b[0] - a[0] || 1))).slice(1);
}

// Where every moving part is at time t. "clock" only spins the wheels and may run at another pace.
export function pose(sim, model, catalog, res, t, clock = t) {
  const out = {}, part = (id) => model.parts.find((p) => p.id === id);
  for (const m of sim.motion || []) {
    const c = catalog.get(part(m.part).catalog), turns = (c && c.turns) || {}, base = { axis: m.axis || turns.axis || [0, 1, 0], pivot: m.pivot || turns.pivot || [0, 0, 0] };
    if (m.ratio) out[m.part] = { ...base, angle: clock * res.rpm * 6 * m.ratio % 360 };
    else out[m.part] = { ...base, angle: m.turn * clamp((t - (m.start || 0)) / (m.seconds || .3)) };
  }
  if (sim.throw) {
    const w = sim.throw, home = part(w.part).at || [0, 0, 0], go = launchAt(sim), start = w.start ?? THROW.start;
    const at = t >= go ? flightPoint(res.throw.path, t - go).map((v) => v * 1000) : t > start ? along([home, ...(w.feed || []), w.from], ((t - start) / (go - start)) ** 1.6) : home;
    out[w.part] = { angle: 0, slide: at.map((v, i) => v - home[i]) };
  }
  return out;
}

export function simErrors(sim, ids) {
  const e = [], num = (v) => typeof v === 'number' && Number.isFinite(v), pos = (v) => num(v) && v > 0, vec = (v) => Array.isArray(v) && v.length === 3 && v.every(num);
  if (!sim || typeof sim !== 'object' || Array.isArray(sim)) return ['"simulate" must be an object'];
  const bad = (ok, text) => { if (!ok) e.push('simulate: ' + text); };
  if (sim.motion !== undefined && !Array.isArray(sim.motion)) return ['simulate: "motion" must be a list'];
  bad(sim.motion || sim.throw || sim.drive, 'needs "motion", "throw" or "drive"');
  const spins = sim.throw || sim.drive || (sim.motion || []).some((m) => m && m.ratio);
  if (spins || sim.rpm !== undefined) { bad(pos(sim.rpm), '"rpm" must be a number above 0'); bad(sim.maxRpm === undefined || (num(sim.maxRpm) && sim.maxRpm >= sim.rpm), '"maxRpm" must be at least "rpm"'); }
  (sim.motion || []).forEach((m, i) => {
    const w = `motion[${i}]`; if (!m || typeof m !== 'object') return bad(false, `${w} must be an object`);
    bad(ids.has(m.part), `${w} "part" does not name a part`);
    bad(num(m.ratio) !== num(m.turn), `${w} needs either "ratio" (keeps spinning) or "turn" (degrees)`);
    for (const k of ['axis', 'pivot']) bad(m[k] === undefined || vec(m[k]), `${w} "${k}" must be [x, y, z]`);
    bad(!vec(m.axis) || m.axis.some((v) => v), `${w} "axis" must not be zero`);
    bad(m.start === undefined || num(m.start), `${w} "start" must be a number`); bad(m.seconds === undefined || pos(m.seconds), `${w} "seconds" must be above 0`);
  });
  if (sim.throw !== undefined) {
    const w = sim.throw; if (!w || typeof w !== 'object') bad(false, '"throw" must be an object'); else {
      bad(ids.has(w.part), 'throw "part" does not name a part'); bad(vec(w.from), 'throw "from" must be [x, y, z]'); bad(vec(w.direction) && w.direction.some((v) => v), 'throw "direction" must be [x, y, z] and not zero');
      for (const k of ['wheelRadius', 'mass', 'radius']) bad(pos(w[k]), `throw "${k}" must be above 0`);
      bad(num(w.grip) && w.grip > 0 && w.grip <= 1, 'throw "grip" must be between 0 and 1'); bad(w.drag === undefined || (num(w.drag) && w.drag >= 0), 'throw "drag" must be 0 or more');
      bad(!vec(w.from) || !pos(w.radius) || w.from[1] > w.radius, 'throw "from" must be higher than the ball\'s radius');
      bad(w.feed === undefined || (Array.isArray(w.feed) && w.feed.every(vec)), 'throw "feed" must be a list of [x, y, z]');
      for (const k of ['start', 'feedSeconds']) bad(w[k] === undefined || (num(w[k]) && w[k] >= 0), `throw "${k}" must be 0 or more`);
    }
  }
  if (sim.drive !== undefined) bad(sim.drive && pos(sim.drive.wheelRadius), 'drive "wheelRadius" must be above 0');
  return e;
}

// ---- power
// Follows the power wires from every battery and adapter and adds up what the parts draw.
// "usual" and "peak" are estimates in mA at the voltage of the wire that feeds the part.
export function powerBudget(model, catalog) {
  const wires = (model.wiring || []).filter((w) => w.kind === 'power' && w.volts > 0).map((w) => ({ ...w, a: w.from.split('.')[0], b: w.to.split('.')[0] }));
  const byId = new Map(model.parts.map((p) => [p.id, p])), spec = (id) => { const p = byId.get(id); return p.electric || (catalog.get(p.catalog) || {}).electric; };
  const unknown = new Set(), limits = new Map(), into = (id) => wires.filter((w) => w.b === id), ZERO = { usual: 0, peak: 0 };
  const plus = (x, y, k = 1) => ({ usual: x.usual + y.usual * k, peak: x.peak + y.peak * k });
  // Current that part "id" takes from wire "w".
  function draw(id, w, seen) {
    if (seen.includes(id)) return ZERO; // a loop in the wiring
    const e = spec(id), feeds = into(id), main = feeds.reduce((m, f) => f.volts < m.volts ? f : m, feeds[0]), path = [...seen, id];
    if (!e) unknown.add(byId.get(id).name);
    const n = byId.get(id).qty || 1, own = !e || e.source || e.converter || w !== main ? ZERO : { usual: (e.mA || 0) * n, peak: (e.peakmA ?? e.mA ?? 0) * n };
    let out = ZERO, volts = 0;
    for (const o of wires.filter((x) => x.a === id)) {
      const from = feeds.find((f) => f.volts === o.volts) || feeds.reduce((m, f) => f.volts > m.volts ? f : m, feeds[0]); // passes through at the same voltage, or comes from the highest input
      if (from === w) { out = plus(out, draw(o.b, o, path)); volts = Math.max(volts, o.volts); }
    }
    if (e && e.converter) { if (e.maxmA) limits.set(id, { name: byId.get(id).name, ...out, max: e.maxmA, volts }); return plus(ZERO, out, volts / w.volts / e.converter); }
    return plus(own, out);
  }
  const sources = model.parts.filter((p) => { const e = spec(p.id); return e && e.source && wires.some((w) => w.a === p.id); }).map((p) => {
    const e = spec(p.id), out = wires.filter((w) => w.a === p.id), sum = out.reduce((t, w) => plus(t, draw(w.b, w, [p.id])), ZERO), volts = Math.max(...out.map((w) => w.volts));
    return { id: p.id, name: p.name, volts, ...sum, max: e.maxmA, hours: e.mAh && sum.usual ? e.mAh * .8 / sum.usual : null };
  });
  const all = [...sources, ...limits.values()], problems = all.filter((s) => s.max && s.peak > s.max).map((s) => `${s.name} can give ${round(s.max / 1000)} A, but the parts on it can ask for ${round(s.peak / 1000)} A`);
  const stalls = model.parts.filter((p) => (spec(p.id) || {}).stallmA && into(p.id).length).map((p) => ({ name: p.name, amps: spec(p.id).stallmA / 1000 }));
  return { sources, converters: [...limits.values()], problems, stalls, unknown: [...unknown] };
}

// Short plain numbers for the agent.
export function report(model, catalog) {
  const p = powerBudget(model, catalog), amps = (s) => ({ name: s.name, volts: s.volts, usualAmps: round(s.usual / 1000, 2), peakAmps: round(s.peak / 1000, 2), limitAmps: s.max ? s.max / 1000 : null, ...(s.hours ? { hours: round(s.hours) } : {}) });
  const out = { numbersAre: 'estimates for planning, not measurements', power: { sources: p.sources.map(amps), converters: p.converters.map(amps), problems: p.problems, stallCurrents: p.stalls, noData: p.unknown } };
  if (model.simulate && model.simulate.rpm) {
    const r = results(model.simulate); out.motion = { rpm: r.rpm };
    if (r.throw) Object.assign(out.motion, { exitSpeed: round(r.throw.speed), rangeMetres: round(r.throw.range), highestMetres: round(r.throw.top), flightSeconds: round(r.throw.seconds, 2) });
    if (r.drive) out.motion.topSpeed = round(r.drive.speed, 2);
  }
  return out;
}
