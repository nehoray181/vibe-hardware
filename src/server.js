// Local web server. Listens on this computer only and refuses requests that come from other sites,
// because notes are text that an agent will act on.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { PKG, PROJECT_ID, UserError, catalogList, printers } from './store.js';
import { exportFile } from './export.js';
import { machine } from './code.js';
import { COUNTRIES } from './prices.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
const vec = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Math.abs(n) < 1e5);

export function createServer(store) {
  const clients = new Set();
  const emit = (type, data) => { for (const c of clients) c.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); };
  const agent = () => ({ listening: store.listening() });
  let stamps = new Map(), last = '', plugged = '';
  const computer = () => ({ ...machine(), host: store.host() });
  const look = (first) => {
    const now = new Map(store.ids().map((id) => [id, store.stamp(id)]));
    if (!first) {
      for (const [id, s] of now) if (stamps.get(id) !== s) emit('project', { id });
      if ([...now.keys()].join() !== [...stamps.keys()].join()) emit('projects', {});
      const a = JSON.stringify(agent()); if (a !== last) { last = a; emit('agent', agent()); }
      const c = JSON.stringify(computer()); if (c !== plugged) { plugged = c; emit('computer', computer()); }
    }
    stamps = now;
  };
  look(true);
  const timer = setInterval(() => { try { look(); } catch { /* a file is mid-write; the next look sees it */ } }, 300);

  const list = () => store.ids().map((id) => { const { model, errors } = store.model(id), w = store.workspace(id); return { id, title: model ? model.title : id, summary: model ? model.summary || '' : '', parts: model ? model.parts.length : 0, open: w.notes.filter((n) => n.status !== 'done').length, broken: errors.length > 0 }; });

  async function body(req, most = 1e5) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw Object.assign(new UserError('Send JSON'), { status: 415 });
    let s = ''; req.setEncoding('utf8');
    for await (const c of req) { s += c; if (s.length > most) throw Object.assign(new UserError('Too large'), { status: 413 }); }
    try { const v = JSON.parse(s || '{}'); if (v && typeof v === 'object') return v; } catch { /* below */ }
    throw new UserError('Not valid JSON');
  }

  async function api(req, res, parts) {
    const json = (v, status = 200) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)); };
    const [a, id, what, key] = parts, m = req.method;
    if (m === 'GET' && a === 'state') return json({ projects: list(), catalog: catalogList, printers, printer: store.printer(), shop: store.shop(), countries: Object.keys(COUNTRIES), agent: agent(), computer: computer() });
    if (m === 'PUT' && a === 'host') { store.setHost((await body(req)).host); emit('computer', computer()); return json(computer()); }
    if (m === 'PUT' && a === 'printer') { store.setPrinter(await body(req)); emit('printer', store.printer()); return json(store.printer()); }
    if (m === 'PUT' && a === 'shop') { store.setShop(await body(req)); emit('shop', store.shop()); return json(store.shop()); }
    if (m === 'GET' && a === 'events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 1000\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    if (m === 'POST' && a === 'projects' && !id) { const b = await body(req, 2e7); return json({ id: b.project ? store.add(b.project) : store.start(b.title) }, 201); }
    if (a !== 'projects' || !PROJECT_ID.test(id || '') || !store.ids().includes(id)) return json({ error: 'Not found' }, 404);
    if (m === 'GET' && !what) return json(store.view(id));
    if (m === 'GET' && what === 'export') {
      const v = store.view(id); if (!v.model) throw new UserError('Fix model.json first');
      const f = exportFile(v, store.printer(), key); if (!f) return json({ error: 'Not found' }, 404);
      res.writeHead(200, { 'content-type': f.type, 'cache-control': 'no-store', 'content-disposition': `attachment; filename="${id}-${key}"` }); res.end(f.body); return;
    }
    if (m === 'GET') return json({ error: 'Not found' }, 404);
    const b = await body(req);
    const { model } = store.model(id), known = (p) => model && model.parts.some((x) => x.id === p);
    if (m === 'POST' && what === 'notes') {
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (!text || text.length > 4000) throw new UserError('A note needs 1 to 4000 characters');
      if (b.part && !known(b.part)) throw new UserError('No such part');
      if (b.point && !vec(b.point)) throw new UserError('Bad point');
      store.addNote(id, { text, part: b.part, point: b.point });
    } else if (m === 'DELETE' && what === 'notes') store.removeNote(id, key);
    else if (m === 'PUT' && what === 'moves') { if (!known(b.part) || !vec(b.by)) throw new UserError('Bad move'); store.move(id, b.part, b.by); }
    else if (m === 'PUT' && what === 'cart') {
      if (typeof b.key !== 'string' || !/^[\w-]{1,80}$/.test(b.key) || b.key === '__proto__' || !(b.qty === null || (Number.isInteger(b.qty) && b.qty >= 0 && b.qty < 1000))) throw new UserError('Bad amount');
      store.setQty(id, b.key, b.qty);
    } else if (m === 'PUT' && what === 'picks') {
      const v = store.view(id), offers = v.shop && v.shop.offers && Object.hasOwn(v.shop.offers, b.key) ? v.shop.offers[b.key] : [];
      if (typeof b.key !== 'string' || !(b.url === null ? offers.length : offers.some((o) => o.url === b.url))) throw new UserError('No such offer');
      store.pick(id, b.key, b.url);
    } else if (m === 'PUT' && what === 'plan') { if (!['cheapest', 'local'].includes(b.plan)) throw new UserError('No such plan'); store.setPlan(id, b.plan); }
    else if (m === 'POST' && what === 'prices') store.askPrices(id);
    else if (m === 'DELETE' && what === 'prices') store.cancelPrices(id);
    else if (m === 'POST' && what === 'uploads') { if (typeof b.program !== 'string') throw new UserError('Which program?'); store.askUpload(id, b.program); }
    else if (m === 'DELETE' && what === 'uploads') store.cancelUpload(id, key);
    else if (m === 'POST' && what === 'send') store.send(id);
    else return json({ error: 'Not found' }, 404);
    stamps.set(id, ''); // tell every open page
    return json(store.view(id));
  }

  const server = http.createServer(async (req, res) => {
    const port = server.address().port, hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
    const fail = (status, error) => { if (res.headersSent) { res.end(); return; } res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error })); };
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
    const origin = req.headers.origin, site = req.headers['sec-fetch-site'];
    if (!hosts.includes(req.headers.host)) return fail(403, 'Open this on localhost');
    if (origin && !hosts.some((h) => origin === `http://${h}`)) return fail(403, 'Requests from other sites are refused');
    let pathname; try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return fail(400, 'Bad address'); }
    try {
      if (pathname.startsWith('/api/')) {
        if (site && !['same-origin', 'none'].includes(site)) return fail(403, 'Requests from other sites are refused');
        return await api(req, res, pathname.slice(5).split('/'));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Not allowed');
      const web = path.join(PKG, 'web'), file = path.join(web, pathname === '/' ? 'index.html' : pathname);
      if (!file.startsWith(web + path.sep) || !TYPES[path.extname(file)] || !fs.existsSync(file)) return fail(404, 'Not found');
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-cache', 'content-security-policy': CSP });
      res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(file));
    } catch (e) { fail(e.status || (e instanceof UserError ? 400 : 500), e instanceof UserError ? e.message : 'Something went wrong'); if (!(e instanceof UserError)) console.error(e); }
  });
  server.on('close', () => clearInterval(timer));
  server.stop = () => { for (const c of clients) c.end(); server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  return server;
}
