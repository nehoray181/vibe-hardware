#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { Store, UserError, PKG, catalog, catalogList } from '../src/store.js';
import { createServer } from '../src/server.js';
import { cartOf } from '../src/model.js';
import { exportFile, printPlan } from '../src/export.js';
import { machine, upload } from '../src/code.js';
import { filament } from '../web/print.js';
import { report } from '../web/sim.js';
import { routeWires, wireList } from '../web/wires.js';
import { screwList, screwProblems } from '../web/screws.js';

const HELP = `Vibe Hardware: a local 3D workspace you share with your agent.

  vibe-hardware init                    Add the agent skill and three example projects here
  vibe-hardware serve [--port 4242]     Open the workspace on this computer
  vibe-hardware new <id> "<title>"      Start an empty project

For the agent:
  vibe-hardware list                    Projects and open notes
  vibe-hardware wait [project]          Block until the person sends notes, an upload or a price check, then print it as JSON
  vibe-hardware notes <project>         Every note as JSON
  vibe-hardware reply <project> <note> "<text>" [--open]
                                        Answer a note and mark it done (--open keeps it open)
  vibe-hardware apply-moves <project>   Write the person's moves into model.json
  vibe-hardware check <project>         Check model.json and the wiring
  vibe-hardware simulate <project>      Power use, throw distance or drive speed as JSON
  vibe-hardware wires <project>         Length of every wire and how much to buy
  vibe-hardware screws <project>        Every screw and nut, and where it goes
  vibe-hardware print <project>         How many prints on the person's printer, and what is on each
  vibe-hardware export <project> [file] Write everything.zip, or one file such as plate-1.3mf, here
  vibe-hardware boards                  Connected boards and upload tools on this computer
  vibe-hardware upload <project> <program> [--port P] [--build] [--setup]
                                        Compile a program and put it on its board (--build only
                                        compiles, --setup installs what is missing: ask first)
  vibe-hardware parts [--max 20] [--min 0] [--type Motion] [--search servo]
  vibe-hardware cart <project>          The shopping list as JSON
  vibe-hardware prices <project> [--country IL] [--currency ILS]
                                        What to look up, or a check of prices.json and the cheapest order

Projects live in ./hardware. Use --dir to pick another folder.`;

let parsed;
try { parsed = parseArgs({ allowPositionals: true, options: { dir: { type: 'string', default: 'hardware' }, port: { type: 'string' }, open: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, max: { type: 'string' }, min: { type: 'string' }, type: { type: 'string' }, search: { type: 'string' }, timeout: { type: 'string' }, build: { type: 'boolean' }, setup: { type: 'boolean' }, country: { type: 'string' }, currency: { type: 'string' } } }); }
catch (e) { console.error(`${e.message}\nRun with --help to see the options`); process.exit(1); }
const { values: o, positionals: [cmd, ...args] } = parsed;
const store = new Store(o.dir), print = (v) => console.log(JSON.stringify(v, null, 2));
const need = (v, what) => { if (!v) throw new UserError(`Missing ${what}. Run with --help to see how`); return v; };
const number = (v, what) => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new UserError(`${what} must be a number`); return n; };

const commands = {
  init() {
    const self = path.join(PKG, 'bin/vibe-hardware.js'), viaNpx = PKG.includes(`${path.sep}_npx${path.sep}`);
    const skill = path.resolve('.claude/skills/vibe-hardware');
    if (fs.existsSync(skill)) console.log(`Kept   ${path.relative('.', skill)} (already there)`);
    else {
      fs.cpSync(path.join(PKG, 'skills/vibe-hardware'), skill, { recursive: true });
      if (!viaNpx) for (const f of fs.readdirSync(skill)) { const p = path.join(skill, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replaceAll('npx -y github:nehoray181/vibe-hardware', `node ${JSON.stringify(self)}`)); }
      console.log(`Added  ${path.relative('.', skill)}`);
    }
    for (const id of fs.readdirSync(path.join(PKG, 'examples'))) {
      const to = store.dir(id);
      if (fs.existsSync(to)) { console.log(`Kept   ${path.relative('.', to)} (already there)`); continue; }
      fs.cpSync(path.join(PKG, 'examples', id), to, { recursive: true }); console.log(`Added  ${path.relative('.', to)}`);
    }
    console.log('\nNext: run "serve", then ask your agent to build something.');
  },
  async serve() {
    fs.mkdirSync(store.root, { recursive: true });
    const server = createServer(store), port = number(o.port ?? 4242, '--port');
    await new Promise((ok, no) => { server.once('error', (e) => no(e.code === 'EADDRINUSE' ? new UserError(`Port ${port} is in use. Try --port ${port + 1}`) : e)); server.listen(port, '127.0.0.1', ok); });
    console.log(`Vibe Hardware is open at http://localhost:${server.address().port}\nProjects: ${store.root}`);
    if (!store.ids().length) console.log('No projects yet. Run "init" for examples, or "new".');
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => server.stop().then(() => process.exit(0)));
  },
  new() { console.log(store.create(need(args[0], 'project id'), args[1] || args[0])); },
  list() { print(store.ids().map((id) => { const { model, errors } = store.model(id), n = store.workspace(id).notes; return { id, title: model ? model.title : null, modelFile: store.file(id, 'model.json'), errors: errors.length, openNotes: n.filter((x) => !['done', 'draft'].includes(x.status)).length }; })); },
  async wait() {
    if (args[0]) store.need(args[0]);
    if (!fs.existsSync(store.root)) throw new UserError(`${store.root} does not exist. Run "init" or "new" first`);
    const end = o.timeout ? Date.now() + number(o.timeout, '--timeout') * 1000 : Infinity, stop = () => store.beat(false);
    process.on('exit', stop); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(130));
    for (let i = 0; ; i++) {
      if (i % 5 === 0) store.beat(true);
      for (const id of args[0] ? [args[0]] : store.ids()) { const got = store.claim(id); if (got) { print(got); return; } }
      if (Date.now() >= end) { print({ timeout: true }); return; }
      await wait(400);
    }
  },
  notes() { print(store.workspace((store.need(need(args[0], 'project')), args[0])).notes.filter((n) => n.status !== 'draft')); },
  reply() { store.reply(need(args[0], 'project'), need(args[1], 'note id'), need(args[2], 'reply text'), !o.open); console.log('Replied'); },
  'apply-moves'() { print(store.applyMoves(need(args[0], 'project'))); },
  check() { const { model, errors, warnings } = store.model(need(args[0], 'project')); print({ ok: !errors.length, errors, warnings: [...warnings, ...(model && !errors.length ? screwProblems(model, catalog) : [])] }); if (errors.length) process.exitCode = 1; },
  simulate() { const { model, errors } = store.model(need(args[0], 'project')); if (!model) throw new UserError(errors[0]); print(report(model, catalog)); },
  wires() {
    const { model, errors } = store.model(need(args[0], 'project')); if (!model) throw new UserError(errors[0]);
    const moves = Object.fromEntries(Object.entries(store.workspace(args[0]).moves).map(([k, v]) => [k, v.by])), r = routeWires(model, catalog, moves);
    print({ lengthsAre: 'mm along the 3D model. "cut" adds 15% slack and 20 mm at each end; "buy" is in metres', wires: r.map((x) => ({ from: model.wiring[x.i].from, to: model.wiring[x.i].to, wire: x.text, conductors: x.count, measured: Math.round(x.length), cut: x.cut, pinKnown: x.exact })), buy: wireList(r) });
  },
  screws() {
    const { model, errors } = store.model(need(args[0], 'project')); if (!model) throw new UserError(errors[0]);
    print({ keyIs: 'hex key in mm', screws: screwList(model).map(({ id, ...r }) => r) });
  },
  print() {
    const v = store.view((store.need(need(args[0], 'project')), args[0])), setup = store.printer(); if (!v.model) throw new UserError(v.errors[0]);
    const p = printPlan(v, setup), r = Math.round;
    print({ printer: { name: setup.name, bed: setup.bed, chosenByPerson: setup.chosen, flexibleFilament: setup.flex }, prints: p.plates.length, filament: filament(v.model, p.grams).map(({ name, grams, listed }) => ({ name, aboutGrams: grams, inShoppingList: listed })), tooBig: p.tooBig, cutToFit: p.cut,
      plates: p.plates.map((pl) => ({ n: pl.n, filament: pl.kind, aboutGrams: r(pl.grams), pieces: pl.items.map((i) => ({ part: i.part, name: i.name, size: i.size.map(r), supports: i.supports })) })) });
  },
  export() {
    const v = store.view((store.need(need(args[0], 'project')), args[0])), name = args[1] || 'everything.zip'; if (!v.model) throw new UserError(v.errors[0]);
    const f = exportFile(v, store.printer(), name); if (!f) throw new UserError(`No file "${name}". Try everything.zip, shopping-list.csv, wiring.csv, plate-1.3mf or plate-1.stl`);
    const to = `${args[0]}-${name}`; fs.writeFileSync(to, f.body); console.log(to);
  },
  boards() { print({ ...machine(), raspberryPi: store.host() || null, portsAre: 'null means this system cannot tell without arduino-cli' }); },
  async upload() {
    const id = need(args[0], 'project'), program = need(args[1], 'program id'), job = store.job(id, program), mark = (...a) => { if (!o.build) store.setUpload(id, program, ...a); };
    mark('working');
    try { const r = await upload(job, { port: o.port, build: o.build, setup: o.setup, say: (t) => process.stderr.write(t) }); mark('done', { where: r.where, log: r.log.slice(-3000) }); print({ ok: true, ...r }); }
    catch (e) { mark('failed', { log: e instanceof UserError ? e.message : 'The upload stopped unexpectedly' }); throw e; }
  },
  parts() {
    const w = (o.search || '').toLowerCase(), lo = o.min ? number(o.min, '--min') : 0, hi = o.max ? number(o.max, '--max') : Infinity;
    print({ pricesAre: 'rough estimates in USD, not looked up. Real offers go in prices.json', parts: catalogList.filter((p) => p.price >= lo && p.price <= hi && (!o.type || p.type.toLowerCase() === o.type.toLowerCase()) && `${p.id} ${p.name} ${p.spec} ${p.type}`.toLowerCase().includes(w)).map(({ shapes, ...p }) => p) });
  },
  prices() {
    const id = need(args[0], 'project'); store.need(id);
    if (o.country || o.currency) { const country = (o.country || store.shop().country).toUpperCase(); store.setShop({ country, currency: o.currency?.toUpperCase() }); }
    const v = store.view(id), want = store.wanted(id), s = v.shop;
    if (!want.country) throw new UserError('Ask the person which country to deliver to, then run this again with --country');
    if (!s) { print({ ...want, next: 'Look these up and write the file. The skill explains the format' }); return; }
    const plan = (b) => ({ total: b.total, goods: b.goods, shipping: b.shipping, tax: b.tax, orders: b.stores.map((x) => ({ store: x.name, shipping: x.shipping ?? 'not known', tax: x.tax, total: x.total, items: x.lines.map((l) => `${l.packs} × ${l.title}`) })), withoutOffer: b.without, roughEstimateForThose: b.estimate });
    print({ ok: !s.errors.length, errors: s.errors, warnings: s.warnings, ...(s.errors.length ? {} : { deliverTo: s.country, currency: s.currency, checked: s.checked, cheapest: plan(s.plans.cheapest), fromStoresInTheCountry: plan(s.plans.local) }) });
    if (s.errors.length) { process.exitCode = 1; return; }
    if (s.country !== want.country) throw new UserError(`These offers are for ${s.country}, but the person wants delivery to ${want.country}. Look them up again`);
    if (v.workspace.asked && !s.old && Date.now() - fs.statSync(want.file).mtimeMs < Date.now() - Date.parse(v.workspace.asked.at)) store.cancelPrices(id); // written after the person asked, so the request is done
  },
  cart() { const { model, errors } = store.model(need(args[0], 'project')); if (!model) throw new UserError(errors[0]); print({ pricesAre: 'rough estimates in USD. Real offers: the prices command', budget: model.budget ?? null, ...cartOf(model, catalog, store.workspace(args[0]).cart) }); },
};

try {
  if (o.help || !cmd) console.log(HELP);
  else if (!Object.hasOwn(commands, cmd)) throw new UserError(`Unknown command "${cmd}". Run with --help to see them all`);
  else await commands[cmd]();
} catch (e) { if (!(e instanceof UserError)) throw e; console.error(e.message); process.exitCode = 1; }
