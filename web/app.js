import { Bench } from '/bench3d.js';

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
const ZERO = [0, 0, 0], SHADOW = '#d3d7dd';
const WIRE = (w) => w.kind === 'ground' ? '#1c1f24' : w.kind === 'signal' ? '#1f5fe0' : (w.volts || 0) > 6 ? '#c9331a' : '#b86400';

const S = { projects: [], catalog: [], cat: new Map(), agent: { listening: false }, data: null, page: '', id: null, offline: false };
const ui = { tool: 'turn', sel: null, point: null, exploded: false, cables: false, undo: [], live: null, cost: { lo: 0, hi: 100 }, type: 'All', q: '', buyer: 'Duet', copied: false, error: '' };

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

const shapesOf = (p) => p.shapes || S.cat.get(p.catalog).shapes;
const loaded = new Map();
function loadScene(id, model) {
  const key = JSON.stringify(model.parts);
  if (!model.parts.length || loaded.get(id) === key) return;
  Bench.load('project:' + id, model.parts.map((p) => ({ id: p.id, at: p.at, rotate: p.rotate, shapes: shapesOf(p) })));
  loaded.set(id, key);
}
let thumbs = [];
function thumb(scene, label, opts = {}) {
  const c = h('canvas', { role: 'img', 'aria-label': label });
  requestAnimationFrame(() => { if (c.isConnected && Bench.has(scene)) thumbs.push(Bench.view(c, { model: scene, shadow: SHADOW, yaw: 38, pitch: opts.pitch ?? 28 })); });
  return c;
}

// ---- frame
function top() {
  const id = S.id || (S.projects[0] || {}).id;
  $('nav').replaceChildren(...[['projects', 'Projects'], ['build', 'Build', 1], ['parts', 'Parts', 1], ['wiring', 'Wiring', 1], ['cart', 'Cart', 1]].filter((t) => !t[2] || id)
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
const offsets = () => { const o = {}; for (const [k, m] of Object.entries(moves())) o[k] = m.by.map((v) => v / 10); return ui.live ? { ...o, ...ui.live } : o; };
const select = (id, point = null) => { ui.sel = id; ui.point = point; buildParts(); };

function buildPage() {
  const m = S.data.model;
  const canvas = h('canvas', { id: 'stage', role: 'img', 'aria-label': `3D model of ${m.title}. Drag to orbit, scroll to zoom, click a part to select it.` });
  view.replaceChildren(h('div', { class: 'build' },
    h('aside', { class: 'tree', 'aria-label': 'Parts' }, h('label', { for: 'project' }, 'Project'), h('select', { id: 'project', onchange: (e) => { location.hash = '#/build/' + e.target.value; } }), h('div', { id: 'tree' })),
    h('section', { class: 'stage', id: 'stagebox', 'aria-label': '3D model' }, canvas, h('div', { id: 'pins' }), h('div', { class: 'bars', id: 'bars' }), h('div', { class: 'status' }, h('span', { id: 'hint' }), h('span', { id: 'facts' }))),
    h('aside', { class: 'side', 'aria-label': 'Properties and notes' }, h('section', { class: 'props', id: 'props' }),
      h('section', { class: 'notes' }, h('h2', {}, 'Notes for the agent'), h('div', { id: 'notes' }),
        h('form', { class: 'new', onsubmit: addNote }, h('label', { for: 'text', id: 'notelabel' }), h('textarea', { id: 'text', rows: 3, maxlength: 4000, placeholder: 'Describe the change', onkeydown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) addNote(e); } }),
          h('div', { class: 'pair' }, h('button', { class: 'btn', type: 'submit' }, 'Add note'), h('button', { class: 'btn main', type: 'button', id: 'send', onclick: () => change('POST', 'send') })))))));
  if (!Bench.has('project:' + S.id)) { buildParts(); return; }
  bench = Bench.view(canvas, {
    model: 'project:' + S.id, shadow: SHADOW, grid: '#dcdfe5', yaw: 34, pitch: 22, fit: 1,
    tool: () => ui.tool, selected: () => ui.sel, offsets,
    cables: () => ui.cables ? (S.data.model.wiring || []).map((w) => ({ from: w.from.split('.')[0], to: w.to.split('.')[0], color: WIRE(w), thick: w.kind !== 'signal' })) : [],
    onPick: (hit) => {
      if (!hit) return select(null);
      const at = partOf(hit.id).at || ZERO;
      select(hit.id, ui.tool === 'note' ? hit.p.map((v, i) => Math.round((v * 10 - at[i]) * 10) / 10) : null); // kept relative to the part
      if (ui.tool === 'note') $('text').focus({ preventScroll: true });
    },
    onMove: (id, v, done) => {
      ui.live = { [id]: v };
      if (!done) { const p = $('props'); p.querySelectorAll('input').forEach((x, i) => { x.value = Math.round(v[i] * 10); }); return; }
      setMove(id, v.map((n) => Math.round(n * 10))).then(() => { ui.live = null; buildParts(); });
    },
    onDrawn: placePins,
  });
  buildParts();
}
async function setMove(part, by, undoing) {
  const from = moveOf(part).slice(); if (from.every((v, i) => v === by[i])) return;
  if (await change('PUT', 'moves', { part, by }) && !undoing) { ui.undo.push({ part, by: from }); buildParts(); }
}
async function addNote(e) {
  e.preventDefault(); const t = $('text'), text = t.value.trim(); if (!text) { t.focus(); return; }
  if (await change('POST', 'notes', { text, part: ui.sel, point: ui.point })) { t.value = ''; ui.point = null; }
}
const STATUS = { draft: 'Not sent', sent: 'Waiting for agent', working: 'Agent is on it', answered: 'Answered', done: 'Done' };
const noteName = (n) => !n.part ? 'Whole project' : (partOf(n.part) || { name: 'Removed part' }).name;

function buildParts() {
  if (S.page !== 'build' || !$('tree') || !S.data.model) return;
  const m = S.data.model, w = S.data.workspace; if (ui.sel && !partOf(ui.sel)) ui.sel = null;
  const focus = document.activeElement && document.activeElement.id, sel = ui.sel && partOf(ui.sel), notes = w.notes;
  $('project').replaceChildren(...S.projects.map((p) => h('option', { value: p.id }, p.title))); $('project').value = S.id;
  const open = new Set(notes.filter((n) => n.status !== 'done').map((n) => n.part));
  $('tree').replaceChildren(...[['printed', 'Printed parts'], ['bought', 'Bought parts'], ['supply', 'Supplies'], ['owned', 'Already yours']].map(([k, name]) => [name, m.parts.filter((p) => p.source === k)]).filter((g) => g[1].length)
    .map(([name, list]) => h('section', {}, h('h2', {}, name), list.map((p) => h('button', { class: 'row', id: 'p-' + p.id, 'aria-pressed': String(p.id === ui.sel), onclick: () => select(p.id) }, h('span', {}, p.name), h('em', {}, open.has(p.id) ? 'Note' : w.moves[p.id] ? 'Moved' : ''))))));

  const btn = (id, name, on, fn, off) => h('button', { id, 'aria-pressed': on === null ? null : String(on), disabled: off, onclick: fn }, name);
  const cam = (n, y, p) => btn('cam-' + n, n, null, () => { bench.yaw = y; bench.pitch = p; bench.zoom = 1; bench.draw(); }, !bench);
  $('bars').replaceChildren(
    h('div', { class: 'bar', role: 'group', 'aria-label': 'Tool' }, [['turn', 'Orbit'], ['move', 'Move'], ['note', 'Note']].map(([k, n]) => btn('tool-' + k, n, ui.tool === k, () => { ui.tool = k; buildParts(); }))),
    h('div', { class: 'bar', role: 'group', 'aria-label': 'Actions' }, btn('explode', 'Exploded view', ui.exploded, () => { ui.exploded = !ui.exploded; buildParts(); }), (m.wiring || []).length ? btn('cables', 'Cables', ui.cables, () => { ui.cables = !ui.cables; buildParts(); }) : null,
      btn('undo', 'Undo move', null, () => { const u = ui.undo.pop(); if (u && partOf(u.part)) setMove(u.part, u.by, true); buildParts(); }, !ui.undo.length), m.simulate && bench ? btn('sim', m.simulate.label || 'Simulate', null, () => bench.fire(m.simulate)) : null),
    h('div', { class: 'bar', role: 'group', 'aria-label': 'Camera' }, cam('Iso', 34, 22), cam('Front', 90, 0), cam('Side', 0, 0), cam('Top', 0, 85)));
  $('stagebox').className = 'stage ' + ui.tool;
  $('hint').textContent = { turn: 'Drag to orbit. Scroll to zoom. Click a part to select it.', move: sel ? `Drag an axis handle to move the ${sel.name}, or type a value.` : 'Click a part, then drag its handles.', note: ui.point ? 'Spot marked. Write your note on the right.' : 'Click the exact spot you want to talk about.' }[ui.tool];
  $('facts').textContent = bench ? Bench.size('project:' + S.id).join(' × ') + ' mm, grid 50 mm' : '';

  const by = sel ? moveOf(sel.id) : ZERO, c = sel && S.cat.get(sel.catalog);
  $('props').replaceChildren(h('h2', {}, sel ? sel.name : m.title), h('p', { class: 'small soft' }, sel ? ({ printed: '3D printed', bought: c ? `${c.name}. ${c.spec}` : 'Bought part', owned: 'Already yours', supply: 'Supply' }[sel.source]) : m.summary || 'Select a part to see its size and position.'),
    ...(sel && bench ? [h('div', { class: 'grid' }, h('span', { class: 'soft' }, 'Move, mm'), ['X', 'Y', 'Z'].map((n, i) => h('label', { class: 'axis' }, h('b', { class: n.toLowerCase() }, n), h('input', { id: 'move-' + n, type: 'number', step: 5, value: by[i], 'aria-label': `Move along ${n} in millimetres`, onchange: (e) => { const v = moveOf(sel.id).slice(); v[i] = Math.max(-99999, Math.min(99999, +e.target.value || 0)); setMove(sel.id, v); } }))),
      h('span', { class: 'soft' }, 'Size, mm'), bench.size(sel.id).map((v) => h('span', { class: 'val' }, v)))] : []));

  $('notes').replaceChildren(...notes.map((n, i) => h('article', { class: 'note', id: 'note-' + n.id }, h('span', { class: 'pin' + (n.status === 'done' ? ' done' : '') }, i + 1), h('div', {}, h('header', {}, h('span', {}, noteName(n)), h('span', {}, STATUS[n.status])), h('p', {}, n.text), n.reply ? h('div', { class: 'reply' }, h('b', {}, 'Agent: '), n.reply) : null,
    ['draft', 'done'].includes(n.status) ? h('button', { class: 'link', onclick: () => change('DELETE', 'notes/' + n.id) }, n.status === 'draft' ? 'Delete' : 'Clear') : null))));
  if (!notes.length) $('notes').append(h('p', { class: 'small soft' }, 'Nothing yet. Pick the Note tool and click the model.'));
  $('pins').replaceChildren(...notes.map((n, i) => n.part && partOf(n.part) && bench ? h('button', { class: 'pin' + (n.status === 'done' ? ' done' : ''), 'data-i': i, 'aria-label': `Note ${i + 1} on ${noteName(n)}`, onclick: () => { select(n.part); $('note-' + n.id).scrollIntoView({ block: 'nearest' }); } }, i + 1) : null).filter(Boolean));
  $('notelabel').textContent = sel ? `New note on ${sel.name}${ui.point ? ', at the marked spot' : ''}` : 'New note on the whole project';
  const nn = notes.filter((n) => n.status === 'draft').length, nm = Object.values(w.moves).filter((x) => x.status === 'draft').length, say = [nn && `${nn} ${nn === 1 ? 'note' : 'notes'}`, nm && `${nm} ${nm === 1 ? 'move' : 'moves'}`].filter(Boolean).join(', ');
  $('send').textContent = say ? 'Send ' + say : 'Nothing to send'; $('send').disabled = !say;
  if (focus && document.activeElement.id !== focus && $(focus)) $(focus).focus({ preventScroll: true });
  if (bench) { bench.explode = ui.exploded ? .8 : 0; bench.draw(); }
}
function placePins(b) {
  for (const el of $('pins') ? $('pins').children : []) {
    const n = S.data.workspace.notes[el.dataset.i], p = n && partOf(n.part); if (!p) continue;
    const at = p.at || ZERO, q = b.project(b.partPoint(n.part, n.point && n.point.map((v, i) => (v + at[i]) / 10)));
    el.style.transform = `translate(${q[0]}px, ${q[1]}px)`;
  }
}

// ---- Projects
async function projectsPage() {
  const grid = h('div', { class: 'cards' });
  view.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Projects'), h('p', {}, 'Describe a device to your agent. It models it, selects parts, plans the wiring and prepares the shopping list.'))), grid,
    h('section', { class: 'setup' }, h('h2', {}, 'Work with your agent'), h('p', { class: 'soft' }, 'Run init once in your project folder. It adds a skill your agent can read. Then say what you want:'), h('code', {}, 'Build a ball launcher for my dog, under $150. Use Vibe Hardware.'), h('p', { class: 'soft' }, 'The agent waits for your notes in the background. Press Send in the Build tab and it gets them.'))));
  if (!S.projects.length) { grid.replaceWith(h('p', {}, 'No projects here yet. Ask your agent to start one.')); return; }
  await Promise.all(S.projects.map(async (p) => { try { const d = await api('GET', 'projects/' + p.id); if (d.model) loadScene(p.id, d.model); } catch { /* card still shows */ } }));
  if (S.page !== 'projects') return;
  grid.append(...S.projects.map((p) => h('a', { class: 'card big', href: '#/build/' + p.id }, thumb('project:' + p.id, '3D model of ' + p.title, { pitch: 20 }), h('div', {}, h('h2', {}, p.title), h('p', {}, p.broken ? 'model.json has a problem. Open it to see what.' : p.summary), h('span', { class: 'small soft' }, `${p.parts} parts` + (p.open ? `, ${p.open} open ${p.open === 1 ? 'note' : 'notes'}` : ''))))));
}

// ---- Parts
function partsPage() {
  view.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Parts catalog'), h('p', {}, 'Each part has a simple 3D model at about true size. Prices are samples, not live quotes.'))),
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
    return h('article', { class: 'card' }, thumb('part:' + p.id, '3D model of ' + p.name), h('div', {}, h('div', { class: 'between' }, h('h3', {}, p.name), h('span', {}, money(p.price))), h('p', { class: 'soft' }, p.spec),
      h('button', { class: 'btn' + (is ? ' on' : ''), disabled: is || wait || !m, onclick: () => change('POST', 'notes', { text }) }, is ? 'In the build' : wait ? 'Added to your notes' : 'Ask agent to add it')));
  }));
  if (!list.length) $('list').append(h('p', {}, 'No part matches. Widen the price range or clear the search.'));
}

// ---- Wiring
function wiringPage() {
  const m = S.data.model, wires = m.wiring || [], warn = S.data.warnings.filter((w) => w.startsWith('wiring'));
  const end = (s) => { const i = s.indexOf('.'); return `${partOf(s.slice(0, i)).name}, ${s.slice(i + 1)}`; };
  view.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, m.title + ' wiring'), h('p', {}, 'Planned by the agent. Check it against the datasheets before you connect power.')), wires.length ? h('button', { class: 'btn', onclick: () => { ui.cables = true; location.hash = '#/build/' + S.id; } }, 'Show cables on the model') : null),
    warn.length ? h('div', { class: 'warn' }, h('b', {}, 'Voltage check found ' + (warn.length === 1 ? 'a problem' : warn.length + ' problems')), h('ul', {}, warn.map((w) => h('li', {}, w)))) : null,
    wires.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['From', 'To', 'Carries', 'Wire'].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, wires.map((w) => { const dot = h('span', { class: 'dot' }); dot.style.background = WIRE(w); return h('tr', {}, h('th', { scope: 'row' }, dot, end(w.from)), h('td', {}, end(w.to)), h('td', {}, w.kind === 'power' ? (w.volts ? w.volts + ' V' : 'Power') : w.kind === 'ground' ? 'Ground' : 'Signal'), h('td', {}, w.wire || '')); })))) : h('p', {}, 'No wiring yet. Ask your agent to plan it.')));
}

// ---- Cart
function buyMessage() {
  const c = S.data.cart, m = S.data.model, rows = c.rows.filter((r) => r.qty > 0);
  return `Hi${ui.buyer === 'Other' ? '' : ' ' + ui.buyer}, please buy these parts for my ${m.title}:\n\n` + rows.map((r) => `${r.qty} × ${r.name}${r.spec ? ` (${r.spec})` : ''}${r.price !== null ? `, about ${money(r.price)} each` : ''}${r.url ? `\n  ${r.url}` : ''}`).join('\n') +
    `\n\n${m.budget ? `Spend at most ${money(m.budget)} including shipping. ` : ''}If a part is out of stock, suggest one with the same specs. Show me the final order and wait for my yes before you pay.`;
}
function cartPage() {
  const c = S.data.cart, m = S.data.model, over = m.budget && c.total > m.budget, old = view.scrollTop;
  const bar = h('i', { class: over ? 'over' : '' }); if (m.budget) bar.style.width = Math.min(100, c.total / m.budget * 100) + '%';
  const step = (r, d) => h('button', { id: `q${d}-${r.key}`, 'aria-label': `${d > 0 ? 'One more' : 'One less'} ${r.name}`, disabled: r.qty + d < 0, onclick: () => change('PUT', 'cart', { key: r.key, qty: r.qty + d === r.needed ? null : r.qty + d }) }, d > 0 ? '+' : '−');
  const focus = document.activeElement && document.activeElement.id;
  view.replaceChildren(h('div', { class: 'cart' }, h('section', {}, h('div', { class: 'head' }, h('div', {}, h('h1', {}, m.title + ' cart'), h('p', {}, 'Built from the parts in the model. Sample prices, shipping not included.')), m.budget ? h('div', { class: 'meter' }, h('span', { class: 'between' }, h('span', {}, `${money(c.total)} of ${money(m.budget)}`), h('span', {}, over ? `${money(c.total - m.budget)} over` : `${money(m.budget - c.total)} left`)), h('div', {}, bar)) : null),
    c.unpriced ? h('p', { class: 'warn' }, `${c.unpriced} ${c.unpriced === 1 ? 'part has' : 'parts have'} no price, so the total is too low.`) : null,
    h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Part', 'Used for', 'Amount'].map((t) => h('th', { scope: 'col' }, t)), h('th', { scope: 'col', class: 'end' }, 'Price'))), h('tbody', {}, c.rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.url ? h('a', { href: r.url, target: '_blank', rel: 'noreferrer' }, r.name) : r.name), h('td', { class: 'soft' }, r.use), h('td', {}, h('div', { class: 'qty' }, step(r, -1), h('span', {}, r.qty), step(r, 1))), h('td', { class: 'end' }, r.price === null ? 'No price' : money(r.price * r.qty))))), h('tfoot', {}, h('tr', {}, h('th', { scope: 'row', colspan: 3 }, 'Total'), h('th', { class: 'end' }, money(c.total))))))),
    h('aside', {}, h('h2', {}, 'Hand off to a personal agent'), h('p', { class: 'soft' }, 'Choose the agent, then send it this message.'),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Personal agent' }, ['Duet', 'GrokBot', 'Muse', 'Dot', 'Other'].map((n) => h('button', { class: 'chip', id: 'buyer-' + n, 'aria-pressed': String(ui.buyer === n), onclick: () => { ui.buyer = n; ui.copied = false; cartPage(); } }, n))),
      h('div', { class: 'msg', id: 'msg' }, buyMessage()), h('button', { class: 'btn main wide', id: 'copy', onclick: async (e) => { try { await navigator.clipboard.writeText(buyMessage()); e.target.textContent = 'Copied'; } catch { getSelection().selectAllChildren($('msg')); e.target.textContent = 'Selected. Press copy'; } } }, 'Copy message'))));
  view.scrollTop = old; if (focus && $(focus)) $(focus).focus({ preventScroll: true });
}

// ---- routing and live updates
const PAGES = { build: buildPage, parts: partsPage, wiring: wiringPage, cart: cartPage };
function setData(d) {
  const last = S.data && S.data.id === d.id ? S.data : null, hadModel = !!(last && last.model);
  if (!d.model && hadModel) { d.model = last.model; d.cart = last.cart; } // keep the last good model on screen
  if (last && last.model && d.model && JSON.stringify(last.model.parts) !== JSON.stringify(d.model.parts)) ui.undo = []; // the agent changed the model, old moves no longer apply
  S.data = d; if (d.model) loadScene(d.id, d.model);
  agentBar(); alertBar();
  if (!d.model) return;
  if (!hadModel) return draw();
  if (S.page === 'build') { if (!bench && Bench.has('project:' + d.id)) draw(); else buildParts(); } else if (S.page === 'parts') partsList(); else draw();
}
function draw() {
  thumbs.forEach((t) => t.destroy()); thumbs = []; if (bench) { bench.destroy(); bench = null; }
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
  if (S.id !== id) Object.assign(ui, { sel: null, point: null, undo: [], live: null });
  const d = await api('GET', 'projects/' + id); if (n !== turn) return;
  S.page = page; S.id = id; S.data = null; view.replaceChildren(); setData(d);
  if (!d.model) draw(); else document.title = d.model.title + ' · Vibe Hardware';
}
async function state() { const s = await api('GET', 'state'); S.projects = s.projects; S.catalog = s.catalog; S.cat = new Map(s.catalog.map((p) => [p.id, p])); S.agent = s.agent; }
async function refresh(id) { if (id !== S.id || S.page === 'projects') { if (S.page === 'projects') { await state(); draw(); } return; } const d = await api('GET', 'projects/' + id); if (S.id === id && S.page !== 'projects') setData(d); }

const oops = (e) => { ui.error = e.message; alertBar(); };
await state();
addEventListener('hashchange', () => route().catch(oops));
await route().catch(oops);
const live = new EventSource('/api/events');
live.addEventListener('project', (e) => refresh(JSON.parse(e.data).id).catch(oops));
live.addEventListener('projects', () => state().then(() => { if (S.page === 'projects') draw(); else { top(); buildParts(); } }).catch(oops));
live.addEventListener('agent', (e) => { S.agent = JSON.parse(e.data); agentBar(); });
live.onerror = () => { S.offline = true; agentBar(); };
live.onopen = () => { if (S.offline) { S.offline = false; state().then(() => { agentBar(); if (S.id) refresh(S.id); }).catch(oops); } };
