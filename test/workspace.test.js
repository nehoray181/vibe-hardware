import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { Store, PKG, catalog } from '../src/store.js';
import { checkModel, cartOf } from '../src/model.js';
import { createServer } from '../src/server.js';
import { Bench } from '../web/bench3d.js';
import { routeWires, wireList } from '../web/wires.js';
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
  for (const m of s.motion.filter((x) => /^wheel/.test(x.part))) { const z = model.parts.find((p) => p.id === m.part).at[2]; assert.ok(m.ratio * -z > 0, m.part); }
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
