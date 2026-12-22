// The files a person takes out of the workspace: the shopping list, the wiring list and the print files.
import { plan, filament } from '../web/print.js';
import { routeWires, wireList } from '../web/wires.js';
import { screwList } from '../web/screws.js';
import { catalog } from './store.js';

// ---- a zip without compression, which is also what a 3MF file is
const TABLE = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (b) => { let c = ~0; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
export function zip(files) { // [[name, text or Buffer]]
  const out = [], list = []; let at = 0;
  for (const [name, data] of files) {
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data), n = Buffer.from(name), h = Buffer.alloc(30), d = Buffer.alloc(46), sum = crc(body);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0x5821, 12); h.writeUInt32LE(sum, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(body.length, 22); h.writeUInt16LE(n.length, 26);
    d.writeUInt32LE(0x02014b50); d.writeUInt16LE(20, 4); h.copy(d, 6, 4, 30); d.writeUInt32LE(at, 42);
    out.push(h, n, body); list.push(d, n); at += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...out, dir, end]);
}

// ---- meshes
export function stl(shells) {
  const tris = shells.flat(), b = Buffer.alloc(84 + tris.length * 50); b.write('Vibe Hardware, millimetres'); b.writeUInt32LE(tris.length, 80);
  tris.forEach(([p, q, r], i) => {
    const u = q.map((v, k) => v - p[k]), w = r.map((v, k) => v - p[k]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1;
    [...n.map((v) => v / l), ...p, ...q, ...r].forEach((v, k) => b.writeFloatLE(v, 84 + i * 50 + k * 4));
  });
  return b;
}
const xml = (s) => String(s).replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u001f]/g, ' ');
export function threemf(items, title) { // one named object per piece
  const objects = items.map((it, i) => {
    const pts = [], tris = it.shells.flatMap((s) => { const own = new Map(); return s.map((t) => t.map((p) => { if (!own.has(p)) { own.set(p, pts.length); pts.push(p); } return own.get(p); })); });
    return `<object id="${i + 1}" type="model" name="${xml(it.name)}"><mesh><vertices>${pts.map((p) => `<vertex x="${+p[0].toFixed(5)}" y="${+p[1].toFixed(5)}" z="${+p[2].toFixed(5)}"/>`).join('')}</vertices><triangles>${tris.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles></mesh></object>`;
  }).join('');
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'],
    ['3D/3dmodel.model', `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${xml(title)}</metadata><metadata name="Application">Vibe Hardware</metadata><resources>${objects}</resources><build>${items.map((_, i) => `<item objectid="${i + 1}"/>`).join('')}</build></model>`],
  ]);
}

// ---- lists. A text that starts like a formula gets a quote, so a spreadsheet does not run it.
const cell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const csv = (rows) => '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
const routes = (v) => routeWires(v.model, catalog, Object.fromEntries(Object.entries(v.workspace.moves).map(([k, m]) => [k, m.by])));

const screwRows = (v) => screwList(v.model).filter((r) => !r.included);
export function shoppingCsv(v, prints) {
  const missing = prints ? filament(v.model, prints.grams).filter((f) => !f.listed) : [];
  const s = v.shop && !v.shop.errors.length ? v.shop : null, found = new Map(s ? s.basket.stores.flatMap((o) => o.lines.map((l) => [l.key, { ...l, from: o.name }])) : []);
  const price = (r) => { const l = found.get(r.key); return l ? [l.goods, s.currency, `Checked ${s.checked}${l.seen === 'search' ? ', search result only' : ''}`, l.from, l.packs, l.title, l.url] : [r.price === null ? null : Math.round(r.price * r.qty * 100) / 100, r.price === null ? null : 'USD', r.price === null ? null : 'Rough estimate', null, null, null, r.url]; };
  return csv([['Item', 'Details', 'Used for', 'Amount', 'Unit', 'Price', 'Currency', 'Price is', 'Store', 'Order', 'Product', 'Link'],
    ...v.cart.rows.filter((r) => r.qty > 0).map((r) => [r.name, r.spec, r.use, r.qty, 'pcs', ...price(r)]),
    ...(s ? s.basket.stores.flatMap((o) => [[`Delivery, ${o.name}`, o.days, '', 1, '', o.shipping, s.currency, o.shipping === null ? 'Not known' : `Checked ${s.checked}`, o.name], ...(o.tax ? [[`Import tax, ${o.name}`, '', '', 1, '', o.tax, s.currency, 'Calculated', o.name]] : [])]) : []),
    ...wireList(routes(v)).map((r) => [r.name + ' wire', `${r.pieces} pieces, longest ${Math.round(r.longest / 10)} cm`, 'Wiring', r.buy ?? r.pieces, r.buy ? 'm' : 'pcs']),
    ...screwRows(v).map((r) => [r.name, v.model.supplies?.some((s) => s.screws) ? 'Must be in the screw set above' : '', 'Assembly', r.count, 'pcs']),
    ...missing.map((f) => [f.name, 'Estimate with 15% infill, no supports', 'Printed parts', f.grams, 'g'])]);
}
export function wiringCsv(v) {
  return csv([['From', 'To', 'Carries', 'Volts', 'Wire', 'Cut to, cm', 'Conductors'], ...routes(v).map((r) => { const w = v.model.wiring[r.i]; return [w.from, w.to, w.kind, w.volts ?? null, w.wire || '', Math.round(r.cut / 10), r.count]; })]);
}
const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'piece';
const steps = (c) => [...(c.before || []).map((s) => `  Before the upload: ${s}`), ...(c.after || []).map((s) => `  After the upload: ${s}`)];
const codeFiles = (v) => v.code.flatMap((c) => c.files.map((f) => [`code/${c.id}/${f.name}`, f.text]));
function sheet(v, p, setup) {
  const needs = filament(v.model, p.grams), line = (pl) => [`Print ${pl.n}: print/plate-${pl.n}.3mf`, `  Filament: ${pl.kind === 'flexible' ? 'flexible (TPU)' : 'PETG or PLA'}, about ${Math.round(pl.grams)} g. Height ${Math.round(pl.height)} mm. ${pl.supports ? 'Turn supports on.' : 'No supports expected.'}`, ...pl.items.map((i) => `  - ${i.name}, ${i.size.map(Math.round).join(' x ')} mm${i.supports ? ', needs supports' : ''}`)].join('\r\n');
  return [v.model.title, '', `Prints: ${p.plates.length}, for ${setup.name} (${setup.bed.join(' x ')} mm)`, ...needs.map((f) => `${f.name}: about ${f.grams} g${f.listed ? '' : ', NOT in your shopping list'}`), '',
    ...p.plates.map(line), ...(p.tooBig.length ? ['', 'Too big for this printer and not in the files:', ...p.tooBig.map((t) => `  - ${t.name}, ${t.size.join(' x ')} mm`)] : []),
    ...(p.cut.length ? ['', 'Pieces named "section" were cut flat to fit the bed. Glue the flat faces together.'] : []),
    '', 'Files', '  shopping-list.csv   what to buy', '  wiring.csv          every wire and the length to cut', '  print/              one 3MF per print, ready to open in your slicer', '  pieces/             every piece as its own STL, to arrange yourself', ...(v.code.length ? ['  code/               the programs for the boards'] : []), '',
    ...v.code.flatMap((c) => [`Code: ${c.name}, for the ${c.boardName}`, ...(c.libraries || []).map((l) => `  Library: ${l}`), ...steps(c), '']),
    ...(v.model.screws?.length ? ['Screws, and what they join (the part under the head comes first)', ...screwList(v.model).flatMap((r) => [`  ${r.count} x ${r.name}${r.included ? `, comes with ${r.included}` : ''}${r.key ? `, hex key ${r.key} mm` : ''}`, ...r.places.map((p) => `    ${p.count} x ${p.parts.join(' to ')}${p.note ? `. ${p.note}` : ''}`)]), ''] : []),
    'Before you print', '  Look at each plate in your slicer first. Layer settings, supports and print time come from there.', '  Measure the bought parts before you print what holds them. Small details in the catalog are estimates.', ''].join('\r\n');
}

let last = { key: '', plan: null };
export function printPlan(v, setup) {
  const key = JSON.stringify([v.model.parts, setup]); if (last.key !== key) last = { key, plan: plan(v.model, setup) }; return last.plan;
}
// One file by its name, or null. Names: everything.zip, code.zip, shopping-list.csv, wiring.csv, plate-1.3mf, plate-1.stl
export function exportFile(v, setup, name) {
  if (name === 'wiring.csv') return { type: 'text/csv; charset=utf-8', body: wiringCsv(v) };
  if (name === 'code.zip') return codeFiles(v).length ? { type: 'application/zip', body: zip(codeFiles(v)) } : null;
  const p = printPlan(v, setup), m = /^plate-(\d+)\.(3mf|stl)$/.exec(name);
  if (name === 'shopping-list.csv') return { type: 'text/csv; charset=utf-8', body: shoppingCsv(v, p) };
  if (m) { const pl = p.plates[m[1] - 1]; if (!pl) return null; return m[2] === 'stl' ? { type: 'model/stl', body: stl(pl.items.flatMap((i) => i.shells)) } : { type: 'model/3mf', body: threemf(pl.items, `${v.model.title}, print ${pl.n}`) }; }
  if (name !== 'everything.zip') return null;
  const used = new Set(), own = (s) => { let n = slug(s), k = 1; while (used.has(n)) n = `${slug(s)}-${++k}`; used.add(n); return n; };
  return { type: 'application/zip', body: zip([['READ ME.txt', '\ufeff' + sheet(v, p, setup)], ['shopping-list.csv', shoppingCsv(v, p)], ['wiring.csv', wiringCsv(v)], ...codeFiles(v),
    ...p.plates.map((pl) => [`print/plate-${pl.n}.3mf`, threemf(pl.items, `${v.model.title}, print ${pl.n}`)]), ...p.plates.flatMap((pl) => pl.items.map((i) => [`pieces/${own(i.name)}.stl`, stl(i.shells)]))]) };
}
