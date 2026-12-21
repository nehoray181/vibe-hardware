// Everything on disk. Each project is a folder:
//   model.json      written by the agent
//   workspace.json  written by this program: notes, moves and cart changes made by the person
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkModel, cartOf } from './model.js';
import { UserError } from './error.js';
import { boardOf, checkCode, readFiles, HOST } from './code.js';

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
    const blank = { version: 1, notes: [], moves: {}, cart: {}, uploads: {} };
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
  stamp(id) { return [stat(this.file(id, 'model.json')), stat(this.file(id, 'workspace.json')), ...this.codeStamps(this.file(id, 'code'), 0)].join('|'); }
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
  view(id) {
    const { model, errors, warnings } = this.model(id), workspace = this.workspace(id);
    return { id, model, errors, warnings, workspace, cart: model ? cartOf(model, catalog, workspace.cart) : null, code: model ? this.code(id, model) : [] };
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
    if (![...w0.notes, ...Object.values(w0.moves), ...Object.values(w0.uploads)].some((x) => x.status === 'sent')) return null;
    const { model } = this.model(id), parts = new Map((model ? model.parts : []).map((p) => [p.id, p]));
    const out = { project: id, modelFile: this.file(id, 'model.json'), notes: [], moves: [], uploads: [] }, count = () => out.notes.length + out.moves.length + out.uploads.length;
    this.edit(id, (w) => {
      for (const n of w.notes) if (n.status === 'sent') {
        n.status = 'working';
        const p = parts.get(n.part), at = (p && p.at) || [0, 0, 0], by = (w.moves[n.part] || {}).by || [0, 0, 0];
        out.notes.push({ id: n.id, part: n.part, partName: p ? p.name : null, point: n.point ? n.point.map((v, i) => Math.round((v + at[i] + by[i]) * 10) / 10) : null, text: n.text });
      }
      for (const [part, m] of Object.entries(w.moves)) if (m.status === 'sent') { m.status = 'working'; out.moves.push({ part, partName: (parts.get(part) || {}).name || null, by: m.by }); }
      for (const [program, u] of Object.entries(w.uploads)) if (u.status === 'sent') { u.status = 'working'; out.uploads.push({ program, run: `upload ${id} ${program}` }); }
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
