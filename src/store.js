// Everything on disk. Each project is a folder:
//   model.json      written by the agent
//   prices.json     written by the agent: real offers for the cart
//   workspace.json  written by this program: notes, moves and cart changes made by the person
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkModel, cartOf } from './model.js';
import { shopOf, COUNTRIES } from './prices.js';
import { routeWires, wireList } from '../web/wires.js';
import { UserError } from './error.js';
import { boardOf, checkCode, checkFiles, readFiles, HOST } from './code.js';

export const PKG = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const catalogFile = JSON.parse(fs.readFileSync(path.join(PKG, 'catalog/parts.json'), 'utf8'));
export const catalog = new Map(catalogFile.parts.map((p) => [p.id, p]));
export const catalogList = catalogFile.parts;

const printerFile = JSON.parse(fs.readFileSync(path.join(PKG, 'catalog/printers.json'), 'utf8'));
export const printers = [printerFile.common, ...printerFile.printers];

export { UserError };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const goodBed = (b) => Array.isArray(b) && b.length === 3 && b.every((v) => typeof v === 'number' && v >= 50 && v <= 2000);
const stat = (f) => { try { const s = fs.statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return ''; } };

export function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

export class Store {
  constructor(root) { this.root = path.resolve(root); }
  dir(id) {
    if (!PROJECT_ID.test(id)) throw new UserError(`"${id}" is not a valid project id. Use lower-case letters, digits and -`);
    return path.join(this.root, id);
  }
  file(id, name) { return path.join(this.dir(id), name); }
  ids() {
    try { return fs.readdirSync(this.root, { withFileTypes: true }).filter((d) => d.isDirectory() && PROJECT_ID.test(d.name) && fs.existsSync(path.join(this.root, d.name, 'model.json'))).map((d) => d.name).sort(); } catch { return []; }
  }
  need(id) { if (!fs.existsSync(this.file(id, 'model.json'))) throw new UserError(`No project "${id}" in ${this.root}`); }

  model(id) {
    this.need(id);
    let model;
    try { model = JSON.parse(fs.readFileSync(this.file(id, 'model.json'), 'utf8')); } catch (e) { return { model: null, errors: [`model.json is not valid JSON: ${e.message}`], warnings: [] }; }
    const { errors, warnings } = checkModel(model, catalog);
    if (!errors.length) { const c = checkCode(model, catalog, (p) => readFiles(this.codeDir(id, p))); warnings.push(...c.errors, ...c.warnings); } // missing code must not hide the model
    return { model: errors.length ? null : model, errors, warnings };
  }
  workspace(id) {
    const blank = { version: 1, notes: [], moves: {}, cart: {}, picks: {}, uploads: {} };
    const f = this.file(id, 'workspace.json');
    if (!fs.existsSync(f)) return blank;
    try { return { ...blank, ...JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch (e) { throw new UserError(`${f} is damaged: ${e.message}`); }
  }
  // Read, change and write under a lock, so the server and the command line never lose each other's changes.
  edit(id, change, file = 'workspace.json') {
    this.need(id);
    const lock = this.file(id, '.lock');
    for (let i = 0; ; i++) {
      try { fs.mkdirSync(lock); break; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        try { if (Date.now() - fs.statSync(lock).mtimeMs > 5000) { fs.rmdirSync(lock); continue; } } catch { continue; }
        if (i > 200) throw new UserError(`${lock} is held by another process`);
        sleep(15);
      }
    }
    try {
      const data = file === 'workspace.json' ? this.workspace(id) : JSON.parse(fs.readFileSync(this.file(id, file), 'utf8'));
      const result = change(data);
      if (result !== false) writeJson(this.file(id, file), data);
      return result;
    } finally { fs.rmdirSync(lock); }
  }
  stamp(id) { return [stat(this.file(id, 'model.json')), stat(this.file(id, 'workspace.json')), stat(this.file(id, 'prices.json')), ...this.codeStamps(this.file(id, 'code'), 0)].join('|'); }
  codeStamps(dir, depth) {
    try { return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => { const f = path.join(dir, d.name); return d.isDirectory() ? depth < 4 ? this.codeStamps(f, depth + 1) : [] : d.isFile() ? [f + stat(f)] : []; }); } catch { return []; }
  }

  // ---- code
  codeDir(id, program) { return path.join(this.dir(id), 'code', program); }
  code(id, model) { return (model.code || []).map((p) => { const part = model.parts.find((x) => x.id === p.board), c = catalog.get(part.catalog); return { ...p, boardName: c ? c.name : part.name, upload: boardOf(p, part, catalog).upload, dir: this.codeDir(id, p.id), files: readFiles(this.codeDir(id, p.id)).files }; }); }
  // What the upload command needs to know about one program.
  job(id, program) {
    const { model, errors } = this.model(id); if (!model) throw new UserError(errors[0]);
    const p = (model.code || []).find((x) => x.id === program); if (!p) throw new UserError(`No program "${program}" in ${id}. Its programs: ${(model.code || []).map((x) => x.id).join(', ') || 'none'}`);
    const part = model.parts.find((x) => x.id === p.board), board = boardOf(p, part, catalog), bad = checkCode({ ...model, code: [p], wiring: [] }, catalog, (x) => readFiles(this.codeDir(id, x))).errors;
    if (bad.length) throw new UserError(bad[0]);
    return { project: id, program: p, board, dir: this.codeDir(id, p.id), host: this.host() };
  }
  settings() { try { return JSON.parse(fs.readFileSync(path.join(this.root, 'settings.json'), 'utf8')); } catch { return {}; } }
  host() { const h = this.settings().host; return HOST.test(h || '') ? h : ''; }
  setHost(host) {
    if (typeof host !== 'string' || (host && !HOST.test(host))) throw new UserError('Write the address as name@address, such as pi@raspberrypi.local');
    fs.mkdirSync(this.root, { recursive: true }); writeJson(path.join(this.root, 'settings.json'), { ...this.settings(), host });
  }
  // ---- shopping: where to deliver is shared by all projects, the offers belong to one
  shop() { const s = this.settings().shop || {}; return Object.hasOwn(COUNTRIES, s.country || '') ? { country: s.country, currency: /^[A-Z]{3}$/.test(s.currency || '') ? s.currency : COUNTRIES[s.country] } : { country: '', currency: '' }; }
  setShop({ country, currency }) {
    if (typeof country !== 'string' || !Object.hasOwn(COUNTRIES, country)) throw new UserError(`Choose the country to deliver to, as a code: ${Object.keys(COUNTRIES).join(', ')}`);
    if (currency !== undefined && !/^[A-Z]{3}$/.test(currency)) throw new UserError('Write the currency as three letters, such as EUR');
    fs.mkdirSync(this.root, { recursive: true }); writeJson(path.join(this.root, 'settings.json'), { ...this.settings(), shop: { country, currency: currency || COUNTRIES[country] } });
  }
  prices(id, rows, workspace) {
    const f = this.file(id, 'prices.json'); if (!fs.existsSync(f)) return null;
    let p; try { p = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return { errors: [`prices.json is not valid JSON: ${e.message}`], warnings: [] }; }
    return shopOf(p, rows, workspace);
  }
  // What to look up, for whom.
  wanted(id) {
    const { model, errors } = this.model(id); if (!model) throw new UserError(errors[0]);
    const w = this.workspace(id), by = Object.fromEntries(Object.entries(w.moves).map(([k, m]) => [k, m.by]));
    return { ...this.shop(), file: this.file(id, 'prices.json'), items: cartOf(model, catalog, w.cart).rows.filter((r) => r.qty > 0).map(({ key, name, spec, use, qty }) => ({ key, name, spec, use, qty })), wire: wireList(routeWires(model, catalog, by)).map((r) => ({ name: r.name, metres: r.buy, pieces: r.pieces })) };
  }
  askPrices(id) { if (!this.shop().country) throw new UserError('Choose the country to deliver to first'); this.edit(id, (w) => { if (w.asked && ['sent', 'working'].includes(w.asked.status)) return false; w.asked = { status: 'sent', at: new Date().toISOString() }; }); }
  cancelPrices(id) { this.edit(id, (w) => { if (!w.asked) return false; delete w.asked; }); }
  pick(id, key, url) { this.edit(id, (w) => { if (url === null) delete w.picks[key]; else w.picks[key] = url; }); }
  setPlan(id, plan) { this.edit(id, (w) => { w.plan = plan; }); }

  askUpload(id, program) { this.job(id, program); this.edit(id, (w) => { const u = w.uploads[program]; if (u && ['sent', 'working'].includes(u.status)) return false; w.uploads[program] = { status: 'sent', at: new Date().toISOString() }; }); }
  cancelUpload(id, program) { this.edit(id, (w) => { if (!Object.hasOwn(w.uploads, program)) return false; delete w.uploads[program]; }); }
  setUpload(id, program, status, more = {}) { this.edit(id, (w) => { w.uploads[program] = { status, at: new Date().toISOString(), ...more }; }); }

  create(id, title) {
    const dir = this.dir(id);
    if (fs.existsSync(dir)) throw new UserError(`${dir} already exists`);
    fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, 'model.json'), { version: 1, title, summary: '', budget: 100, supplies: [], parts: [{ id: 'base', name: 'Base plate', source: 'printed', shapes: [{ shape: 'box', size: [150, 5, 100], at: [0, 2.5, 0], color: '#474d58' }] }], wiring: [] });
    return dir;
  }
  // A free id and title. A second project with the same name gets a number.
  free(title) {
    const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50).replace(/-$/, '') || 'project', titles = new Set(this.ids().map((id) => (this.model(id).model || {}).title));
    for (let n = 1; ; n++) { const id = n > 1 ? `${slug}-${n}` : slug, name = n > 1 ? `${title} ${n}` : title; if (!fs.existsSync(this.dir(id)) && !titles.has(name)) return { id, title: name }; }
  }
  start(title) {
    if (typeof title !== 'string' || !title.trim() || title.length > 80) throw new UserError('A project needs a name of 1 to 80 characters');
    const f = this.free(title.trim()); this.create(f.id, f.title); return f.id;
  }
  // Add a project from a project file or a saved version. The file may come from someone else, so everything in it is checked,
  // and its open notes come in as drafts: an agent only gets what the person here sends.
  add(p) {
    if (!p || p.format !== 'vibe-hardware-project' || p.version !== 1) throw new UserError('This is not a Vibe Hardware project file');
    const { errors } = checkModel(p.model, catalog); if (errors.length) throw new UserError(`The project file has a problem. ${errors[0]}`);
    const w = p.workspace && typeof p.workspace === 'object' ? p.workspace : {}, parts = new Set(p.model.parts.map((x) => x.id)), programs = new Set((p.model.code || []).map((c) => c.id)), code = Array.isArray(p.code) ? p.code : [];
    if (code.some((c, i) => !c || !programs.has(c.id) || code.findIndex((x) => x.id === c.id) !== i || !checkFiles(c.files))) throw new UserError('The project file has code files that cannot be opened');
    const vec = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Math.abs(n) < 1e5), text = (v) => typeof v === 'string' && v.trim() && v.length <= 4000, entries = (v) => v && typeof v === 'object' ? Object.entries(v) : [];
    const notes = (Array.isArray(w.notes) ? w.notes : []).filter((n) => n && text(n.text)).slice(0, 1000).map((n) => ({ id: randomBytes(3).toString('hex'), part: parts.has(n.part) ? n.part : null, point: parts.has(n.part) && vec(n.point) ? n.point : null, text: n.text, status: ['answered', 'done'].includes(n.status) ? n.status : 'draft', createdAt: new Date().toISOString(), ...(typeof n.reply === 'string' ? { reply: n.reply.slice(0, 20000) } : {}) }));
    const moves = Object.fromEntries(entries(w.moves).filter(([k, m]) => parts.has(k) && m && vec(m.by)).map(([k, m]) => [k, { by: m.by, status: 'draft' }]));
    const cart = Object.fromEntries(entries(w.cart).filter(([k, n]) => /^[\w-]{1,80}$/.test(k) && k !== '__proto__' && Number.isInteger(n) && n >= 0 && n < 1000));
    const f = this.free(p.model.title.trim()), tmp = path.join(this.root, `.new-${randomBytes(4).toString('hex')}`);
    try { // built aside and moved in at the end, so a half-written project never shows
      fs.mkdirSync(tmp, { recursive: true });
      for (const c of code) for (const x of c.files) { const to = path.join(tmp, 'code', c.id, x.name); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, x.text); }
      writeJson(path.join(tmp, 'workspace.json'), { version: 1, notes, moves, cart, uploads: {} }); writeJson(path.join(tmp, 'model.json'), { ...p.model, title: f.title });
      fs.renameSync(tmp, this.dir(f.id));
    } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
    return f.id;
  }
  view(id) {
    const { model, errors, warnings } = this.model(id), workspace = this.workspace(id);
    const cart = model ? cartOf(model, catalog, workspace.cart) : null;
    return { id, model, errors, warnings, workspace, cart, shop: cart ? this.prices(id, cart.rows, workspace) : null, code: model ? this.code(id, model) : [] };
  }

  // The person's printer, shared by all projects. Kept in settings.json next to them.
  printer() {
    const s = this.settings().print || {};
    const known = printers.find((p) => p.id === s.printer), own = s.printer === 'custom' && goodBed(s.bed), p = known || (own ? { id: 'custom', name: 'My printer', bed: s.bed } : printers[0]);
    return { id: p.id, name: p.name, bed: p.bed, chosen: !!(known || own), flex: s.flex !== false, cut: s.cut !== false };
  }
  setPrinter({ printer, bed, flex, cut }) {
    if (printer === 'custom' ? !goodBed(bed) : !printers.some((p) => p.id === printer)) throw new UserError('Choose a printer, or give a bed size from 50 to 2000 mm');
    fs.mkdirSync(this.root, { recursive: true }); writeJson(path.join(this.root, 'settings.json'), { ...this.settings(), print: { printer, ...(printer === 'custom' ? { bed } : {}), flex: flex !== false, cut: cut !== false } });
  }

  // ---- the person's side
  addNote(id, { text, part, point }) {
    const note = { id: randomBytes(3).toString('hex'), part: part || null, point: point || null, text, status: 'draft', createdAt: new Date().toISOString() };
    this.edit(id, (w) => { w.notes.push(note); });
    return note;
  }
  removeNote(id, noteId) {
    return this.edit(id, (w) => { const i = w.notes.findIndex((n) => n.id === noteId); if (i < 0) throw new UserError('No such note'); if (!['draft', 'done'].includes(w.notes[i].status)) throw new UserError('The agent already has this note'); w.notes.splice(i, 1); });
  }
  move(id, part, by) {
    this.edit(id, (w) => { if (by.every((v) => v === 0)) delete w.moves[part]; else w.moves[part] = { by, status: 'draft' }; });
  }
  setQty(id, key, qty) { this.edit(id, (w) => { if (qty === null) delete w.cart[key]; else w.cart[key] = qty; }); }
  send(id) {
    return this.edit(id, (w) => {
      let n = 0; const now = new Date().toISOString();
      for (const x of w.notes) if (x.status === 'draft') { x.status = 'sent'; x.sentAt = now; n++; }
      for (const m of Object.values(w.moves)) if (m.status === 'draft') { m.status = 'sent'; n++; }
      return n || false;
    });
  }

  // ---- the agent's side
  // Hand over everything that was sent. Each item is handed over once.
  claim(id) {
    const w0 = this.workspace(id);
    if (![...w0.notes, ...Object.values(w0.moves), ...Object.values(w0.uploads), w0.asked || {}].some((x) => x.status === 'sent')) return null;
    const { model } = this.model(id), parts = new Map((model ? model.parts : []).map((p) => [p.id, p]));
    const out = { project: id, modelFile: this.file(id, 'model.json'), notes: [], moves: [], uploads: [] }, count = () => out.notes.length + out.moves.length + out.uploads.length + (out.prices ? 1 : 0);
    const list = w0.asked && w0.asked.status === 'sent' && model ? this.wanted(id) : null;
    this.edit(id, (w) => {
      for (const n of w.notes) if (n.status === 'sent') {
        n.status = 'working';
        const p = parts.get(n.part), at = (p && p.at) || [0, 0, 0], by = (w.moves[n.part] || {}).by || [0, 0, 0];
        out.notes.push({ id: n.id, part: n.part, partName: p ? p.name : null, point: n.point ? n.point.map((v, i) => Math.round((v + at[i] + by[i]) * 10) / 10) : null, text: n.text });
      }
      for (const [part, m] of Object.entries(w.moves)) if (m.status === 'sent') { m.status = 'working'; out.moves.push({ part, partName: (parts.get(part) || {}).name || null, by: m.by }); }
      for (const [program, u] of Object.entries(w.uploads)) if (u.status === 'sent') { u.status = 'working'; out.uploads.push({ program, run: `upload ${id} ${program}` }); }
      if (list && w.asked && w.asked.status === 'sent') { w.asked.status = 'working'; out.prices = { ...list, run: `prices ${id}` }; }
      return count() || false;
    });
    return count() ? out : null;
  }
  reply(id, noteId, text, done) {
    this.edit(id, (w) => { const n = w.notes.find((x) => x.id === noteId); if (!n) throw new UserError(`No note "${noteId}" in ${id}`); n.reply = text; n.repliedAt = new Date().toISOString(); n.status = done ? 'done' : 'answered'; });
  }
  // Write the person's sent moves into model.json, then clear them.
  applyMoves(id) {
    const { errors } = this.model(id); if (errors.length) throw new UserError(`Fix model.json first: ${errors[0]}`);
    const taken = Object.entries(this.workspace(id).moves).filter(([, m]) => m.status === 'working');
    if (!taken.length) return [];
    this.edit(id, (model) => { for (const [part, m] of taken) { const p = model.parts.find((x) => x.id === part); if (p) p.at = (p.at || [0, 0, 0]).map((v, i) => Math.round((v + m.by[i]) * 100) / 100); } }, 'model.json');
    this.edit(id, (w) => {
      for (const [part, m] of taken) {
        const now = w.moves[part]; if (!now) continue;
        if (now.status === 'working') delete w.moves[part];
        else { now.by = now.by.map((v, i) => Math.round((v - m.by[i]) * 100) / 100); if (now.by.every((v) => v === 0)) delete w.moves[part]; } // moved again meanwhile
      }
    });
    return taken.map(([part, m]) => ({ part, by: m.by }));
  }

  // ---- "is an agent waiting for notes?"
  beat(on) { const f = path.join(this.root, `.agent-${process.pid}`); if (on) fs.writeFileSync(f, ''); else fs.rmSync(f, { force: true }); }
  listening() {
    try { return fs.readdirSync(this.root).filter((f) => f.startsWith('.agent-')).some((f) => { try { return Date.now() - fs.statSync(path.join(this.root, f)).mtimeMs < 6000; } catch { return false; } }); } catch { return false; }
  }
}
