import { Bench } from '/bench3d.js';
import { results, pose, launchAt, duration, flightPoint, powerBudget } from '/sim.js';
import { routeWires, wireList } from '/wires.js';
import { screwScene, screwList, screwText } from '/screws.js';
import { explodeLayout } from '/explode.js';
import { plan, filament } from '/print.js';
import { guidePage, leaveGuide } from '/guide.js';
import { menuBar } from '/menu.js';
import { saves, save, forget, pack } from '/saved.js';

// ---- small helpers. Text always goes in as text, never as markup.
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
const $ = (id) => document.getElementById(id);
const view = $('view');
const money = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
const ZERO = [0, 0, 0];
const WIRE = (w) => w.kind === 'ground' ? '#1c1f24' : w.kind === 'signal' ? '#1f5fe0' : (w.volts || 0) > 6 ? '#c9331a' : '#b86400';

const S = { projects: [], catalog: [], cat: new Map(), agent: { listening: false }, printers: [], printer: null, shop: { country: '', currency: '' }, countries: [], computer: { ports: null, arduino: false, ssh: false, host: '' }, data: null, page: '', id: null, offline: false };
const ui = { tool: 'turn', sel: null, point: null, exploded: false, spread: 60, cut: { on: false, way: 'My view', other: false, held: null, deep: 50, printed: false }, cables: true, screws: true, undo: [], redo: [], live: null, cost: { lo: 0, hi: 100 }, type: 'All', q: '', buyer: 'Duet', copied: false, error: '', sim: null, hidden: new Set(), open: new Set(), full: false, prog: null, file: null, host: null, big: false };

async function api(method, path, body) {
  const r = await fetch('/api/' + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
}
// Change something in the open project, then show the answer.
async function change(method, what, body = {}) {
  const id = S.id;
  try { const d = await api(method, `projects/${id}/${what}`, body); ui.error = ''; if (S.id === id) setData(d); return true; }
  catch (e) { ui.error = e.message; alertBar(); return false; }
}

// Every wire's path and length, worked out again only when a part or wire changed.
let wired = { key: '', list: [] };
function routes() {
  const m = S.data.model, by = Object.fromEntries(Object.entries(S.data.workspace.moves).map(([k, v]) => [k, v.by])), key = JSON.stringify([m.parts, m.wiring, by]);
  if (key !== wired.key) wired = { key, list: routeWires(m, S.cat, by).map((r) => ({ ...r, wireColor: r.color, color: WIRE(m.wiring[r.i]) })) };
  return wired.list;
}
const cm = (mm) => `${Math.round(mm / 10)} cm`;
const wireRows = () => wireList(routes().map((r) => ({ ...r, color: r.wireColor })));
const buyText = (r) => r.buy ? `${r.buy} m` : `${r.pieces} × ${cm(r.longest)}`;

const shapesOf = (p) => p.shapes || S.cat.get(p.catalog).shapes;
const loaded = new Map();
function loadScene(id, model) {
  const key = JSON.stringify([model.parts, model.screws]);
  if (!model.parts.length || loaded.get(id) === key) return;
  Bench.load('project:' + id, model.parts.map((p) => ({ id: p.id, at: p.at, rotate: p.rotate, shapes: shapesOf(p) })).concat(screwScene(model)));
  loaded.set(id, key);
}
let thumbs = [];
function thumb(scene, label, opts = {}) {
  const c = h('canvas', { role: 'img', 'aria-label': label });
  requestAnimationFrame(() => { if (c.isConnected && Bench.has(scene)) thumbs.push(Bench.view(c, { model: scene, yaw: 38, pitch: opts.pitch ?? 28 })); });
  return c;
}

// ---- frame
function top() {
  const id = S.id || (S.projects[0] || {}).id;
  $('nav').replaceChildren(...[['projects', 'Projects'], ['build', 'Build', 1], ['parts', 'Parts', 1], ['wiring', 'Wiring', 1], ['cart', 'Cart', 1], ['code', 'Code', 1], ['guide', 'Guide', 1], ['export', 'Export', 1]].filter((t) => !t[2] || id)
    .map(([p, name, own]) => h('a', { href: own ? `#/${p}/${id}` : `#/${p}`, 'aria-current': S.page === p ? 'page' : null }, name)));
  agentBar();
}
function agentBar() {
  const notes = S.data ? S.data.workspace.notes : [], busy = notes.filter((n) => n.status === 'working').length, on = S.agent.listening;
  $('agent').className = 'agent' + ((on || busy) && !S.offline ? ' on' : '');
  $('agent').textContent = S.offline ? 'Server stopped' : busy ? `Agent has ${busy} ${busy === 1 ? 'note' : 'notes'}` : on ? 'Agent is waiting for notes' : 'No agent listening';
}
function alertBar() {
  const e = S.data ? S.data.errors : [];
  const text = ui.error || (e.length && S.page !== 'projects' ? `model.json has ${e.length === 1 ? 'a problem' : e.length + ' problems'}, so ${S.data.model ? 'the last good version is shown' : 'it cannot be shown'}.\n${e.slice(0, 6).join('\n')}` : '');
  $('alert').textContent = text; $('alert').hidden = !text;
}

// ---- Build
let bench = null;
const moves = () => S.data.workspace.moves;
const moveOf = (id) => (moves()[id] || {}).by || ZERO;
const partOf = (id) => S.data.model.parts.find((p) => p.id === id);
const screwOf = (id) => id && id.startsWith('screw ') ? screwList(S.data.model).find((r) => r.id === id) : null;
const hiddenNow = () => ui.screws ? ui.hidden : new Set([...ui.hidden, ...screwList(S.data.model).map((r) => r.id)]);
const offsets = () => { const o = {}; for (const [k, m] of Object.entries(moves())) o[k] = m.by.map((v) => v / 10); return ui.live ? { ...o, ...ui.live } : o; };
const hide = (id) => { if (!ui.hidden.delete(id)) { ui.hidden.add(id); if (ui.sel === id) ui.sel = null; } buildParts(); };
const select = (id, point = null) => { ui.sel = id; ui.point = point; ui.spot = null; buildParts(); };

function buildPage() {
  const m = S.data.model;
  const canvas = h('canvas', { id: 'stage', role: 'img', 'aria-label': `3D model of ${m.title}. Drag to orbit, scroll to zoom, click a part to select it.` });
  view.replaceChildren(h('div', { class: 'build' + (ui.full ? ' full' : ''), id: 'build' },
    h('aside', { class: 'tree', 'aria-label': 'Parts' }, h('label', { for: 'project' }, 'Project'), h('select', { id: 'project', onchange: (e) => { location.hash = '#/build/' + e.target.value; } }), h('div', { id: 'tree' })),
    h('section', { class: 'stage', id: 'stagebox', 'aria-label': '3D model' }, canvas, h('div', { id: 'pins' }), h('div', { class: 'bars', id: 'bars' }), h('div', { class: 'dock', id: 'dock', hidden: true }), h('div', { class: 'status' }, h('span', { id: 'hint' }), h('span', { id: 'facts' }))),
    h('aside', { class: 'side', 'aria-label': 'Properties and notes' }, h('section', { class: 'sim', id: 'simbox', 'aria-label': 'Simulation', hidden: true }), h('section', { class: 'props', id: 'props' }),
      h('section', { class: 'notes' }, h('h2', {}, 'Notes for the agent'), h('div', { id: 'notes' }),
        h('form', { class: 'new', onsubmit: addNote }, h('label', { for: 'text', id: 'notelabel' }), h('textarea', { id: 'text', rows: 3, maxlength: 4000, placeholder: 'Describe the change', onkeydown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) addNote(e); } }),
          h('div', { class: 'pair' }, h('button', { class: 'btn', type: 'submit' }, 'Add note'), h('button', { class: 'btn main', type: 'button', id: 'send', onclick: () => change('POST', 'send') })))))));
  if (!Bench.has('project:' + S.id)) { buildParts(); return; }
  bench = Bench.view(canvas, {
    model: 'project:' + S.id, grid: '#dcdfe5', yaw: 34, pitch: 22, fit: 1,
    tool: () => ui.tool, selected: () => ui.sel, hidden: hiddenNow, offsets,
    cables: () => ui.cables ? (ui.live && wired.key ? wired.list : routes()) : null, // while a part is dragged the old paths stay
    onPick: (hit) => {
      if (!hit) return select(null);
      const id = hit.on || hit.id, at = partOf(id).at || ZERO, spot = hit.p.map((v, i) => Math.round((v * 10 - at[i]) * 10) / 10); // kept relative to the part
      select(ui.tool === 'note' ? id : hit.id, ui.tool === 'note' ? spot : null);
      if (hit.on) ui.spot = { part: id, point: spot }; // a note on a screw goes to the part it sits on, at that spot
      if (ui.tool === 'note') $('text').focus({ preventScroll: true });
    },
    onMove: (id, v, done) => {
      ui.live = { [id]: v };
      if (!done) { const p = $('props'); p.querySelectorAll('input').forEach((x, i) => { x.value = Math.round(v[i] * 10); }); return; }
      setMove(id, v.map((n) => Math.round(n * 10))).then(() => { ui.live = null; buildParts(); });
    },
    apart: () => layout(S.id, S.data.model), onDrawn: (b) => { placePins(b); if ($('deepout')) $('deepout').textContent = Math.round(b.depth) + ' mm'; },
  });
  bench.explode = opening(); setCut();
  const id = S.id, m0 = S.data.model; (window.requestIdleCallback || setTimeout)(() => { if (S.id === id && S.data && S.data.model === m0 && m0.parts.length) layout(id, m0); }); // so the first opening does not stutter
  buildParts(); if (ui.sim) openSim();
}
async function setMove(part, by, undoing) {
  const from = moveOf(part).slice(); if (from.every((v, i) => v === by[i])) return;
  if (await change('PUT', 'moves', { part, by }) && !undoing) { ui.undo.push({ part, by: from }); ui.redo = []; buildParts(); }
}
function stepBack(from, to) { const u = from.pop(); if (u && partOf(u.part)) { to.push({ part: u.part, by: moveOf(u.part).slice() }); setMove(u.part, u.by, true); } buildParts(); }
const undo = () => stepBack(ui.undo, ui.redo), redo = () => stepBack(ui.redo, ui.undo);
const CAMS = [['Iso', 34, 22], ['Front', 90, 0], ['Side', 0, 0], ['Top', 0, 85]], look = ([, y, p]) => { bench.yaw = y; bench.pitch = p; bench.zoom = 1; bench.draw(); };
const flip = (k) => { ui[k] = !ui[k]; buildParts(); }, useTool = (k) => { ui.tool = k; buildParts(); };
async function addNote(e) {
  e.preventDefault(); const t = $('text'), text = t.value.trim(); if (!text) { t.focus(); return; }
  const s = screwOf(ui.sel), first = s && screwScene(S.data.model).findIndex((x) => x.kind === s.id), on = s && (ui.spot || { part: S.data.model.screws[first].holds[0], point: S.data.model.screws[first].at[0].map((v, i) => v - (partOf(S.data.model.screws[first].holds[0]).at || ZERO)[i]) });
  if (await change('POST', 'notes', on ? { text: `${s.name}: ${text}`, ...on } : { text, part: ui.sel, point: ui.point })) { t.value = ''; ui.point = null; }
}
const STATUS = { draft: 'Not sent', sent: 'Waiting for agent', working: 'Agent is on it', answered: 'Answered', done: 'Done' };
const noteName = (n) => !n.part ? 'Whole project' : (partOf(n.part) || { name: 'Removed part' }).name;

function buildParts() {
  if (S.page !== 'build' || !$('tree') || !S.data.model) return;
  const m = S.data.model, w = S.data.workspace; if (ui.sel && !partOf(ui.sel) && !screwOf(ui.sel)) ui.sel = null;
  const focus = document.activeElement && document.activeElement.id, sel = ui.sel && partOf(ui.sel), notes = w.notes, screws = screwList(m), screw = screwOf(ui.sel);
  $('project').replaceChildren(...S.projects.map((p) => h('option', { value: p.id }, p.title))); $('project').value = S.id;
  const open = new Set(notes.filter((n) => n.status !== 'done').map((n) => n.part));
  $('tree').replaceChildren(...[['printed', 'Printed parts'], ['bought', 'Bought parts'], ['supply', 'Supplies'], ['owned', 'Already yours']].map(([k, name]) => [name, m.parts.filter((p) => p.source === k)]).filter((g) => g[1].length)
    .map(([name, list]) => h('section', {}, h('h2', {}, name), list.map((p) => h('div', { class: 'line' + (ui.hidden.has(p.id) ? ' off' : '') }, h('button', { class: 'row', id: 'p-' + p.id, 'aria-pressed': String(p.id === ui.sel), onclick: () => select(p.id) }, h('span', {}, p.name), h('em', {}, open.has(p.id) ? 'Note' : w.moves[p.id] ? 'Moved' : '')),
      h('button', { class: 'link', id: 'h-' + p.id, 'aria-label': `${ui.hidden.has(p.id) ? 'Show' : 'Hide'} ${p.name}`, onclick: () => hide(p.id) }, ui.hidden.has(p.id) ? 'Show' : 'Hide'))))),
    ...(screws.length ? [h('section', {}, h('h2', {}, 'Screws and nuts'), screws.map((r) => r.id.startsWith('nut') ? h('div', { class: 'line' }, h('span', { class: 'row' }, h('span', {}, r.name), h('em', { class: 'n' }, r.count + ' ×'))) : h('div', { class: 'line' + (hiddenNow().has(r.id) ? ' off' : '') }, h('button', { class: 'row', id: 'p-' + r.id, 'aria-pressed': String(r.id === ui.sel), onclick: () => { ui.screws = true; ui.hidden.delete(r.id); select(r.id); } }, h('span', {}, r.name), h('em', { class: 'n' }, r.count + ' ×')))))] : []),
    ...(ui.hidden.size ? [h('button', { class: 'btn wide', id: 'showall', onclick: () => { ui.hidden.clear(); buildParts(); } }, `Show ${ui.hidden.size} hidden`)] : []));

  const btn = (id, name, on, fn, off) => h('button', { id, 'aria-pressed': on === null ? null : String(on), disabled: off, onclick: fn }, name);
  $('bars').replaceChildren(
    h('div', { class: 'bar', role: 'group', 'aria-label': 'Tool' }, [['turn', 'Orbit'], ['move', 'Move'], ['note', 'Note']].map(([k, n]) => btn('tool-' + k, n, ui.tool === k, () => useTool(k)))),
    h('div', { class: 'bar', role: 'group', 'aria-label': 'Actions' }, btn('explode', 'Exploded view', ui.exploded, () => flip('exploded'), !bench), btn('cut', 'Cut view', ui.cut.on, flipCut, !bench), (m.wiring || []).length ? btn('cables', 'Cables', ui.cables, () => flip('cables')) : null, screws.length ? btn('screws', 'Screws', ui.screws, () => flip('screws')) : null,
      btn('undo', 'Undo move', null, undo, !ui.undo.length), m.simulate && bench ? btn('sim', m.simulate.label || 'Simulate', !!ui.sim, () => { if (ui.sim) closeSim(); else openSim(); }) : null),
    h('div', { class: 'bar', role: 'group', 'aria-label': 'Camera' }, CAMS.map((c) => btn('cam-' + c[0], c[0], null, () => look(c), !bench)), bench ? btn('full', ui.full ? 'Close full view' : 'Full view', ui.full, () => full(!ui.full)) : null, ui.full && bench ? btn('photo', 'Save picture', null, photo) : null));
  $('stagebox').className = 'stage ' + ui.tool;
  $('hint').textContent = { turn: 'Drag to orbit. Scroll to zoom. Click a part to select it.', move: sel ? `Drag an axis handle to move the ${sel.name}, or type a value.` : 'Click a part, then drag its handles.', note: ui.point ? 'Spot marked. Write your note on the right.' : 'Click the exact spot you want to talk about.' }[ui.tool];
  $('facts').textContent = bench ? Bench.size('project:' + S.id).join(' × ') + ' mm, grid 50 mm' : '';

  const by = sel ? moveOf(sel.id) : ZERO, c = sel && S.cat.get(sel.catalog);
  if (screw) $('props').replaceChildren(h('h2', {}, screw.name), h('p', { class: 'small soft' }, `${screw.count} in this project.${screw.included ? ` Comes with ${screw.included}.` : ''}${screw.key ? ` Hex key ${screw.key} mm.` : ''}`),
    h('ul', { class: 'places' }, screw.places.map((p) => h('li', {}, h('b', {}, `${p.count} ×`), h('span', {}, p.parts.join(' to '), p.note ? h('span', { class: 'soft' }, '. ' + p.note + '.') : null)))));
  else $('props').replaceChildren(h('h2', {}, sel ? sel.name : m.title), h('p', { class: 'small soft' }, sel ? ({ printed: '3D printed', bought: c ? `${c.name}. ${c.spec}` : 'Bought part', owned: 'Already yours', supply: 'Supply' }[sel.source]) : m.summary || 'Select a part to see its size and position.'),
    ...(sel && bench ? [h('div', { class: 'grid' }, h('span', { class: 'soft' }, 'Move, mm'), ['X', 'Y', 'Z'].map((n, i) => h('label', { class: 'axis' }, h('b', { class: n.toLowerCase() }, n), h('input', { id: 'move-' + n, type: 'number', step: 5, value: by[i], 'aria-label': `Move along ${n} in millimetres`, onchange: (e) => { const v = moveOf(sel.id).slice(); v[i] = Math.max(-99999, Math.min(99999, +e.target.value || 0)); setMove(sel.id, v); } }))),
      h('span', { class: 'soft' }, 'Size, mm'), bench.size(sel.id).map((v) => h('span', { class: 'val' }, v))), wiresOf(sel.id)].filter(Boolean) : []));

  $('notes').replaceChildren(...notes.map((n, i) => h('article', { class: 'note', id: 'note-' + n.id }, h('span', { class: 'pin' + (n.status === 'done' ? ' done' : '') }, i + 1), h('div', {}, h('header', {}, h('span', {}, noteName(n)), h('span', {}, STATUS[n.status])), h('p', {}, n.text), n.reply ? h('div', { class: 'reply' }, h('b', {}, 'Agent: '), n.reply) : null,
    ['draft', 'done'].includes(n.status) ? h('button', { class: 'link', onclick: () => change('DELETE', 'notes/' + n.id) }, n.status === 'draft' ? 'Delete' : 'Clear') : null))));
  if (!notes.length) $('notes').append(h('p', { class: 'small soft' }, 'Nothing yet. Pick the Note tool and click the model.'));
  $('pins').replaceChildren(...notes.map((n, i) => n.part && partOf(n.part) && bench ? h('button', { class: 'pin' + (n.status === 'done' ? ' done' : ''), 'data-i': i, 'aria-label': `Note ${i + 1} on ${noteName(n)}`, onclick: () => { select(n.part); $('note-' + n.id).scrollIntoView({ block: 'nearest' }); } }, i + 1) : null).filter(Boolean));
  $('notelabel').textContent = screw ? `New note on ${screw.name}` : sel ? `New note on ${sel.name}${ui.point ? ', at the marked spot' : ''}` : 'New note on the whole project';
  const nn = notes.filter((n) => n.status === 'draft').length, nm = Object.values(w.moves).filter((x) => x.status === 'draft').length, say = [nn && `${nn} ${nn === 1 ? 'note' : 'notes'}`, nm && `${nm} ${nm === 1 ? 'move' : 'moves'}`].filter(Boolean).join(', ');
  $('send').textContent = say ? 'Send ' + say : 'Nothing to send'; $('send').disabled = !say;
  if (focus && document.activeElement.id !== focus && $(focus)) $(focus).focus({ preventScroll: true });
  if (bench) { dock(); setCut(); openUp(); }
}
// Where the parts go in the exploded view. Worked out once per model, when it is first opened.
const layouts = new Map();
function layout(id, m) {
  const key = JSON.stringify([m.parts, m.screws, m.guide]), old = layouts.get(id); if (old && old.key === key) return old.to;
  const to = explodeLayout(m, shapesOf); layouts.set(id, { key, to }); return to;
}
const FULLY = 1.6, opening = () => ui.exploded ? ui.spread / 100 * FULLY : 0; // at 100% there is plenty of room between the parts
let glide = null;
function openUp(now) {
  const goal = opening(), b = bench; if (glide && glide.goal === goal && glide.b === b && !now) { b.draw(); return; }
  if (now || Math.abs(b.explode - goal) < .001 || matchMedia('(prefers-reduced-motion: reduce)').matches) { glide = null; b.explode = goal; b.draw(); return; }
  const t = glide = { goal, b }, from = b.explode, start = performance.now();
  const step = (at) => { if (glide !== t || bench !== b) return; const k = Math.min(1, Math.max(0, (at - start) / 500)), e = k * k * (3 - 2 * k); b.explode = from + (goal - from) * e; if (k === 1) glide = null; b.draw(); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step);
}
// The cut goes across one of the camera directions, or always straight through what you look at.
const CUTS = [['My view', null], ['Front', [1, 0, 0]], ['Side', [0, 0, 1]], ['Top', [0, 1, 0]]];
const cutWay = () => { const c = ui.cut, n = c.way === 'My view' ? c.held : CUTS.find((x) => x[0] === c.way)[1]; return n && c.other ? n.map((v) => -v) : n; };
function setCut() {
  const c = ui.cut; bench.cut = c.on ? { n: cutWay(), t: c.deep / 100, rim: !ui.full, whole: c.printed ? (id) => !id || partOf(id).source !== 'printed' : null } : null;
}
function flipCut() { ui.cut.on = !ui.cut.on; buildParts(); }
// Starts from the side that faces you, so the cut always opens towards you.
function cutAcross(way) { const c = ui.cut, n = CUTS.find((x) => x[0] === way)[1], to = bench.facing(); Object.assign(c, { way, held: null, other: !!n && n.reduce((s, v, i) => s + v * to[i], 0) < -.01 }); buildParts(); }
// The sliders under the model. They stay the same elements while they are dragged.
function dock() {
  const c = ui.cut, box = $('dock'), key = JSON.stringify([ui.exploded, c.on, c.way, !!c.held, c.other, c.printed]); if (box.dataset.key === key) return; box.dataset.key = key; box.hidden = !ui.exploded && !c.on;
  const focus = document.activeElement && document.activeElement.id, small = (id, name, on, fn) => h('button', { id, type: 'button', 'aria-pressed': on === null ? null : String(on), onclick: fn }, name);
  box.replaceChildren(...[
    c.on ? h('div', { class: 'bar slide', role: 'group', 'aria-label': 'Cut view' }, CUTS.map(([way]) => small('cut-' + way, way, c.way === way, () => cutAcross(way))),
      h('span', { class: 'dial' }, h('label', { for: 'deep' }, 'Depth'), h('input', { id: 'deep', type: 'range', min: 0, max: 100, step: .25, value: c.deep, oninput: (e) => { c.deep = +e.target.value; setCut(); bench.draw(); } }), h('output', { id: 'deepout', for: 'deep' })),
      c.way === 'My view' ? small('hold', 'Hold', !!c.held, () => { c.held = c.held ? null : bench.facing(); buildParts(); }) : small('other', 'Other side', c.other, () => { c.other = !c.other; c.deep = 100 - c.deep; buildParts(); }),
      small('printed', 'Printed parts only', c.printed, () => { c.printed = !c.printed; buildParts(); })) : null,
    ui.exploded ? h('div', { class: 'bar slide', role: 'group', 'aria-label': 'Exploded view' }, h('span', { class: 'dial' }, h('label', { for: 'spread' }, 'Spread'), h('input', { id: 'spread', type: 'range', min: 0, max: 100, step: .5, value: ui.spread, oninput: (e) => { ui.spread = +e.target.value; $('spreadout').textContent = Math.round(ui.spread) + '%'; openUp(true); } }), h('output', { id: 'spreadout', for: 'spread' }, Math.round(ui.spread) + '%'))) : null].filter(Boolean));
  if (focus && $(focus)) $(focus).focus({ preventScroll: true });
}
// Only the product, turning slowly until it is touched.
function full(on) {
  ui.full = on; ui.sel = null; $('build').classList.toggle('full', on); buildParts(); if (!on || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const b = bench; let go = true; $('stage').addEventListener('pointerdown', () => { go = false; }, { once: true });
  const turn = () => { if (!go || !ui.full || bench !== b || S.page !== 'build') return; b.yaw += .15; b.draw(); requestAnimationFrame(turn); }; requestAnimationFrame(turn);
}
function download(blob, name) { const url = URL.createObjectURL(blob); h('a', { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 5000); }
function photo() {
  if (bench.cut) bench.cut.rim = false; bench.draw(); const a = $('stage'), c = h('canvas'); c.width = a.width; c.height = a.height; const g = c.getContext('2d'); g.fillStyle = '#eceef1'; g.fillRect(0, 0, c.width, c.height); g.drawImage(a, 0, 0);
  setCut(); bench.draw(); c.toBlob((x) => download(x, S.id + '.png'));
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.full && S.page === 'build') full(false); });
function wiresOf(id) {
  const list = routes().filter((r) => r.from === id || r.to === id); if (!list.length) return null;
  const w = S.data.model.wiring, pin = (s) => s.slice(s.indexOf('.') + 1);
  return h('details', { class: 'cables', open: ui.showWires, ontoggle: (e) => { ui.showWires = e.target.open; } }, h('summary', {}, `${list.length} ${list.length === 1 ? 'cable' : 'cables'}`), h('ul', {}, list.map((r) => {
    const out = r.from === id, dot = h('span', { class: 'dot' }); dot.style.background = r.color;
    return h('li', {}, h('span', {}, dot, `${pin(out ? w[r.i].from : w[r.i].to)} to ${partOf(out ? r.to : r.from).name}`), h('span', {}, cm(r.cut)));
  })));
}
function placePins(b) {
  for (const el of $('pins') ? $('pins').children : []) {
    const n = S.data.workspace.notes[el.dataset.i], p = n && partOf(n.part); if (!p) continue;
    const at = p.at || ZERO, q = b.project(b.partPoint(n.part, n.point && n.point.map((v, i) => (v + at[i]) / 10)));
    el.style.transform = `translate(${q[0]}px, ${q[1]}px)`;
  }
}

// ---- Simulation. The numbers come from sim.js; this only draws them.
const SLOW = 4, SEEN = 50; // flight is played 4 times slower, wheels are drawn at 50 rpm at most
const one = (n) => n.toFixed(1);
function openSim() {
  const sim = S.data.model.simulate, box = $('simbox'); if (!sim || !bench || !box) return;
  ui.sim = { rpm: Math.min(ui.sim ? ui.sim.rpm : sim.rpm, sim.maxRpm || sim.rpm) || 0, since: null };
  const max = sim.maxRpm || sim.rpm, facts = h('dl', {}), arc = sim.throw ? h('canvas', { id: 'arc', role: 'img', 'aria-label': 'Side view of the flight' }) : null;
  box.replaceChildren(...[h('div', { class: 'between' }, h('h2', {}, sim.throw ? 'Throw' : sim.drive ? 'Drive' : 'Motion'), h('button', { class: 'link', type: 'button', onclick: closeSim }, 'Close')),
    max ? h('label', { for: 'rpm' }, 'Wheel speed', h('output', { id: 'rpmout' })) : null,
    max ? h('input', { id: 'rpm', type: 'range', min: Math.round(max / 20), max, step: Math.max(1, Math.round(max / 200)), value: ui.sim.rpm, oninput: (e) => { ui.sim.rpm = +e.target.value; ui.sim.since = null; bench.pose = null; numbers(); bench.draw(); $('play').textContent = 'Play'; } }) : null,
    facts, ...(arc ? [arc] : []), h('button', { class: 'btn main wide', id: 'play', type: 'button', onclick: () => ui.sim.since === null ? play() : stopSim() }, 'Play'),
    h('p', { class: 'small soft' }, [sim.throw && `Assumes the wheels pass on ${Math.round(sim.throw.grip * 100)}% of their speed, no wind and no spin. The flight plays ${SLOW} times slower.`, sim.drive && 'Speed without load. Carpet and weight make it slower.', max && 'Wheels are drawn slower than they turn.'].filter(Boolean).join(' '))].filter(Boolean));
  const numbers = () => {
    const r = ui.sim.res = results(sim, ui.sim.rpm); if ($('rpmout')) $('rpmout').textContent = `${ui.sim.rpm} rpm`;
    const rows = r.throw ? [['Ball speed', `${one(r.throw.speed)} m/s`], ['Lands after', `${one(r.throw.range)} m`], ['Highest point', `${one(r.throw.top)} m`], ['Flight time', `${one(r.throw.seconds)} s`]] : r.drive ? [['Top speed', `${one(r.drive.speed)} m/s, ${one(r.drive.speed * 3.6)} km/h`]] : [];
    facts.replaceChildren(...rows.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
    const n = r.throw ? Math.min(800, Math.round(r.throw.range * 60)) : 0;
    bench.trace(n ? Array.from({ length: n }, (_, i) => flightPoint(r.throw.path, i / n * r.throw.seconds).map((v) => v * 1000)) : null);
    drawArc(null);
  };
  box.hidden = false; numbers(); bench.pose = null; bench.draw(); buildParts();
}
function drawArc(t) {
  const c = $('arc'); if (!c) return;
  const w = c.clientWidth || 280, H = c.clientHeight || 110, k = Math.min(2, devicePixelRatio || 1), g = c.getContext('2d'), { path, range, top } = ui.sim.res.throw;
  c.width = w * k; c.height = H * k; g.scale(k, k);
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => range / s <= 6) || 200, scale = Math.min((w - 24) / Math.max(range, .5), (H - 30) / top), start = path[0];
  const xy = (p) => [10 + Math.hypot(p[0] - start[1], p[2] - start[3]) * scale, H - 20 - p[1] * scale];
  g.font = '11px "IBM Plex Sans", sans-serif'; g.fillStyle = '#555c68'; g.strokeStyle = '#c3c8d1'; g.textAlign = 'center';
  g.beginPath(); g.moveTo(0, H - 19.5); g.lineTo(w, H - 19.5); for (let m = 0; 10 + m * scale < w - 8; m += step) { const x = Math.round(10 + m * scale) + .5; g.moveTo(x, H - 19.5); g.lineTo(x, H - 15); g.fillText(m ? m + ' m' : '0', x, H - 4); } g.stroke();
  g.strokeStyle = '#1f5fe0'; g.lineWidth = 1.5; g.beginPath(); path.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...xy(p.slice(1)))); g.stroke();
  g.fillStyle = '#1c1f24'; g.beginPath(); g.arc(...xy(t === null ? path[0].slice(1) : flightPoint(path, t)), 4, 0, 7); g.fill();
}
function play() {
  const run = ui.sim, b = bench; run.since = performance.now(); $('play').textContent = 'Stop';
  const frame = (now) => {
    const m = S.data && S.data.model; if (ui.sim !== run || run.since === null || bench !== b || !m || !m.simulate || S.page !== 'build') return;
    const real = Math.max(0, now - run.since) / 1000, go = m.simulate.throw ? launchAt(m.simulate) : Infinity, t = real < go ? real : go + (real - go) / SLOW;
    if (t > duration(m.simulate, run.res)) { stopSim(); return; }
    b.pose = pose(m.simulate, m, S.cat, run.res, t, real * Math.min(1, SEEN / run.rpm)); b.draw(); if (m.simulate.throw) drawArc(Math.max(0, t - go));
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
function stopSim() { ui.sim.since = null; if (bench) { bench.pose = null; bench.draw(); } drawArc(null); if ($('play')) $('play').textContent = 'Play'; }
function closeSim() { ui.sim = null; if (bench) { bench.pose = null; bench.trace(null); } if ($('simbox')) { $('simbox').hidden = true; $('simbox').replaceChildren(); } buildParts(); }

// ---- Projects
async function projectsPage() {
  const grid = h('div', { class: 'cards' });
  view.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Projects'), h('p', {}, 'Describe a device to your agent. It models it, selects parts, plans the wiring and prepares the shopping list.')), h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: openFile }, 'Open project file'), h('button', { class: 'btn', onclick: newProject }, 'New project'))), grid,
    h('section', { class: 'saved', id: 'saved', hidden: true }),
    h('section', { class: 'setup' }, h('h2', {}, 'Work with your agent'), h('p', { class: 'soft' }, 'Run init once in your project folder. It adds a skill your agent can read. Then say what you want:'), h('code', {}, 'Build a ball launcher for my dog, under $220. Use Vibe Hardware.'), h('p', { class: 'soft' }, 'The agent waits for your notes in the background. Press Send in the Build tab and it gets them.'))));
  savedList();
  if (!S.projects.length) { grid.replaceWith(h('p', {}, 'No projects here yet. Ask your agent to start one.')); return; }
  await Promise.all(S.projects.map(async (p) => { try { const d = await api('GET', 'projects/' + p.id); if (d.model) loadScene(p.id, d.model); } catch { /* card still shows */ } }));
  if (S.page !== 'projects') return;
  grid.append(...S.projects.map((p) => h('a', { class: 'card big', href: '#/build/' + p.id }, thumb('project:' + p.id, '3D model of ' + p.title, { pitch: 20 }), h('div', {}, h('h2', {}, p.title), h('p', {}, p.broken ? 'model.json has a problem. Open it to see what.' : p.summary), h('span', { class: 'small soft' }, `${p.parts} ${p.parts === 1 ? 'part' : 'parts'}` + (p.open ? `, ${p.open} open ${p.open === 1 ? 'note' : 'notes'}` : ''))))));
}

// ---- Saved versions and project files. Opening one always makes a new project, so nothing is overwritten.
let saidFor;
function say(text) { $('said').textContent = text; $('said').hidden = false; clearTimeout(saidFor); saidFor = setTimeout(() => { $('said').hidden = true; }, 4000); }
const attempt = (work) => async (...a) => { try { ui.error = ''; await work(...a); alertBar(); } catch (e) { ui.error = e.message || 'This browser could not do that'; alertBar(); } };
const opened = () => S.page !== 'projects' && !!(S.data && S.data.model);
const saveHere = attempt(async () => { const d = S.data; say(await save(d.id, pack(d)) ? 'Saved in this browser. Find it on the Projects page.' : 'Nothing changed since the last save.'); });
const saveFile = (project, id) => download(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }), id + '.vibe.json');
const addProject = attempt(async (body) => { const { id } = await api('POST', 'projects', body); await state(); location.hash = '#/build/' + id; });
function openFile() {
  h('input', { type: 'file', accept: '.json,application/json', onchange: attempt(async (e) => {
    const f = e.target.files[0]; if (!f) return; let project; try { project = JSON.parse(await f.text()); } catch { throw new Error(`${f.name} is not a Vibe Hardware project file`); }
    await addProject({ project });
  }) }).click();
}
function newProject() {
  const name = h('input', { id: 'newname', maxlength: 80, required: true, placeholder: 'Desk lamp', autocomplete: 'off' });
  const box = h('dialog', { 'aria-labelledby': 'newtitle', onclose: () => box.remove() }, h('form', { onsubmit: (e) => { e.preventDefault(); if (!name.value.trim()) { name.focus(); return; } box.close(); addProject({ title: name.value.trim() }); } },
    h('h2', { id: 'newtitle' }, 'New project'), h('label', { for: 'newname' }, 'Name'), name, h('p', { class: 'small soft' }, 'It starts with an empty base plate. Write a note to tell your agent what to build.'),
    h('div', { class: 'pair' }, h('button', { class: 'btn', type: 'button', onclick: () => box.close() }, 'Cancel'), h('button', { class: 'btn main', type: 'submit' }, 'Create'))));
  document.body.append(box); box.showModal(); name.focus();
}
async function savedList() {
  let list; try { list = await saves(); } catch { return; } // private windows may refuse storage
  const box = $('saved'); if (!box) return; box.hidden = !list.length;
  const drop = (s) => { let sure = false; return attempt(async (e) => { if (!sure) { sure = true; e.target.textContent = 'Delete for good'; return; } await forget(s.key); await savedList(); }); };
  box.replaceChildren(h('h2', {}, 'Saved in this browser'), h('p', { class: 'soft' }, 'Only on this computer. Clearing the browser data deletes them, so download a file for anything you want to keep.'),
    h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, list.map((s) => h('tr', {}, h('th', { scope: 'row' }, s.project.model.title), h('td', { class: 'soft' }, new Date(s.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })),
      h('td', {}, h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: () => addProject({ project: s.project }) }, 'Open as new project'), h('button', { class: 'btn', onclick: () => saveFile(s.project, s.id) }, 'Download'), h('button', { class: 'btn', onclick: drop(s) }, 'Delete')))))))));
}

// ---- the menus. The keys work whether a menu is open or not.
const REPO = 'https://github.com/nehoray181/vibe-hardware';
const onBuild = () => S.page === 'build' && opened(), in3d = () => onBuild() && !!bench;
const MENUS = [
  { name: 'File', items: () => [
    { name: 'New project…', run: newProject }, { name: 'Open project file…', key: 'o', run: openFile },
    { name: 'Open saved version…', run: async () => { if (S.page !== 'projects') { location.hash = '#/projects'; await new Promise((r) => setTimeout(r, 300)); } const b = $('saved'); if (b && !b.hidden) b.scrollIntoView({ block: 'center' }); else say('Nothing is saved in this browser yet.'); } }, null,
    { name: 'Save in this browser', key: 's', off: !opened(), run: saveHere }, { name: 'Make a copy', off: !opened(), run: () => addProject({ project: pack(S.data) }) }, { name: 'Download project file', off: !opened(), run: () => saveFile(pack(S.data), S.id) }, null,
    { name: 'Export for printing and shopping', off: !opened(), run: () => { location.hash = '#/export/' + S.id; } }, { name: 'Assembly guide', off: !opened(), run: () => { location.hash = '#/guide/' + S.id; } }, { name: 'Save picture', off: !in3d(), run: photo }] },
  { name: 'Edit', items: () => { const id = onBuild() && ui.sel && partOf(ui.sel) ? ui.sel : null, name = id ? partOf(id).name : 'part'; return [
    { name: 'Undo move', key: 'z', off: !onBuild() || !ui.undo.length, run: undo }, { name: 'Redo move', key: 'shift+z', off: !onBuild() || !ui.redo.length, run: redo }, null,
    { name: `Put ${name} back`, off: !id || !moves()[id], run: () => setMove(id, [0, 0, 0]) }, { name: id && ui.hidden.has(id) ? `Show ${name}` : `Hide ${name}`, off: !id, run: () => hide(id) },
    { name: 'Show all parts', off: !onBuild() || !ui.hidden.size, run: () => { ui.hidden.clear(); buildParts(); } }, { name: 'Clear selection', off: !id, run: () => select(null) }]; } },
  { name: 'View', items: () => { const off = !in3d(), m = off ? {} : S.data.model; return [
    { name: 'Exploded view', on: ui.exploded, off, run: () => flip('exploded') }, { name: 'Cut view', on: ui.cut.on, off, run: flipCut }, { name: 'Cables', on: ui.cables, off: off || !(m.wiring || []).length, run: () => flip('cables') }, { name: 'Screws', on: ui.screws, off: off || !(m.screws || []).length, run: () => flip('screws') },
    { name: 'Simulation', on: !!ui.sim, off: !m.simulate, run: () => ui.sim ? closeSim() : openSim() }, null,
    ...CAMS.map((c) => ({ name: c[0], off, run: () => look(c) })), null, { name: 'Full view', on: ui.full, off, run: () => full(!ui.full) }]; } },
  { name: 'Tools', items: () => [...[['turn', 'Orbit'], ['move', 'Move'], ['note', 'Note']].map(([k, name]) => ({ name, on: ui.tool === k, off: !in3d(), run: () => useTool(k) })), null,
    { name: 'Send notes and moves to agent', off: !opened() || ![...S.data.workspace.notes, ...Object.values(moves())].some((x) => x.status === 'draft'), run: () => change('POST', 'send') }] },
  { name: 'Help', items: () => [{ name: 'Guide on GitHub', href: REPO + '#readme' }, { name: 'Report a problem', href: REPO + '/issues' }] },
];
$('menu').append(menuBar(h, MENUS));

// ---- Parts
function partsPage() {
  view.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Parts catalog'), h('p', {}, 'Main sizes come from the linked source. Small details are drawn by eye, so measure the real part before you print a mount. Prices are rough estimates; real offers are in the cart.'))),
    h('div', { class: 'filters' }, h('div', { class: 'chips', id: 'types', role: 'group', 'aria-label': 'Type of part' }), h('div', {}, h('label', { for: 'q' }, 'Search'), h('input', { id: 'q', type: 'search', value: ui.q, placeholder: 'servo, sensor, Wi-Fi', oninput: (e) => { ui.q = e.target.value; partsList(); } })),
      ['lo', 'hi'].map((k) => h('div', {}, h('label', { for: k }, k === 'lo' ? 'From, $' : 'To, $'), h('input', { id: k, type: 'number', min: 0, value: ui.cost[k], oninput: (e) => { ui.cost[k] = +e.target.value || 0; partsList(); } })))), h('div', { class: 'cards', id: 'list' })));
  partsList();
}
function partsList() {
  if (!$('list')) return;
  thumbs.forEach((t) => t.destroy()); thumbs = [];
  $('types').replaceChildren(...['All', 'Brains', 'Motion', 'Sensors', 'Power'].map((t) => h('button', { class: 'chip', 'aria-pressed': String(ui.type === t), onclick: () => { ui.type = t; partsList(); } }, t)));
  const m = S.data.model, q = ui.q.trim().toLowerCase(), used = new Set((m ? m.parts : []).map((p) => p.catalog)), asked = new Set(S.data.workspace.notes.filter((n) => n.status !== 'done').map((n) => n.text));
  const list = S.catalog.filter((p) => p.price >= ui.cost.lo && p.price <= ui.cost.hi && (ui.type === 'All' || p.type === ui.type) && `${p.name} ${p.spec} ${p.type}`.toLowerCase().includes(q));
  $('list').replaceChildren(...list.map((p) => {
    if (!Bench.has('part:' + p.id)) Bench.load('part:' + p.id, [{ id: p.id, shapes: p.shapes }]);
    const text = `Use the ${p.name} (catalog id: ${p.id}) in this build.`, is = used.has(p.id), wait = asked.has(text);
    return h('article', { class: 'card' }, thumb('part:' + p.id, '3D model of ' + p.name), h('div', {}, h('div', { class: 'between' }, h('h3', {}, p.name), h('span', { title: 'Rough estimate, not looked up' }, 'about ' + money(p.price))), h('p', { class: 'soft' }, p.spec), h('p', { class: 'small soft', title: p.sizeNote }, p.size.join(' × ') + ' mm ', p.sizeFrom ? h('a', { href: p.sizeFrom, target: '_blank', rel: 'noreferrer', 'aria-label': `Size source for ${p.name}` }, 'source') : '(typical)'),
      h('button', { class: 'btn' + (is ? ' on' : ''), disabled: is || wait || !m, onclick: () => change('POST', 'notes', { text }) }, is ? 'In the build' : wait ? 'Added to your notes' : 'Ask agent to add it')));
  }));
  if (!list.length) $('list').append(h('p', {}, 'No part matches. Widen the price range or clear the search.'));
}

// ---- Wiring
function wiringPage() {
  const m = S.data.model, wires = m.wiring || [], warn = S.data.warnings.filter((w) => w.startsWith('wiring'));
  const run = routes(), pw = powerBudget(m, S.cat), A = (mA) => (mA / 1000).toFixed(mA < 1000 ? 2 : 1) + ' A';
  const end = (s) => { const i = s.indexOf('.'); return `${partOf(s.slice(0, i)).name}, ${s.slice(i + 1)}`; };
  view.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, m.title + ' wiring'), h('p', {}, 'Planned by the agent. Check it against the datasheets before you connect power.')), wires.length ? h('button', { class: 'btn', onclick: () => { ui.cables = true; location.hash = '#/build/' + S.id; } }, 'Show cables on the model') : null),
    warn.length ? h('div', { class: 'warn' }, h('b', {}, 'Voltage check found ' + (warn.length === 1 ? 'a problem' : warn.length + ' problems')), h('ul', {}, warn.map((w) => h('li', {}, w)))) : null,
    wires.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['From', 'To', 'Carries', 'Cut to', 'Wire'].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, wires.map((w, i) => { const dot = h('span', { class: 'dot' }); dot.style.background = WIRE(w); return h('tr', {}, h('th', { scope: 'row' }, dot, end(w.from)), h('td', {}, end(w.to)), h('td', {}, w.kind === 'power' ? (w.volts ? w.volts + ' V' : 'Power') : w.kind === 'ground' ? 'Ground' : 'Signal'), h('td', {}, cm(run[i].cut) + (run[i].count > 1 ? ` × ${run[i].count}` : '') + (run[i].exact ? '' : ' *')), h('td', {}, w.wire || '')); })))) : h('p', {}, 'No wiring yet. Ask your agent to plan it.'),
    wires.length ? h('section', { class: 'power' }, h('h2', {}, 'Wire to buy'), h('p', { class: 'soft' }, 'Measured along the cables in the 3D model, plus 15% slack and 2 cm at each end, rounded up to the next half metre. Move a part and the lengths change.'),
      h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Wire', 'Pieces', 'Longest piece', 'Total needed', 'Buy'].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, wireRows().map((r) => h('tr', {}, h('th', { scope: 'row' }, r.name), h('td', {}, r.pieces), h('td', {}, cm(r.longest)), h('td', {}, cm(r.needed)), h('td', {}, h('b', {}, buyText(r)))))))),
      run.some((r) => !r.exact) ? h('p', { class: 'small soft' }, '* The exact pin position is not known, so this length is measured from the middle of the part.') : null) : null,
    pw.sources.length ? h('section', { class: 'power' }, h('h2', {}, 'Power use'), h('p', { class: 'soft' }, 'Estimated from typical currents, not measured. Usual means every part runs at a normal load.'),
      pw.problems.length ? h('div', { class: 'warn' }, h('ul', {}, pw.problems.map((t) => h('li', {}, t)))) : null,
      h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Supply', 'Usual', 'Peak', 'Limit', 'Runs for'].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, [...pw.sources, ...pw.converters].map((p) => h('tr', {}, h('th', { scope: 'row' }, `${p.name}, ${p.volts} V`), h('td', {}, A(p.usual)), h('td', {}, A(p.peak)), h('td', {}, p.max ? A(p.max) : 'Unknown'), h('td', {}, p.hours ? `about ${p.hours < 1.5 ? Math.round(p.hours * 60 / 5) * 5 + ' min' : one(p.hours) + ' h'}` : '')))))),
      pw.stalls.length ? h('p', { class: 'small soft' }, `Not in the table: a motor that starts from rest or gets stuck briefly draws far more (${[...new Set(pw.stalls.map((x) => `${x.name}: ${x.amps} A`))].join(', ')}). Ramp the speed up slowly and keep the fuse.`) : null,
      pw.unknown.length ? h('p', { class: 'small soft' }, `No current data for ${pw.unknown.join(', ')}.`) : null) : null));
}

// ---- Cart. Real offers come from the agent. Until then the prices are rough estimates and say so.
const cash = (n, code) => new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', maximumFractionDigits: n >= 1000 ? 0 : 2, minimumFractionDigits: Number.isInteger(n) || n >= 1000 ? 0 : 2 }).format(n);
const land = (code) => { try { return new Intl.DisplayNames('en', { type: 'region' }).of(code); } catch { return code; } };
const site = (url) => new URL(url).hostname.replace(/^www\./, '');
const shopNow = () => { const s = S.data.shop; return s && !s.errors.length ? s : null; };
const looseScrews = () => (S.data.model.supplies || []).some((s) => s.screws) ? [] : screwText(S.data.model);
const loose = () => (S.data.model.supplies || []).some((s) => s.wire) ? [] : wireRows(); // wire that no line of the list covers yet
// The totals, with an estimate for what has no offer yet.
function sums() {
  const s = shopNow(), c = S.data.cart, m = S.data.model; if (!s) return { code: 'USD', total: c.total, budget: m.budget || 0, rough: true };
  return { code: s.currency, total: s.basket.total + (s.basket.estimate || 0), budget: m.budget && s.usd ? m.budget * s.usd : 0, rough: s.basket.without.length > 0 };
}
function buyMessage() {
  const c = S.data.cart, m = S.data.model, s = shopNow(), t = sums(), rows = c.rows.filter((r) => r.qty > 0), to = s ? s.country : S.shop.country, open = rows.filter((r) => !s || s.basket.without.includes(r.key));
  const need = [...open.map((r) => `${r.qty} × ${r.name}${r.spec ? ` (${r.spec})` : ''}${r.url ? `\n  ${r.url}` : ''}`), ...loose().map((r) => `${buyText(r)} of ${r.name}${r.gauge ? ' silicone wire' : ''}`), ...looseScrews()], fit = looseScrews().length ? [] : screwText(S.data.model);
  return [`Hi${ui.buyer === 'Other' ? '' : ' ' + ui.buyer}, please buy these parts for my ${m.title}.${to ? ` Deliver to ${land(to)}.` : ''}`,
    ...(s ? s.basket.stores.map((o) => [`From ${o.name}, about ${cash(o.total, s.currency)}${o.shipping === null ? ' before delivery' : ' with delivery'}${o.tax ? ' and import tax' : ''}:`, ...o.lines.map((l) => `${l.packs} × ${l.name}${l.pack > 1 ? `, pack of ${l.pack}` : ''}, ${cash(l.price, l.currency)} each\n  Product: ${l.title}\n${l.note || l.seen === 'search' ? `  Note: ${[l.seen === 'search' ? 'I saw this price in search results only.' : '', l.note].filter(Boolean).join(' ')}\n` : ''}  ${l.url}`)].join('\n')) : []),
    ...(need.length ? [(s ? 'No offer yet, please find one:\n' : '') + need.join('\n')] : []),
    ...(fit.length ? [`The screws must cover these sizes:\n${fit.join('\n')}`] : []),
    `${s ? `Prices were checked on ${s.checked}. Before you order, open each link and check that it is the right part and version, in stock, and still costs about the same with delivery and tax. If not, suggest the cheapest offer with the same specs. ` : 'Compare a few stores, counting delivery and import tax. '}${!t.budget ? '' : t.total > t.budget ? `This is over my budget of ${cash(Math.round(t.budget), t.code)}, so tell me where I can save. ` : `Spend at most ${cash(Math.round(t.budget), t.code)} in total. `}Show me the final order and wait for my yes before you pay.`].join('\n\n');
}
const setShop = async (country) => { try { S.shop = await api('PUT', 'shop', { country }); ui.error = ''; } catch (e) { ui.error = e.message; } alertBar(); cartPage(); };
function priceBar() {
  const s = shopNow(), all = S.data.shop, ask = S.data.workspace.asked, busy = !!ask, moved = s && S.shop.country && (s.country !== S.shop.country), names = S.countries.map((c) => [c, land(c)]).sort((a, b) => a[1].localeCompare(b[1]));
  const text = busy ? ask.status === 'sent' ? 'Waiting for your agent' : 'Your agent is looking up prices' : !s ? 'Not checked yet. The prices below are rough estimates.' : moved ? `The offers below are for ${land(s.country)}. Check prices again.` : s.old ? `Checked on ${s.checked}. That is a while ago, so check again.` : `Checked in stores on ${s.checked}, in ${s.currency}.`;
  return h('div', { class: 'pricebar' }, h('div', {}, h('label', { for: 'country' }, 'Deliver to'), h('select', { id: 'country', disabled: busy, onchange: (e) => setShop(e.target.value) }, S.shop.country ? null : h('option', { value: '', selected: true, disabled: true }, 'Choose a country'), names.map(([c, n]) => h('option', { value: c, selected: c === S.shop.country }, n)))),
    busy ? h('button', { class: 'btn', id: 'check', onclick: () => change('DELETE', 'prices') }, 'Cancel') : h('button', { class: 'btn' + (!s || moved || s.old ? ' main' : ''), id: 'check', disabled: !S.shop.country, onclick: () => change('POST', 'prices') }, s ? 'Check prices again' : 'Check real prices'),
    h('p', { class: 'small', role: 'status' }, text, busy && ask.status === 'sent' && !S.agent.listening ? ' No agent is listening. Ask your agent to listen for notes in Vibe Hardware.' : '', all && all.errors.length ? h('span', { class: 'soft' }, ' The price file has a mistake, so it is not used: ' + all.errors[0]) : ''));
}
function offerRows(r, s) { // every offer for one part, the chosen one marked
  const line = s.basket.stores.flatMap((o) => o.lines).find((l) => l.key === r.key), picked = S.data.workspace.picks[r.key];
  return h('tr', { class: 'offers' }, h('td', { colspan: 5 }, h('div', { role: 'radiogroup', 'aria-label': 'Offers for ' + r.name }, s.offers[r.key].map((o, i) => { const store = o.storeName;
    return h('label', { class: 'offer' }, h('input', { type: 'radio', name: 'offer-' + r.key, id: `offer-${r.key}-${i}`, checked: !!line && line.url === o.url, onchange: () => change('PUT', 'picks', { key: r.key, url: o.url }) }),
      h('span', {}, h('b', {}, store), ' ', h('a', { href: o.url, target: '_blank', rel: 'noreferrer' }, h('bdi', {}, o.title)), h('small', {}, [o.pack > 1 ? `Pack of ${o.pack}` : '', o.currency !== s.currency ? `Listed at ${cash(o.price, o.currency)}` : '', o.ship ? `${cash(o.ship, s.currency)} delivery` : '', o.seen === 'search' ? 'Price from search results, page not opened' : '', o.note].filter(Boolean).join('. '))), h('span', { class: 'end' }, cash(o.goods, s.currency))); })),
    picked && s.offers[r.key].some((o) => o.url === picked) ? h('button', { class: 'link', id: 'auto-' + r.key, onclick: () => change('PUT', 'picks', { key: r.key, url: null }) }, 'Choose for me') : null));
}
function cartPage() {
  const c = S.data.cart, m = S.data.model, s = shopNow(), t = sums(), b = s && s.basket, over = t.budget && t.total > t.budget, old = view.scrollTop, show = (n) => cash(n, t.code), about = t.rough ? 'about ' : '';
  const bar = h('i', { class: over ? 'over' : '' }); if (t.budget) bar.style.width = Math.min(100, t.total / t.budget * 100) + '%';
  const step = (r, d) => h('button', { id: `q${d}-${r.key}`, 'aria-label': `${d > 0 ? 'One more' : 'One less'} ${r.name}`, disabled: r.qty + d < 0, onclick: () => change('PUT', 'cart', { key: r.key, qty: r.qty + d === r.needed ? null : r.qty + d }) }, d > 0 ? '+' : '−');
  const lines = new Map(b ? b.stores.flatMap((o) => o.lines.map((l) => [l.key, l])) : []), focus = document.activeElement && document.activeElement.id, wires = loose(), screws = screwList(S.data.model).filter((r) => !r.included), P = s && s.plans, near = P && P.cheapest.total !== P.local.total;
  const row = (r) => { const l = lines.get(r.key), n = s ? s.offers[r.key].length : 0, open = ui.open.has(r.key), guess = r.price === null ? 'No price' : s && s.usd ? `about ${cash(r.price * r.qty * s.usd, s.currency)}` : `about ${cash(r.price * r.qty, 'USD')}`;
    return [h('tr', {}, h('th', { scope: 'row' }, r.name, h('small', {}, r.use)), h('td', {}, h('div', { class: 'qty' }, step(r, -1), h('span', {}, r.qty), step(r, 1))),
      h('td', {}, l ? h('a', { href: l.url, target: '_blank', rel: 'noreferrer', title: l.title }, l.storeName) : r.url && !n ? h('a', { href: r.url, target: '_blank', rel: 'noreferrer' }, site(r.url)) : h('span', { class: 'soft' }, n ? '' : s ? 'No offer found' : 'Not checked')),
      h('td', {}, n ? h('button', { class: 'link', id: 'open-' + r.key, 'aria-expanded': String(open), onclick: () => { if (!ui.open.delete(r.key)) ui.open.add(r.key); cartPage(); } }, open ? 'Hide' : n === 1 ? '1 offer' : `Compare ${n}`) : null),
      h('td', { class: 'end' }, l ? cash(l.goods, s.currency) : r.qty ? h('span', { class: 'soft' }, guess) : '')), open && n ? offerRows(r, s) : null]; };
  const sum = (name, value, strong) => h('tr', {}, h('th', { scope: 'row', colspan: 4, class: strong ? '' : 'plain' }, name), h(strong ? 'th' : 'td', { class: 'end' }, value)), blind = b ? b.stores.filter((o) => o.shipping === null) : [];
  view.replaceChildren(h('div', { class: 'cart' }, h('section', {}, h('div', { class: 'head' }, h('div', {}, h('h1', {}, m.title + ' cart'), h('p', {}, s ? 'Built from the parts in the model. Your agent compared the stores.' : 'Built from the parts in the model.')), t.budget ? h('div', { class: 'meter' }, h('span', { class: 'between' }, h('span', {}, `${about}${show(t.total)} of ${show(t.budget)}`), h('span', {}, over ? `${show(t.total - t.budget)} over` : `${show(t.budget - t.total)} left`)), h('div', {}, bar)) : null),
    priceBar(),
    near ? h('div', { class: 'chips plans', role: 'group', 'aria-label': 'How to buy' }, [['cheapest', 'Cheapest'], ['local', `Stores in ${land(s.country)} first`]].map(([k, name]) => h('button', { class: 'chip', id: 'plan-' + k, 'aria-pressed': String(s.plan === k), onclick: () => change('PUT', 'plan', { plan: k }) }, `${name}, ${cash(P[k].total, s.currency)}`))) : null,
    h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Part', 'Amount', 'Store', 'Offers'].map((x) => h('th', { scope: 'col' }, x)), h('th', { scope: 'col', class: 'end' }, 'Price'))), h('tbody', {}, c.rows.flatMap(row).filter(Boolean)),
      h('tfoot', {}, b ? [sum('Parts with an offer', show(b.goods)), sum('Delivery' + (blind.length ? `, not known for ${blind.map((o) => o.name).join(', ')}` : ''), show(b.shipping)), sum(s.tax ? `${s.tax.name || 'Tax'} on import` : 'Import tax, not checked', s.tax ? show(b.tax) : ''), b.without.length ? sum(`Estimate for ${b.without.length} without an offer`, b.estimate === null ? 'Not known' : 'about ' + show(b.estimate)) : null] : null, sum('Total', about + show(t.total), true)))),
    c.unpriced ? h('p', { class: 'warn gap' }, `${c.unpriced} ${c.unpriced === 1 ? 'part has' : 'parts have'} no estimate.`) : null,
    b && b.stores.length ? [h('h2', { class: 'gap' }, `${b.stores.length} ${b.stores.length === 1 ? 'order' : 'orders'}`), h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Store', 'Ships from', 'Arrives in', 'Parts', 'Delivery', 'Tax'].map((x) => h('th', { scope: 'col' }, x)), h('th', { scope: 'col', class: 'end' }, 'Total'))), h('tbody', {}, b.stores.map((o) => h('tr', {}, h('th', { scope: 'row' }, o.name, o.note ? h('small', {}, o.note) : null), h('td', {}, land(o.country)), h('td', {}, o.days || 'Not known'), h('td', {}, show(o.goods)), h('td', {}, o.shipping === null ? 'Not known' : o.shipping ? show(o.shipping) : 'Free'), h('td', {}, o.tax ? show(o.tax) : 'None due'), h('td', { class: 'end' }, show(o.total))))))),
      s.tax && (s.tax.note || s.tax.from) ? h('p', { class: 'soft small note-line' }, s.tax.note || '', ' ', s.tax.from ? h('a', { href: s.tax.from, target: '_blank', rel: 'noreferrer' }, 'Tax rule') : null) : null, h('p', { class: 'soft small' }, 'Prices, stock and exchange rates change. The store shows the final amount at checkout.')] : null,
    screws.length ? [h('h2', { class: 'gap' }, 'Screws and nuts'), h('p', { class: 'soft small' }, looseScrews().length ? 'Counted in the 3D model. They are not in the total yet.' : 'Counted in the 3D model. The screw set in the list has to cover these.'), h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, screws.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.name), h('td', { class: 'num' }, `${r.count} pieces`))))))] : null,
    wires.length ? [h('h2', { class: 'gap' }, 'Wire'), h('p', { class: 'soft small' }, 'Lengths come from the 3D model. Wire is not in the total yet.'), h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, wires.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.name), h('td', { class: 'end' }, buyText(r)))))))] : null),
    h('aside', {}, h('h2', {}, 'Hand off to a personal agent'), h('p', { class: 'soft' }, s ? 'The message holds the link of every chosen offer. Choose the agent, then send it.' : 'Check real prices first, so the message holds a link for every part.'),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Personal agent' }, ['Duet', 'GrokBot', 'Muse', 'Dot', 'Other'].map((n) => h('button', { class: 'chip', id: 'buyer-' + n, 'aria-pressed': String(ui.buyer === n), onclick: () => { ui.buyer = n; ui.copied = false; cartPage(); } }, n))),
      h('div', { class: 'msg', id: 'msg' }, buyMessage()), h('button', { class: 'btn main wide', id: 'copy', onclick: async (e) => { try { await navigator.clipboard.writeText(buyMessage()); e.target.textContent = 'Copied'; } catch { getSelection().selectAllChildren($('msg')); e.target.textContent = 'Selected. Press copy'; } } }, 'Copy message'))));
  view.scrollTop = old; if (focus && $(focus)) $(focus).focus({ preventScroll: true });
}

// ---- Code. The programs are files on this computer. Upload asks the agent to put one on its board.
const paint = (text, py) => { // comments, texts and # lines, nothing more
  const re = py ? /#[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g : /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|^#[^\n]*/gm, out = []; let at = 0;
  for (const m of text.matchAll(re)) { if (m.index > at) out.push(text.slice(at, m.index)); const c = m[0][0]; out.push(h('span', { class: c === '/' || (py && c === '#') ? 'com' : c === '#' ? 'pre' : 'str' }, m[0])); at = m.index + m[0].length; }
  out.push(text.slice(at)); return out;
};
const DOING = { sent: 'Waiting for your agent', working: 'Your agent is on it', done: 'Uploaded', failed: 'Upload failed' };
function codePage() {
  const m = S.data.model, all = S.data.code || [], old = view.scrollTop, focus = document.activeElement && document.activeElement.id, C = S.computer;
  const brains = m.parts.filter((p) => (S.cat.get(p.catalog) || {}).program), bare = brains.filter((b) => !all.some((c) => c.board === b.id)), asked = new Set(S.data.workspace.notes.filter((n) => n.status !== 'done').map((n) => n.text));
  const ask = (b) => { const text = `Write the program for the ${b.name} (part id: ${b.id}).`, is = asked.has(text); return h('div', { class: 'ask' }, h('p', {}, `No code yet for the ${b.name}.`), h('button', { class: 'btn', disabled: is, onclick: () => change('POST', 'notes', { text }) }, is ? 'Added to your notes' : 'Ask agent to write it'), is ? h('a', { class: 'small', href: '#/build/' + S.id }, 'Send it from Build') : null); };
  if (!all.length) { view.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, m.title + ' code'), h('p', {}, brains.length ? 'The programs that run on the boards in this project.' : 'This project has no board that runs code.'))), bare.map(ask))); return; }
  const p = all.find((c) => c.id === ui.prog) || all[0], f = p.files.find((x) => x.name === ui.file) || p.files.find((x) => x.name === (p.upload === 'ssh' ? 'main.py' : p.id + '.ino')) || p.files[0], u = (S.data.workspace.uploads || {})[p.id], busy = u && (u.status === 'sent' || u.status === 'working'), pi = p.upload === 'ssh';
  const boards = [...new Set(all.map((c) => c.board))], n = C.ports ? C.ports.length : null, linked = pi ? !!C.host : n !== 0;
  const link = pi ? (C.host ? `Uses ${C.host} over your network` : 'Enter the address of the board') : n === null ? 'Connect it to this computer with a USB data cable' : n === 0 ? 'Not connected. Use a USB cable that carries data' : n === 1 ? `Board found on ${C.ports[0].replace('/dev/', '')}` : `${n} boards found. Unplug the ones you do not want`;
  const list = (title, steps) => steps && steps.length ? [h('h3', {}, title), h('ol', {}, steps.map((s) => h('li', {}, s)))] : [];
  const saveHost = async (e) => { e.preventDefault(); try { S.computer = await api('PUT', 'host', { host: $('host').value.trim() }); ui.host = null; ui.error = ''; } catch (x) { ui.error = x.message; } alertBar(); codePage(); };
  const lines = f ? f.text.replace(/\n$/, '').split('\n').length : 0;
  view.replaceChildren(h('div', { class: 'code' },
    h('aside', { class: 'tree', 'aria-label': 'Programs' }, boards.map((b) => h('section', {}, h('h2', {}, partOf(b).name), all.filter((c) => c.board === b).map((c) => { const s = (S.data.workspace.uploads || {})[c.id]; return h('button', { class: 'row', id: 'prog-' + c.id, 'aria-pressed': String(c === p), onclick: () => { ui.prog = c.id; ui.file = null; codePage(); } }, h('span', {}, c.name), s ? h('small', { class: 'soft' }, { sent: 'Waiting', working: 'Working', done: 'Uploaded', failed: 'Failed' }[s.status]) : null); }))), bare.map(ask)),
    h('section', { class: 'source' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, p.name), h('p', {}, p.about || ''))),
      f ? [h('div', { class: 'files', role: 'group', 'aria-label': 'Files' }, p.files.map((x) => h('button', { id: 'file-' + x.name, 'aria-pressed': String(x === f), onclick: () => { ui.file = x.name; codePage(); } }, x.name)),
        h('button', { class: 'link', id: 'copycode', onclick: async (e) => { try { await navigator.clipboard.writeText(f.text); e.target.textContent = 'Copied'; } catch { getSelection().selectAllChildren($('src')); e.target.textContent = 'Selected. Press copy'; } } }, 'Copy')),
      h('div', { class: 'sheet', id: 'sheet', tabindex: 0, role: 'region', 'aria-label': f.name }, h('pre', { class: 'nums', 'aria-hidden': 'true' }, Array.from({ length: lines }, (_, i) => i + 1).join('\n')), h('pre', { id: 'src' }, paint(f.text, /\.(py|sh|toml|ya?ml|cfg)$/.test(f.name))))] : h('p', { class: 'warn' }, 'The files of this program are missing. Ask your agent to write them.'),
      h('p', { class: 'small soft path' }, 'Saved on this computer in ', h('code', {}, p.dir), '. Edit the files there and this page follows.')),
    h('aside', { class: 'load', 'aria-label': 'Upload' }, h('h2', {}, `Put it on the ${p.boardName}`), h('p', { class: 'link-state' + (linked && n !== null || (pi && C.host) ? ' on' : '') }, link),
      pi ? h('form', { class: 'host', onsubmit: saveHost }, h('label', { for: 'host' }, 'Board address'), h('div', { class: 'pair' }, h('input', { id: 'host', value: ui.host ?? C.host, placeholder: 'pi@raspberrypi.local', autocapitalize: 'off', spellcheck: 'false', oninput: (e) => { ui.host = e.target.value; } }), h('button', { class: 'btn', type: 'submit' }, 'Save')), h('p', { class: 'small soft' }, 'Signs in with your SSH key. No password is asked for or saved here.')) : null,
      ...list('Before you upload', p.before),
      h('button', { class: 'btn main wide', id: 'upload', disabled: busy || !linked || !f, onclick: () => change('POST', 'uploads', { program: p.id }) }, busy ? DOING[u.status] : u && u.status === 'done' ? 'Upload again' : `Upload to ${p.boardName}`),
      u ? h('div', { class: 'state ' + u.status, role: 'status' }, h('div', { class: 'between' }, h('b', {}, DOING[u.status]), h('span', { class: 'small soft' }, new Date(u.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))),
        u.status === 'sent' && !S.agent.listening ? h('p', { class: 'small' }, 'No agent is listening. Ask your agent to listen for notes in Vibe Hardware.') : null,
        u.status === 'done' && u.where ? h('p', { class: 'small soft' }, `On ${u.where}`) : null, u.log ? h('details', { open: u.status === 'failed' }, h('summary', {}, 'Details'), h('pre', { class: 'log' }, u.log)) : null, h('button', { class: 'link', id: 'drop', onclick: () => change('DELETE', 'uploads/' + p.id) }, busy ? 'Cancel' : 'Clear')) : h('p', { class: 'small soft' }, 'Your agent runs the upload and the result shows here.'),
      !pi && !C.arduino ? h('p', { class: 'small soft' }, 'The Arduino tool is not installed on this computer. Your agent asks you before it installs it.') : null,
      ...list('After the upload', p.after), (p.libraries || []).length ? [h('h3', {}, 'Libraries'), h('p', { class: 'small soft' }, p.libraries.map((l) => l.replace('@', ' ')).join(', '))] : null)));
  view.scrollTop = old; if (focus && $(focus)) $(focus).focus({ preventScroll: true });
}

// ---- Export. The print plan is worked out here from the same code that writes the files.
let printed = { key: '', plan: null };
function prints() {
  const key = JSON.stringify([S.data.model.parts, S.printer]); if (key !== printed.key) printed = { key, plan: plan(S.data.model, S.printer) }; return printed.plan;
}
const file = (name) => `/api/projects/${S.id}/export/${name}`;
const setPrinter = async (c) => { const p = { printer: S.printer.id, bed: S.printer.bed, flex: S.printer.flex, cut: S.printer.cut, ...c }; try { S.printer = await api('PUT', 'printer', p); ui.error = ''; } catch (e) { ui.error = e.message; } alertBar(); if (S.page === 'export') exportPage(); };
const weight = (g) => g < 1000 ? `${g} g` : `${(g / 1000).toFixed(1)} kg`;
function plateScene(pl) {
  const [W, D] = S.printer.bed, bed = [{ shape: 'box', size: [W, 4, D], at: [W / 2, -2.1, -D / 2], color: '#aab1bd', round: 6, finish: 'matte' }, { shape: 'box', size: [.5, .2, D], at: [W / 2 % 20, 0, -D / 2], color: '#8c94a2', finish: 'matte', repeat: { count: Math.floor(W / 20), step: [20, 0, 0] } }, { shape: 'box', size: [W, .2, .5], at: [W / 2, 0, -(D / 2 % 20)], color: '#8c94a2', finish: 'matte', repeat: { count: Math.floor(D / 20), step: [0, 0, -20] } }];
  Bench.load('plate:' + pl.n, [{ id: 'bed', shapes: bed }, ...pl.items.map((it, i) => {
    const c = Bench.hex(it.color || '#a9b0bb'), V = [], f = (p) => [p[0] / 10, p[2] / 10, -p[1] / 10];
    for (const s of it.shells) for (const t of s) { const [a, b, d] = t.map(f), u = b.map((v, k) => v - a[k]), w = d.map((v, k) => v - a[k]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1; for (const p of [a, b, d]) V.push(...p, n[0] / l, n[1] / l, n[2] / l, ...c, 0, .2); }
    return { id: 'i' + i, mesh: { V: new Float32Array(V), L: new Float32Array(0) } };
  })]);
}
function exportPage() {
  const m = S.data.model, P = S.printer, old = view.scrollTop, focus = document.activeElement && document.activeElement.id, any = m.parts.some((p) => p.source === 'printed' && p.shapes);
  thumbs.forEach((t) => t.destroy()); thumbs = [];
  const p = any ? prints() : null, needs = p ? filament(m, p.grams) : [], c = S.data.cart, items = c.rows.filter((r) => r.qty > 0), wires = wireRows(), t = sums();
  const get = (name, text, main) => h('a', { class: 'btn' + (main ? ' main' : ''), href: file(name), download: '' }, text);
  const tick = (id, text, on) => h('label', { class: 'tick' }, h('input', { id, type: 'checkbox', checked: on, onchange: (e) => setPrinter({ [id]: e.target.checked }) }), text);
  const n = p ? p.plates.length : 0, rubber = p && m.parts.some((x) => x.source === 'printed' && (x.shapes || []).some((s) => s.finish === 'rubber'));
  view.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, `Export ${m.title}`), h('p', {}, 'Everything you need outside this app: what to buy, what to print and the code.')), get('everything.zip', 'Download everything', true)),
    h('section', { class: 'out' }, h('div', { class: 'head' }, h('div', {}, h('h2', {}, 'Shopping list'), h('p', { class: 'soft' }, `${items.length} items, ${t.rough ? 'about ' : ''}${cash(t.total, t.code)}${shopNow() ? ' with delivery and tax' : '. Prices are rough estimates until you check them in the cart'}${wires.length ? `, and ${wires.length} kinds of wire with measured lengths` : ''}.`)),
      h('div', { class: 'acts' }, get('shopping-list.csv', 'Download list'), wires.length ? get('wiring.csv', 'Download wire lengths') : null, h('a', { class: 'btn', href: '#/cart/' + S.id }, 'Change amounts or hand to an agent')))),
    h('section', { class: 'out' }, h('h2', {}, '3D printing'), !any ? h('p', { class: 'soft' }, 'This project has no printed parts.') : [
      h('div', { class: 'filters' }, h('div', {}, h('label', { for: 'printer' }, 'Your printer'), h('select', { id: 'printer', onchange: (e) => setPrinter({ printer: e.target.value }) }, P.chosen ? null : h('option', { value: '', selected: true }, 'Choose your printer'), S.printers.map((x) => h('option', { value: x.id, selected: P.chosen && x.id === P.id }, `${x.name}, ${x.bed.join(' × ')} mm`)), h('option', { value: 'custom', selected: P.id === 'custom' }, 'Another size'))),
        P.id === 'custom' ? ['Width', 'Depth', 'Height'].map((t, i) => h('div', {}, h('label', { for: 'bed' + i }, `${t}, mm`), h('input', { id: 'bed' + i, type: 'number', min: 50, max: 2000, value: P.bed[i], onchange: (e) => { const bed = P.bed.slice(); bed[i] = +e.target.value; setPrinter({ bed }); } }))) : null,
        h('div', { class: 'ticks' }, rubber ? tick('flex', 'I can print flexible filament', P.flex) : null, tick('cut', 'Cut pieces that are larger than the bed', P.cut))),
      h('p', { class: 'lead', role: 'status' }, h('b', {}, n === 1 ? 'Fits in one print' : `${n} prints`), ` on ${P.chosen ? (P.id === 'custom' ? 'your' : 'the ' + P.name + '’s') : 'a common'} ${P.bed[0]} × ${P.bed[1]} mm bed. ${p.pieces} pieces, ${needs.map((f) => `about ${weight(f.grams)} of ${f.name}`).join(' and ')}.`),
      needs.filter((f) => !f.listed).map((f) => h('p', { class: 'warn' }, `${f.name} is not in your shopping list yet. You need about ${weight(f.grams)}. It is added to the downloaded list.`)),
      p.tooBig.length ? h('div', { class: 'warn' }, h('b', {}, 'Too big for this printer, so not in the files'), h('ul', {}, p.tooBig.map((t) => h('li', {}, `${t.name}, ${t.size.join(' × ')} mm`)))) : null,
      p.cut.length ? h('p', { class: 'soft note-line' }, `Cut to fit: ${p.cut.map((id) => partOf(id).name).join(', ')}. The sections have flat faces to glue together.`) : null,
      h('div', { class: 'cards plates' }, p.plates.map((pl) => {
        plateScene(pl); let on = null; const canvas = h('canvas', { role: 'img', 'aria-label': `Print ${pl.n} on the bed. Drag to turn it.` }), rows = pl.items.map((it, i) => h('li', {}, h('button', { class: 'row', 'aria-pressed': 'false', onclick: () => pick('i' + i) }, h('span', {}, it.name), h('span', { class: 'small soft' }, it.size.map(Math.round).join(' × ')))));
        let v; const pick = (id) => { on = on === id ? null : id; rows.forEach((r, i) => r.firstChild.setAttribute('aria-pressed', String(on === 'i' + i))); if (v) v.draw(); };
        requestAnimationFrame(() => { if (canvas.isConnected) thumbs.push(v = Bench.view(canvas, { model: 'plate:' + pl.n, yaw: 25, pitch: 48, fit: 1, selected: () => on, onPick: (hit) => pick(hit && hit.id !== 'bed' ? hit.id : null), wheel: false })); });
        return h('article', { class: 'card' }, canvas, h('div', {}, h('div', { class: 'between' }, h('h3', {}, `Print ${pl.n}`), h('span', { class: 'small soft' }, `${weight(Math.round(pl.grams))}, ${Math.round(pl.height)} mm high`)), h('p', { class: 'small soft' }, `${pl.kind === 'flexible' ? 'Flexible filament' : 'PETG or PLA'}. ${pl.supports ? 'Turn supports on.' : 'No supports expected.'}`), h('ul', { class: 'items' }, rows),
          h('div', { class: 'pair' }, h('a', { class: 'btn', href: file(`plate-${pl.n}.3mf`), download: '' }, '3MF'), h('a', { class: 'btn', href: file(`plate-${pl.n}.stl`), download: '' }, 'STL'))));
      })),
      h('p', { class: 'small soft note-line' }, 'Open a file in the slicer that came with your printer and check it there before you print. Filament is an estimate with 15% infill and no supports. Print time and the final supports come from the slicer.')]),
    (S.data.code || []).length ? h('section', { class: 'out' }, h('div', { class: 'head' }, h('div', {}, h('h2', {}, 'Code'), h('p', { class: 'soft' }, S.data.code.map((x) => `${x.name.replace(/^\d+\.\s*/, '')} for the ${x.boardName}`).join(', ') + '.')), h('div', { class: 'acts' }, get('code.zip', 'Download code'), h('a', { class: 'btn', href: '#/code/' + S.id }, 'Upload to a board')))) : null));
  view.scrollTop = old; if (focus && $(focus)) $(focus).focus({ preventScroll: true });
}

// ---- Guide. Sheets that show the assembly step by step, on screen and on paper.
let guided = { key: '', ready: null };
function guideTab() {
  const m = S.data.model, moved = Object.fromEntries(Object.entries(S.data.workspace.moves).map(([k, v]) => [k, v.by])), key = JSON.stringify([S.id, m.parts, m.screws, m.guide, m.wiring, m.title, m.summary, moved, ui.big]);
  if (key === guided.key) return; const old = guided.key ? view.scrollTop : 0, sheets = h('div', { class: 'papers' });
  const wire = (e) => { const i = e.indexOf('.'); return `${partOf(e.slice(0, i)).name}, ${e.slice(i + 1)}`; }, wires = routes().slice().sort((a, b) => a.i - b.i).map((r) => { const w = m.wiring[r.i]; return { from: wire(w.from), to: wire(w.to), wire: w.wire || w.kind, length: cm(r.length), shape: { shape: 'tube', radius: Math.max(1, r.radius || 1), path: r.points.filter((p, i, a) => !i || Math.hypot(...p.map((v, k) => v - a[i - 1][k])) > .5), color: w.kind === 'ground' ? '#333333' : '#bbbbbb' } }; }).filter((w) => w.shape.path.length > 1);
  const print = h('button', { class: 'btn main', id: 'print', disabled: true, onclick: () => window.print() }, 'Preparing…'), note = h('p', { class: 'soft' });
  view.replaceChildren(h('div', { class: 'guide' }, h('div', { class: 'head tools-bar' }, h('div', {}, h('h1', {}, 'Assembly guide'), note), h('div', { class: 'acts' }, h('label', { class: 'tick' }, h('input', { id: 'big', type: 'checkbox', checked: ui.big, onchange: (e) => { ui.big = e.target.checked; guideTab(); } }), 'One step per page'), print)), sheets));
  const g = guidePage(sheets, { h, model: m, shapesOf, moved, wires, big: ui.big }); guided = { key, ready: g.ready }; view.scrollTop = old;
  note.textContent = `${g.steps} steps. ${g.written ? 'Print it, or save it as a PDF from the print window.' : 'This order was worked out automatically and can be wrong, for example close a cover too early. Ask your agent to write the steps before you build.'}`;
  g.ready.then((ok) => { if (ok) { print.disabled = false; print.textContent = 'Print or save as PDF'; } });
}

// ---- routing and live updates
const PAGES = { build: buildPage, parts: partsPage, wiring: wiringPage, cart: cartPage, code: codePage, guide: guideTab, export: exportPage };
function setData(d) {
  const last = S.data && S.data.id === d.id ? S.data : null, hadModel = !!(last && last.model);
  if (!d.model && hadModel) { d.model = last.model; d.cart = last.cart; d.shop = last.shop; d.code = last.code; } // keep the last good model on screen
  if (last && last.model && d.model && JSON.stringify(last.model.parts) !== JSON.stringify(d.model.parts)) ui.undo = [], ui.redo = []; // the agent changed the model, old moves no longer apply
  const simOld = last && last.model && JSON.stringify(last.model.simulate);
  S.data = d; if (d.model) loadScene(d.id, d.model);
  if (ui.sim && d.model && S.page === 'build' && simOld !== JSON.stringify(d.model.simulate)) { if (d.model.simulate) openSim(); else closeSim(); }
  agentBar(); alertBar();
  if (!d.model) return;
  if (!hadModel) return draw();
  if (S.page === 'build') { if (!bench && Bench.has('project:' + d.id)) draw(); else buildParts(); } else if (S.page === 'parts') partsList(); else if (S.page === 'export') exportPage(); else if (S.page === 'code') codePage(); else if (S.page === 'guide') guideTab(); else draw();
}
function draw() {
  if (guided.key) { guided = { key: '', ready: null }; leaveGuide(); } thumbs.forEach((t) => t.destroy()); thumbs = []; if (bench) { bench.destroy(); bench = null; }
  top(); alertBar();
  if (S.page === 'projects') return void projectsPage();
  if (!S.data.model) { view.replaceChildren(h('div', { class: 'page' }, h('p', {}, 'Waiting for a valid model.json.'))); return; }
  PAGES[S.page]();
}
let turn = 0;
async function route() {
  const [, page, id] = location.hash.split('/'), n = ++turn;
  ui.error = '';
  if (!PAGES[page] || !S.projects.some((p) => p.id === id)) { S.page = 'projects'; document.title = 'Vibe Hardware'; draw(); return; }
  if (S.id !== id) Object.assign(ui, { sel: null, point: null, undo: [], redo: [], live: null, sim: null, hidden: new Set(), open: new Set(), full: false, prog: null, file: null });
  const d = await api('GET', 'projects/' + id); if (n !== turn) return;
  S.page = page; S.id = id; S.data = null; view.replaceChildren(); setData(d);
  if (!d.model) draw(); else document.title = d.model.title + ' · Vibe Hardware';
}
async function state() { const s = await api('GET', 'state'); S.projects = s.projects; S.catalog = s.catalog; S.cat = new Map(s.catalog.map((p) => [p.id, p])); S.agent = s.agent; S.printers = s.printers; S.printer = s.printer; S.shop = s.shop; S.countries = s.countries; S.computer = s.computer; }
async function refresh(id) { if (id !== S.id || S.page === 'projects') { if (S.page === 'projects') { await state(); draw(); } return; } const d = await api('GET', 'projects/' + id); if (S.id === id && S.page !== 'projects') setData(d); }

const oops = (e) => { ui.error = e.message; alertBar(); };
await state();
addEventListener('hashchange', () => route().catch(oops));
await route().catch(oops);
const live = new EventSource('/api/events');
live.addEventListener('project', (e) => refresh(JSON.parse(e.data).id).catch(oops));
live.addEventListener('projects', () => state().then(() => { if (S.page === 'projects') draw(); else { top(); buildParts(); } }).catch(oops));
live.addEventListener('printer', (e) => { S.printer = JSON.parse(e.data); if (S.page === 'export') exportPage(); });
live.addEventListener('shop', (e) => { S.shop = JSON.parse(e.data); if (S.page === 'cart' && S.data && S.data.model) cartPage(); });
live.addEventListener('agent', (e) => { S.agent = JSON.parse(e.data); agentBar(); if (S.page === 'cart' && S.data && S.data.model) cartPage(); if (S.page === 'code' && S.data && S.data.model) codePage(); });
live.addEventListener('computer', (e) => { S.computer = JSON.parse(e.data); if (S.page === 'code' && S.data && S.data.model) codePage(); });
live.onerror = () => { S.offline = true; agentBar(); };
live.onopen = () => { if (S.offline) { S.offline = false; state().then(() => { agentBar(); if (S.id) refresh(S.id); }).catch(oops); } };
