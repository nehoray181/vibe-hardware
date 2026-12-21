import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { Store, PKG, catalog } from '../src/store.js';
import { checkModel, cartOf } from '../src/model.js';
import { createServer } from '../src/server.js';
import { Bench } from '../web/bench3d.js';
import { routeWires, wireList } from '../web/wires.js';
import { plan, filament } from '../web/print.js';
import { exportFile } from '../src/export.js';
import { upload } from '../src/code.js';
import { triangulate, area } from '../web/polygon.js';
import { flight, results, pose, launchAt, powerBudget } from '../web/sim.js';

const bin = path.join(PKG, 'bin/vibe-hardware.js');
let root, store, server, base;
before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-'));
  fs.cpSync(path.join(PKG, 'examples'), root, { recursive: true });
  store = new Store(root); server = createServer(store);
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await server.stop(); fs.rmSync(root, { recursive: true, force: true }); });
const call = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return [r.status, await r.json()]; };
const raw = (headers, method = 'GET', url = '/api/state') => new Promise((ok) => http.request(base + url, { method, headers }, (r) => { r.resume(); ok(r.statusCode); }).end(method === 'POST' ? '{}' : undefined));

test('examples have no errors and no warnings', () => {
  for (const id of store.ids()) { const { errors, warnings } = store.model(id); assert.deepEqual([id, errors, warnings], [id, [], []]); }
});

test('a note and a move travel from the page to a waiting agent and back', async () => {
  const agent = spawn(process.execPath, [bin, 'wait', 'ball-launcher', '--dir', root, '--timeout', '15']); let out = ''; agent.stdout.on('data', (d) => { out += d; });
  const before = store.model('ball-launcher').model.parts.find((p) => p.id === 'esp32').at;
  assert.equal((await call('PUT', '/api/projects/ball-launcher/moves', { part: 'esp32', by: [-35, 0, 5] }))[0], 200);
  const [, d] = await call('POST', '/api/projects/ball-launcher/notes', { text: 'Turn it around', part: 'esp32', point: [1, 2, 3] });
  assert.equal(d.workspace.notes[0].status, 'draft');
  await new Promise((r) => setTimeout(r, 700)); assert.equal(out, '', 'drafts are not handed over');
  await call('POST', '/api/projects/ball-launcher/send', {});
  assert.equal(await new Promise((r) => agent.on('close', r)), 0);
  const got = JSON.parse(out);
  assert.equal(got.notes[0].text, 'Turn it around');
  assert.deepEqual(got.notes[0].point, [before[0] - 35 + 1, before[1] + 2, before[2] + 5 + 3]);
  assert.deepEqual(got.moves, [{ part: 'esp32', partName: 'ESP32 DevKit', by: [-35, 0, 5] }]);
  assert.equal(store.claim('ball-launcher'), null, 'handed over once');
  store.applyMoves('ball-launcher');
  assert.deepEqual(store.model('ball-launcher').model.parts.find((p) => p.id === 'esp32').at, [before[0] - 35, before[1], before[2] + 5]);
  assert.deepEqual(store.workspace('ball-launcher').moves, {});
  execFileSync(process.execPath, [bin, 'reply', 'ball-launcher', got.notes[0].id, 'Turned', '--dir', root]);
  const [, v] = await call('GET', '/api/projects/ball-launcher');
  assert.deepEqual([v.workspace.notes[0].status, v.workspace.notes[0].reply], ['done', 'Turned']);
});

test('a part moved again while the agent works waits for the next Send', () => {
  store.move('camera-rover', 'pi', [10, 0, 0]); store.send('camera-rover'); store.claim('camera-rover');
  store.move('camera-rover', 'pi', [15, 0, 0]); // still measured from the old position
  const at = store.model('camera-rover').model.parts.find((p) => p.id === 'pi').at[0];
  // the newer move is a draft, so nothing is written yet and nothing is lost
  assert.deepEqual(store.applyMoves('camera-rover'), []);
  assert.equal(store.model('camera-rover').model.parts.find((p) => p.id === 'pi').at[0], at);
  assert.deepEqual(store.workspace('camera-rover').moves.pi, { by: [15, 0, 0], status: 'draft' });
});

test('requests from other sites and hosts are refused', async () => {
  const host = base.slice(7);
  assert.equal(await raw({ host }), 200);
  assert.equal(await raw({ host: 'evil.example' }), 403);
  assert.equal(await raw({ host, origin: 'https://evil.example', 'content-type': 'application/json' }, 'POST', '/api/projects/ball-launcher/send'), 403);
  assert.equal(await raw({ host, 'content-type': 'text/plain' }, 'POST', '/api/projects/ball-launcher/send'), 415);
  assert.equal(await raw({ host }, 'GET', '/..%2fpackage.json'), 404);
  assert.equal(await raw({ host }, 'GET', '/api/projects/..%2f..'), 404);
});

test('bad input is rejected', async () => {
  const p = '/api/projects/ball-launcher/';
  for (const [m, u, b] of [['POST', 'notes', { text: ' ' }], ['POST', 'notes', { text: 'x', part: 'nope' }], ['PUT', 'moves', { part: 'esp32', by: [1, 'a', 2] }], ['PUT', 'cart', { key: '__proto__', qty: 1 }], ['PUT', 'cart', { key: 'esp32', qty: -1 }]]) assert.equal((await call(m, p + u, b))[0], 400, JSON.stringify(b));
});

test('the check finds broken models and wrong voltages', () => {
  const m = { version: 1, title: 'T', parts: [{ id: 'a', name: 'A', source: 'bought', catalog: 'battery' }, { id: 'b', name: 'B', source: 'bought', catalog: 'esp32' }, { id: 'u', name: 'U', source: 'bought', catalog: 'uno' }], wiring: [{ from: 'a.+', to: 'b.5V', kind: 'power', volts: 11.1 }, { from: 'u.D2', to: 'b.GPIO4', kind: 'signal' }] };
  const r = checkModel(m, catalog); assert.deepEqual(r.errors, []); assert.equal(r.warnings.length, 2);
  assert.match(checkModel({ ...m, wiring: [{ from: 'zz.1', to: 'b.5V', kind: 'signal' }] }, catalog).errors[0], /does not name a part/);
  assert.ok(checkModel({ version: 1, title: 'T', parts: [{ id: 'a', name: 'A', source: 'printed', shapes: [{ shape: 'box', size: [1, 0, 1] }] }] }, catalog).errors.length);
  for (const bad of [null, [], {}, { version: 1, title: 'x', parts: [null], supplies: [null], wiring: [null] }]) assert.ok(checkModel(bad, catalog).errors.length);
});

test('the cart merges equal parts and honours changed amounts', () => {
  const { model } = store.model('camera-rover'), c = cartOf(model, catalog, { pi: 0 });
  assert.equal(c.rows.find((r) => r.key === 'driver').qty, 2);
  assert.equal(c.total, cartOf(model, catalog).total - 65);
});

test('catalog shapes match the size they state and stand on the ground', () => {
  for (const p of catalog.values()) {
    const b = Bench.measure(p.shapes);
    b.size.forEach((v, i) => assert.ok(Math.abs(v - p.size[i]) < .1, `${p.id} size ${b.size}`));
    assert.ok(Math.abs(b.lo[1]) < .05, `${p.id} floor ${b.lo[1]}`);
    assert.ok(p.sizeNote && p.electric, p.id);
  }
});

test('repeat, wall and round build the right geometry', () => {
  const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < .01, `${got} is not ${want}`));
  near(Bench.measure([{ shape: 'box', size: [2, 2, 2], repeat: [{ count: 3, step: [10, 0, 0] }, { count: 2, step: [0, 0, 5] }] }]).size, [22, 2, 7]);
  near(Bench.measure([{ shape: 'box', size: [10, 2, 2], at: [15, 0, 0], repeat: { count: 4, turn: [0, 90, 0] } }]).size, [40, 2, 40]);
  near(Bench.measure([{ shape: 'cylinder', radius: 10, height: 30, wall: 2, axis: 'x' }, { shape: 'box', size: [30, 4, 20], round: 3 }]).size, [30, 20, 20]);
  const bad = (s) => checkModel({ version: 1, title: 'T', parts: [{ id: 'a', name: 'A', source: 'printed', shapes: [{ shape: 'box', size: [1, 1, 1], ...s }] }] }, catalog).errors.length;
  assert.equal(bad({ repeat: { count: 2, step: [1, 0, 0] }, finish: 'metal' }), 0);
  for (const s of [{ repeat: { count: 0, step: [1, 0, 0] } }, { repeat: { count: 2 } }, { repeat: { count: 1e6, step: [1, 0, 0] } }, { finish: 'shiny' }]) assert.equal(bad(s), 1, JSON.stringify(s));
});

test('a throw without drag matches the textbook, and drag shortens it', () => {
  const o = { from: [0, 1000, 0], direction: [1, 1, 0], speed: 10, mass: 58, radius: 33 }, h = 1 - .033, vy = 10 * Math.SQRT1_2, t = (vy + Math.sqrt(vy * vy + 2 * 9.81 * h)) / 9.81;
  const free = flight({ ...o, drag: 0 }), real = flight({ ...o, drag: .55 });
  assert.ok(Math.abs(free.range - vy * t) < .01, `${free.range} against ${vy * t}`); assert.ok(Math.abs(free.seconds - t) < .002);
  assert.ok(real.range < free.range && real.range > free.range * .7);
});

test('the simulated ball leaves the wheels where the throw starts, and the wheels pull it forward', () => {
  const { model } = store.model('ball-launcher'), s = model.simulate, r = results(s), ball = model.parts.find((p) => p.id === 'ball');
  const at = (t) => pose(s, model, catalog, r, t).ball.slide.map((v, i) => v + ball.at[i]), go = launchAt(s);
  assert.deepEqual(at(0), ball.at); at(go).forEach((v, i) => assert.ok(Math.abs(v - s.throw.from[i]) < .5)); assert.ok(at(go + .1)[0] > at(go)[0]);
  // the side of each wheel that touches the ball must move the way the ball flies
  for (const m of s.motion.filter((x) => /^wheel/.test(x.part))) {
    const w = model.parts.find((p) => p.id === m.part), [x, y, z] = Bench.rotate([0, m.ratio, 0], w.rotate), [a, b, c] = s.throw.from.map((v, i) => v - w.at[i]), v = [y * c - z * b, z * a - x * c, x * b - y * a];
    assert.ok(v.reduce((t, n, i) => t + n * s.throw.direction[i], 0) > 0, m.part);
  }
});

test('the power budget follows the wires through converters and drivers', () => {
  const part = (id, electric) => ({ id, name: id, source: 'owned', shapes: [{ shape: 'sphere', radius: 1 }], electric });
  const m = { version: 1, title: 'T', parts: [part('bat', { source: true, maxmA: 1000, mAh: 1000 }), part('conv', { converter: .5, maxmA: 500 }), part('drv', { mA: 10 }), part('mot', { mA: 300, stallmA: 5000 }), part('cpu', { mA: 100, peakmA: 600 })],
    wiring: [['bat.+', 'conv.IN', 10], ['bat.+', 'drv.B', 10], ['conv.OUT', 'drv.VCC', 5], ['conv.OUT', 'cpu.5V', 5], ['drv.M', 'mot.+', 10]].map(([from, to, volts]) => ({ from, to, volts, kind: 'power' })) };
  const p = powerBudget(m, catalog);
  assert.deepEqual([p.converters[0].usual, p.converters[0].peak], [110, 610]);
  assert.deepEqual([p.sources[0].usual, p.sources[0].peak], [410, 910]); // 300 + 110 mA × 5 V / 10 V / 0.5
  assert.equal(p.problems.length, 1); assert.match(checkModel(m, catalog).warnings[0], /conv can give 0.5 A/);
});

test('wires go around parts, reach their pins and add up to a shopping list', () => {
  const box = (id, at, size, pins) => ({ id, name: id, source: 'printed', at, shapes: [{ shape: 'box', size }], pins });
  const ends = [box('a', [-100, 5, 0], [10, 10, 10], { p: [5, 0, 0] }), box('b', [100, 5, 0], [10, 10, 10], { p: [-5, 0, 0] })], m = { version: 1, title: 'T', parts: ends, wiring: [{ from: 'a.p', to: 'b.p', kind: 'power', volts: 5, wire: '20 AWG red' }] };
  const [free] = routeWires(m, catalog); assert.ok(free.exact); assert.ok(free.length >= 190 && free.length < 215, `${free.length}`);
  assert.deepEqual([free.points[0], free.points.at(-1)], [[-95, 5, 0], [95, 5, 0]]);
  const [round] = routeWires({ ...m, parts: [...ends, box('wall', [0, 50, 0], [10, 100, 120])] }, catalog); assert.ok(round.length > 270, `goes around the wall: ${round.length}`);
  assert.ok(round.points.every((p) => Math.abs(p[0]) > 5 || Math.abs(p[2]) > 60 || p[1] > 100), 'never inside the wall');
  assert.ok(routeWires(m, catalog, { b: [100, 0, 0] })[0].length > free.length + 90, 'a moved part changes the length');
  assert.deepEqual(wireList([{ ...free, cut: 300 }, { ...free, cut: 300 }]).map((r) => [r.name, r.pieces, r.needed, r.buy]), [['20 AWG red', 2, 600, 1]]);
  for (const id of store.ids()) for (const r of routeWires(store.model(id).model, catalog)) { assert.ok(r.exact, `${id} wire ${r.i}`); assert.ok(r.length < 1000); }
});

// Every edge of a closed shell is used once in each direction, and the shell faces outwards.
function closed(shell, name) {
  const edges = new Map(), key = (p) => p.join(); let vol = 0;
  for (const t of shell) { const [a, b, c] = t; vol += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]); for (let k = 0; k < 3; k++) { const e = key(t[k]) + '|' + key(t[(k + 1) % 3]); edges.set(e, (edges.get(e) || 0) + 1); } }
  for (const [e, n] of edges) { const [a, b] = e.split('|'); if (n !== 1 || edges.get(`${b}|${a}`) !== 1) assert.fail(`${name} is not closed`); }
  assert.ok(vol > 0, `${name} is inside out`); return vol / 6;
}
test('print pieces are closed, stay on the bed and do not overlap', () => {
  for (const id of ['ball-launcher', 'camera-rover', 'plant-waterer']) for (const bed of [[256, 256, 256], [180, 180, 180]]) {
    const p = plan(store.model(id).model, { bed, flex: true, cut: true }); assert.ok(p.plates.length); assert.equal(p.tooBig.length, 0);
    for (const pl of p.plates) for (const [i, it] of pl.items.entries()) {
      it.shells.forEach((s) => closed(s, `${id} ${it.name}`));
      const all = it.shells.flat(2);
      for (let k = 0; k < 3; k++) { let lo = 1e9, hi = -1e9; for (const q of all) { lo = Math.min(lo, q[k]); hi = Math.max(hi, q[k]); } assert.ok(lo > -.01 && hi < bed[k] + .01, `${it.name} leaves the bed`); if (k === 2) assert.ok(Math.abs(lo) < .01); }
      for (const o of pl.items.slice(0, i)) assert.ok([0, 1].some((k) => it.at[k] + it.foot[k] <= o.at[k] || o.at[k] + o.foot[k] <= it.at[k]), `${it.name} overlaps ${o.name}`);
    }
  }
});
test('printing keeps true size, is not mirrored, splits loose shapes and cuts only when told to', () => {
  const setup = { bed: [200, 200, 200], flex: true, cut: true }, one = (shapes, s = setup) => plan({ parts: [{ id: 'a', name: 'A', source: 'printed', shapes }] }, s);
  const block = { shape: 'box', size: [30, 10, 20], at: [0, 5, 0] }, vol = (p) => p.plates.flatMap((x) => x.items).reduce((t, it) => t + it.shells.reduce((n, s) => n + closed(s, it.name), 0), 0);
  assert.deepEqual(one([block]).plates[0].items[0].size.map(Math.round).sort((a, b) => a - b), [10, 20, 30]); assert.ok(Math.abs(vol(one([block])) - 6000) < .1);
  // three arms along x, y and z must still form a right-handed corner
  const arm = (axis, h) => ({ shape: 'cylinder', radius: 2, height: h, axis, at: ['x', 'y', 'z'].map((k) => k === axis ? h / 2 : 0) });
  const middle = (s) => [0, 1, 2].map((k) => { const v = s.flat().map((n) => n[k]); return (Math.min(...v) + Math.max(...v)) / 2; });
  const [o, ...arms] = one([{ shape: 'sphere', radius: 3 }, arm('x', 20), arm('y', 40), arm('z', 60)]).plates[0].items[0].shells.map(middle), [x, y, z] = arms.map((p) => p.map((v, k) => v - o[k]));
  assert.ok(x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]) > 0, 'mirrored');
  assert.equal(one([block, { ...block, at: [80, 5, 0] }]).pieces, 2); assert.equal(one([block, { ...block, at: [30.1, 5, 0] }]).pieces, 1);
  const soft = [block, { ...block, at: [0, 15, 0], finish: 'rubber' }]; assert.equal(one(soft).plates.length, 2); assert.equal(one(soft, { ...setup, flex: false }).pieces, 1);
  const wide = { shape: 'box', size: [390, 6, 150], holes: [{ at: [0, 0], radius: 20 }] }, cut = one([wide]);
  assert.equal(cut.pieces, 3); assert.ok(Math.abs(vol(cut) - (390 * 6 * 150 - Math.PI * 400 * 6)) < 60, 'cutting loses material'); assert.equal(one([wide], { ...setup, cut: false }).tooBig.length, 1);
});
test('holes are real holes, and bad ones are refused', () => {
  const ring = [[0, 0], [10, 0], [10, 10], [0, 10]], hole = [[4, 4], [6, 4], [6, 6], [4, 6]]; assert.ok(Math.abs(triangulate(ring, [hole]).reduce((s, t) => s + area(t), 0) - 96) < 1e-9);
  const check = (s) => checkModel({ version: 1, title: 'T', parts: [{ id: 'a', name: 'A', source: 'printed', shapes: [s] }] }, catalog).errors;
  const box = { shape: 'box', size: [20, 4, 20] }, plate = { shape: 'plate', height: 3, outline: [[0, 0], [20, 0], [0, 20]] };
  assert.deepEqual(check({ ...box, holes: [{ at: [0, 0], radius: 2 }, { at: [6, 0], size: [3, 5] }] }), []); assert.deepEqual(check(plate), []);
  for (const bad of [{ ...box, holes: [{ at: [9, 0], radius: 2 }] }, { ...box, holes: [{ at: [0, 0], radius: 2 }, { at: [3, 0], radius: 2 }] }, { ...box, holes: [{ at: [0, 0] }] }, { ...plate, outline: [[0, 0], [10, 10], [10, 0], [0, 10]] }, { ...plate, outline: [[0, 0], [1, 1]] }]) assert.equal(check(bad).length, 1, JSON.stringify(bad));
});
test('the page can set a printer and download every file', async () => {
  const put = (b) => fetch(`${base}/api/printer`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await put({ printer: 'nope' })).status, 400); assert.equal((await put({ printer: 'custom', bed: [10, 10, 10] })).status, 400);
  assert.deepEqual(await (await put({ printer: 'custom', bed: [300, 300, 300], flex: false })).json(), { id: 'custom', name: 'My printer', bed: [300, 300, 300], chosen: true, flex: false, cut: true });
  for (const [f, start] of [['shopping-list.csv', '\ufeffItem'], ['wiring.csv', '\ufeffFrom'], ['plate-1.3mf', 'PK'], ['plate-1.stl', 'Vibe'], ['everything.zip', 'PK']]) {
    const r = await fetch(`${base}/api/projects/plant-waterer/export/${f}`), b = Buffer.from(await r.arrayBuffer()); assert.equal(r.status, 200); assert.match(r.headers.get('content-disposition'), /^attachment; filename="plant-waterer-/); assert.ok(b.toString('utf8', 0, 40).startsWith(start), f);
    if (f.endsWith('stl')) assert.equal(b.length, 84 + 50 * b.readUInt32LE(80));
  }
  for (const f of ['plate-99.stl', '..%2Fmodel.json']) assert.equal((await fetch(`${base}/api/projects/plant-waterer/export/${f}`)).status, 404);
  const v = store.view('plant-waterer'); v.cart.rows[0].name = '=1+1, "x"'; assert.ok(exportFile(v, store.printer(), 'shopping-list.csv').body.includes(`"'=1+1, ""x""",`));
  assert.deepEqual(filament({ supplies: [{ name: 'PETG filament' }] }, { rigid: 5, flexible: 3 }).map((x) => x.listed), [true, false]);
});

// ---- code
const compiler = ['clang++', 'g++'].find((c) => spawnSync(c, ['--version']).status === 0);
test('the example programs follow their safety rules and have no C++ mistakes', { skip: !compiler && 'no C++ compiler here' }, () => {
  const out = path.join(root, 'logic-test'); execFileSync(compiler, ['-std=c++17', '-Wall', '-Werror', path.join(PKG, 'test/logic.cpp'), '-o', out]); assert.equal(execFileSync(out).toString().trim(), 'ok'); fs.rmSync(out);
  for (const f of ['ball-launcher/code/launcher/launcher.ino', 'ball-launcher/code/parts_test/parts_test.ino', 'plant-waterer/code/waterer/waterer.ino']) execFileSync(compiler, ['-std=c++17', '-Wall', '-Werror', '-fsyntax-only', '-I' + path.join(PKG, 'test/arduino'), '-include', 'Arduino.h', '-x', 'c++', path.join(PKG, 'examples', f)]);
});
test('pin numbers in the example code match the wiring', () => {
  const want = { PIN_MOTOR_PWM: 'driver.RPWM', PIN_MOTOR_ENABLE: 'driver.R_EN + L_EN', PIN_SENSOR_SDA: 'tof.SDA', PIN_SENSOR_SCL: 'tof.SCL', PIN_SERVO: 'servo.Signal', PIN_THROW_BUTTON: 'button.1', PIN_AUTO_BUTTON: 'autoButton.1', PIN_BALL_SWITCH: 'ballSwitch.NO', PIN_SOIL: 'soil.AOUT', PIN_PUMP_PWM: 'driver.RPWM', PIN_PUMP_ENABLE: 'driver.R_EN + L_EN' };
  for (const id of ['ball-launcher', 'plant-waterer']) { const v = store.view(id); for (const p of v.code) {
    const pins = [...p.files.map((f) => f.text).join('\n').matchAll(/const int (PIN_\w+) = (\w+);/g)].filter((m) => m[1] !== 'PIN_LIGHT'); assert.ok(pins.length >= 3);
    for (const [, name, n] of pins) assert.ok(v.model.wiring.some((w) => { const e = [w.from, w.to]; return e.includes(want[name]) && e.some((x) => x.startsWith(p.board + '.') && x.replace(/^\w+\.(GPIO|D)?/, '') === n); }), `${p.id} ${name} = ${n}`);
  } }
});
test('missing code, wrong pins and bad settings are reported', () => {
  const dir = path.join(root, 'plant-waterer/code/waterer'), f = path.join(dir, 'waterer.ino'), keep = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, keep.replace('PIN_PUMP_ENABLE = 8', 'PIN_PUMP_ENABLE = 7')); assert.match(store.model('plant-waterer').warnings.join(), /nano\.D8 is wired/);
  fs.rmSync(f); const r = store.model('plant-waterer'); assert.ok(r.model); assert.match(r.warnings.join(), /waterer\.ino is missing/); assert.throws(() => store.job('plant-waterer', 'waterer'), /missing/); fs.writeFileSync(f, keep);
  fs.symlinkSync('/etc/hosts', path.join(dir, 'x.txt')); assert.deepEqual(store.view('plant-waterer').code[0].files.map((x) => x.name), ['logic.h', 'waterer.ino']); fs.rmSync(path.join(dir, 'x.txt'));
  const check = (c) => checkModel({ version: 1, title: 'T', parts: [{ id: 'b', name: 'B', source: 'bought', catalog: 'nano' }], code: [{ id: 'a', name: 'A', board: 'b', ...c }] }, catalog).errors.length;
  assert.equal(check({}), 0); for (const bad of [{ id: '../a' }, { board: 'x' }, { fqbn: '--x' }, { libraries: ['--git-url'] }, { before: 'no' }]) assert.equal(check(bad), 1, JSON.stringify(bad));
});
test('Upload on the page reaches the waiting agent once', async () => {
  const url = '/api/projects/ball-launcher/uploads'; assert.equal((await call('POST', url, { program: '../x' }))[0], 400);
  assert.equal((await call('POST', url, { program: 'launcher' }))[1].workspace.uploads.launcher.status, 'sent'); await call('POST', url, { program: 'launcher' });
  assert.deepEqual(store.claim('ball-launcher').uploads, [{ program: 'launcher', run: 'upload ball-launcher launcher' }]); assert.equal(store.claim('ball-launcher'), null);
  store.setUpload('ball-launcher', 'launcher', 'done', { where: '/dev/x', log: 'ok' }); assert.equal(store.workspace('ball-launcher').uploads.launcher.status, 'done');
  assert.deepEqual((await call('DELETE', url + '/launcher', {}))[1].workspace.uploads, {});
  assert.equal((await call('PUT', '/api/host', { host: '-oProxyCommand=x@y' }))[0], 400); assert.equal((await call('PUT', '/api/host', { host: 'pi@rover.local' }))[1].host, 'pi@rover.local'); assert.equal(store.printer().id, 'custom', 'other settings are kept');
  const r = await fetch(base + '/api/projects/ball-launcher/export/code.zip'), b = Buffer.from(await r.arrayBuffer()); assert.ok(b.includes('code/launcher/logic.h')); assert.equal((await call('GET', '/api/projects/camera-rover/export/code.zip'))[0], 404);
});
test('upload compiles first, uses one known port and installs only when told to', async () => {
  const job = store.job('ball-launcher', 'launcher'), one = { arduino: true, ssh: true, ports: ['/dev/cu.usb1'] };
  const go = async (o, installed, fail) => { const ran = []; const exec = async (c, a) => { ran.push([c, ...a].join(' ')); const list = a[1] === 'list'; return { code: a[0] === fail ? 1 : 0, out: list ? JSON.stringify(installed ? { platforms: [{ id: 'esp32:esp32' }], installed_libraries: [{ library: { name: 'VL53L1X' } }] } : {}) : '', err: a[0] === fail ? 'Wrong boot mode detected' : '' }; }; let e = null; try { await upload(o.job || job, { exec, tools: one, ...o }); } catch (x) { e = x.message; } return [e, ran]; };
  let [e, ran] = await go({}, true); assert.equal(e, null); assert.deepEqual(ran.slice(2).map((s) => s.split(' ').slice(0, 4).join(' ')), ['arduino-cli compile --fqbn esp32:esp32:esp32', 'arduino-cli upload --port /dev/cu.usb1']);
  [e, ran] = await go({}, false); assert.match(e, /2\.2 GB.*VL53L1X.*--setup/); assert.equal(ran.length, 2); [e, ran] = await go({ setup: true }, false); assert.equal(e, null); assert.ok(ran.some((s) => s.includes('core install esp32:esp32')) && ran.some((s) => s.endsWith('lib install VL53L1X@1.3.1')));
  for (const [o, re] of [[{ tools: { ...one, ports: [] } }, /No board found/], [{ tools: { ...one, ports: ['a', 'b'] } }, /More than one/], [{ port: '/dev/other' }, /No board on/], [{ tools: { ...one, arduino: false } }, /not installed/]]) { [e, ran] = await go(o, true); assert.match(e, re); assert.ok(!ran.some((s) => / (compile|upload) /.test(s))); }
  [e, ran] = await go({}, true, 'compile'); assert.match(e, /Compiling failed/); assert.ok(!ran.some((s) => s.includes(' upload ')), 'never uploads after a failed build'); [e] = await go({}, true, 'upload'); assert.match(e, /BOOT button/);
  [e, ran] = await go({ build: true, tools: { ...one, ports: [] } }, true); assert.equal(e, null); assert.ok(!ran.some((s) => s.includes(' upload ')));
  const pi = { project: 'rover', program: { id: 'drive' }, board: { upload: 'ssh' }, dir: job.dir, host: 'pi@rover.local' }; [e, ran] = await go({ job: pi }, true); assert.equal(e, null); assert.deepEqual(ran.map((s) => s.split(' ')[0]), ['ssh', 'scp', 'ssh']); assert.ok(ran.every((s) => s.includes('BatchMode=yes'))); [e] = await go({ job: { ...pi, host: '' } }, true); assert.match(e, /address/);
});

test('a project file opens as a new project and never overwrites one', async () => {
  const { pack } = await import('../web/saved.js');
  store.addNote('ball-launcher', { text: 'Make it blue', part: 'esp32' }); store.move('ball-launcher', 'esp32', [5, 0, 0]); store.setQty('ball-launcher', 'supply-0', 3); store.send('ball-launcher');
  const from = store.view('ball-launcher'), file = JSON.parse(JSON.stringify(pack(from)));
  assert.ok(!JSON.stringify(file).includes(root), 'no folder paths of this computer');
  const [status, { id }] = await call('POST', '/api/projects', { project: file }); assert.equal(status, 201); assert.notEqual(id, 'ball-launcher');
  const to = store.view(id);
  assert.deepEqual([to.errors, to.model.parts, to.model.title], [[], from.model.parts, from.model.title + ' 2']);
  assert.deepEqual(to.code.map((c) => c.files), from.code.map((c) => c.files));
  assert.ok(to.code.length && to.code[0].files.length); assert.equal(to.workspace.cart['supply-0'], 3); assert.deepEqual(to.workspace.moves.esp32, { by: [5, 0, 0], status: 'draft' });
  assert.ok(to.workspace.notes.some((n) => n.text === 'Make it blue' && n.status === 'draft')); assert.equal(store.claim(id), null, 'an opened file sends nothing to the agent');
  assert.deepEqual(store.view('ball-launcher').model, from.model);
  const [, made] = await call('POST', '/api/projects', { title: 'מנורה' }); assert.equal(store.view(made.id).model.title, 'מנורה');
  assert.equal((await call('POST', '/api/projects', { title: ' ' }))[0], 400);
});

test('a bad project file writes nothing', async () => {
  const { pack } = await import('../web/saved.js'), good = JSON.parse(JSON.stringify(pack(store.view('ball-launcher')))), before = fs.readdirSync(root).sort(), prog = good.code[0].id;
  const bad = [{}, { ...good, format: 'x' }, { ...good, model: { version: 1, title: 'x', parts: [{}] } }, { ...good, code: [{ id: '../../x', files: [] }] }, { ...good, code: [null] },
    ...['../../evil.ino', '/tmp/evil.ino', 'a/../../evil.ino', '.hidden.ino', 'run.exe', 'a\\..\\b.ino', 'a/b/c/d/e.ino'].map((name) => ({ ...good, code: [{ id: prog, files: [{ name, text: '' }] }] }))];
  for (const project of bad) assert.equal((await call('POST', '/api/projects', { project }))[0], 400, JSON.stringify(project.code || project).slice(0, 80));
  assert.deepEqual(fs.readdirSync(root).sort(), before);
});
