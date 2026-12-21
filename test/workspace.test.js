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
