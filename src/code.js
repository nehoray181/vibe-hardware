// The programs of a project. Each one is a folder, hardware/<project>/code/<program>/, that the agent writes.
// This file reads them, finds connected boards and puts a program on a board.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { UserError } from './error.js';

const TEXT = /\.(ino|h|hpp|c|cpp|py|txt|md|json|toml|yaml|yml|cfg|ini|sh|service|csv)$/i, MOST = 60, BIG = 200000;
export const HOST = /^[a-z_][a-z0-9_-]{0,31}@[A-Za-z0-9][A-Za-z0-9.-]{0,250}$/;
export const boardOf = (p, part, catalog) => (catalog.get(part.catalog) || {}).program || { upload: p.upload || 'usb', fqbn: p.fqbn };
export const mainFile = (p, board) => board.upload === 'ssh' ? 'main.py' : `${p.id}.ino`;

// Every plain text file under a program's folder. Links are skipped, so nothing outside the folder is read.
export function readFiles(dir) {
  const out = [], skipped = [];
  const walk = (at, depth) => {
    let list; try { list = fs.readdirSync(path.join(dir, at), { withFileTypes: true }); } catch { return; }
    for (const d of list.sort((a, b) => a.name.localeCompare(b.name))) {
      const name = at ? `${at}/${d.name}` : d.name;
      if (d.name.startsWith('.') || d.name === '__pycache__') continue;
      if (d.isDirectory() && depth < 3) walk(name, depth + 1);
      else if (d.isFile()) { const f = path.join(dir, name); if (!TEXT.test(d.name) || out.length >= MOST || fs.statSync(f).size > BIG) skipped.push(name); else out.push({ name, text: fs.readFileSync(f, 'utf8') }); }
    }
  };
  try { if (!fs.lstatSync(dir).isDirectory()) return { files: out, skipped }; } catch { return { files: out, skipped }; }
  walk('', 0); return { files: out, skipped };
}

// The same rules for files that come from a project file: a plain name inside the program's folder.
export function checkFiles(files) {
  if (!Array.isArray(files) || files.length > MOST) return false;
  const seen = new Set();
  return files.every((f) => f && typeof f.name === 'string' && typeof f.text === 'string' && f.name.length < 200 && TEXT.test(f.name) && f.name.split('/').length <= 4 && f.name.split('/').every((s) => /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u.test(s)) && Buffer.byteLength(f.text) <= BIG && !seen.has(f.name.toLowerCase()) && seen.add(f.name.toLowerCase()));
}

// Problems between the model, the wiring and the code on disk.
export function checkCode(model, catalog, read) {
  const errors = [], warnings = [], text = new Map();
  for (const p of model.code || []) {
    const part = model.parts.find((x) => x.id === p.board), board = boardOf(p, part, catalog), { files, skipped } = read(p.id), main = mainFile(p, board);
    if (!files.some((f) => f.name === main)) errors.push(`code ${p.id}: code/${p.id}/${main} is missing`);
    if (skipped.length) warnings.push(`code ${p.id}: ${skipped.join(', ')} is not shown or exported. Use text files under 200 kB`);
    text.set(p.board, (text.get(p.board) || '') + files.filter((f) => !/\.(md|txt)$/i.test(f.name)).map((f) => f.text).join('\n'));
  }
  const seen = new Set();
  for (const w of model.wiring || []) if (w.kind === 'signal') for (const end of [w.from, w.to]) {
    const i = end.indexOf('.'), id = end.slice(0, i), pin = end.slice(i + 1), n = /^(?:GPIO|D)(\d+)$/.exec(pin) || /^(A\d+)$/.exec(pin);
    if (!text.has(id) || !n || seen.has(end)) continue; seen.add(end);
    if (!new RegExp(`(?<![A-Za-z0-9_.])(?:GPIO_?(?:NUM_)?|D)?${n[1]}(?![A-Za-z0-9_.])`).test(text.get(id))) warnings.push(`code: ${end} is wired, but no program for ${id} uses pin ${n[1]}`);
  }
  return { errors, warnings };
}

// ---- what is connected and installed. Only looks, starts nothing.
const has = (name) => (process.env.PATH || '').split(path.delimiter).some((d) => d && [name, `${name}.exe`].some((n) => { try { fs.accessSync(path.join(d, n), fs.constants.X_OK); return fs.statSync(path.join(d, n)).isFile(); } catch { return false; } }));
const USB = { darwin: /^cu\.(usb|wchusb|SLAB)/i, linux: /^tty(USB|ACM)\d+$/ };
export function usbPorts() { // null: this system cannot tell without the Arduino tool
  const like = USB[process.platform]; if (!like) return null;
  try { return fs.readdirSync('/dev').filter((f) => like.test(f)).sort().map((f) => '/dev/' + f); } catch { return []; }
}
export const machine = () => ({ ports: usbPorts(), arduino: has('arduino-cli'), ssh: has('ssh') && has('scp') });
export const INSTALL = process.platform === 'darwin' ? 'brew install arduino-cli' : process.platform === 'win32' ? 'winget install ArduinoSA.CLI' : 'See https://arduino.github.io/arduino-cli/latest/installation/';

// ---- putting a program on a board
function run(cmd, args, { say, minutes = 20 } = {}) {
  return new Promise((ok) => {
    let out = '', err = ''; const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: minutes * 60000 });
    p.stdout.on('data', (d) => { out += d; if (say) say(String(d)); }); p.stderr.on('data', (d) => { err += d; if (say) say(String(d)); });
    p.on('error', (e) => ok({ code: -1, out, err: err + e.message })); p.on('close', (code) => ok({ code: code ?? -1, out, err }));
  });
}
const HINTS = [
  [/wrong boot mode|failed to connect to esp|no serial data received/i, 'Hold the BOOT button on the board while the upload starts, then let go.'],
  [/resource busy|port is busy|access is denied|could not open .*busy/i, 'Another program uses the board. Close the Serial Monitor or the Arduino app and try again.'],
  [/permission denied.*tty|tty.*permission denied/i, 'This user may not use the USB port. On Linux, add yourself to the "dialout" group and sign in again.'],
  [/not in sync|stk500/i, 'The board did not answer. If it is a Nano copy, set "fqbn" to "arduino:avr:nano:cpu=atmega328old".'],
  [/host key verification failed/i, 'This computer does not know the board yet. Connect once yourself with ssh, check the key and accept it.'],
  [/permission denied \(/i, 'Sign-in failed. Set up an SSH key for the board with ssh-copy-id. Passwords are not used here.'],
  [/could not resolve|timed out|no route|connection refused/i, 'The board was not found on the network. Check its address and that SSH is turned on.'],
];
const tail = (r) => (r.err.trim() + '\n' + r.out.trim()).trim().split('\n').slice(-25).join('\n').slice(-3000);
const must = (r, what) => { if (r.code === 0) return r; const t = tail(r), h = HINTS.find(([re]) => re.test(t)); throw new UserError(`${what} failed.${h ? ' ' + h[1] : ''}\n${t}`); };
const json = (r) => { try { return JSON.parse(r.out); } catch { return {}; } };

// job: { project, program, board, dir, host }. o: port, build (compile only), setup (install what is missing), say, and stand-ins for tests.
export async function upload(job, { port, build, setup, say = () => {}, exec = run, tools = machine() } = {}) {
  const { program: p, board, dir } = job;
  if (board.upload === 'ssh') {
    if (build) throw new UserError('This board runs the files as they are. There is nothing to build');
    if (!tools.ssh) throw new UserError('ssh and scp are not installed');
    if (!HOST.test(job.host || '')) throw new UserError('Enter the address of the board in the Code tab first, such as pi@raspberrypi.local');
    const to = `vibe-hardware/${job.project}/${p.id}`, opts = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10'], ssh = (script) => exec('ssh', [...opts, job.host, script], { minutes: 3 });
    // The old program is stopped first. Names here come from checked ids, so they are safe in a shell.
    say('Copying\n'); must(await ssh(`mkdir -p ${to} && cd ${to} && if [ -f run.pid ]; then kill "$(cat run.pid)" 2>/dev/null; rm -f run.pid; fi; true`), 'Connecting');
    must(await exec('scp', [...opts, '-r', ...fs.readdirSync(dir).filter((f) => !f.startsWith('.') && f !== '__pycache__').map((f) => path.join(dir, f)), `${job.host}:${to}/`], { minutes: 5 }), 'Copying');
    say('Starting\n');
    const r = must(await ssh(`cd ${to} && { nohup python3 -u main.py > run.log 2>&1 < /dev/null & echo $! > run.pid; } && sleep 3 && tail -n 15 run.log && kill -0 "$(cat run.pid)"`), 'Starting');
    return { where: job.host, log: r.out.trim() };
  }
  if (!tools.arduino) throw new UserError(`The Arduino tool is not installed. Ask the person before you install it: ${INSTALL}`);
  const cli = (args, o) => exec('arduino-cli', args, o), fqbn = p.fqbn || board.fqbn, core = fqbn.split(':').slice(0, 2).join(':'), index = board.index ? ['--additional-urls', board.index] : [];
  const cores = json(must(await cli(['core', 'list', '--json']), 'Reading the installed boards')), libs = json(must(await cli(['lib', 'list', '--json']), 'Reading the installed libraries'));
  const noCore = !(cores.platforms || []).some((x) => x.id === core), have = new Set((libs.installed_libraries || []).map((x) => x.library?.name)), noLibs = (p.libraries || []).filter((l) => !have.has(l.split('@')[0]));
  if ((noCore || noLibs.length) && !setup) throw new UserError(`Not installed yet: ${[noCore && `board support ${core}${board.download ? ` (${board.download})` : ''}`, ...noLibs.map((l) => `library ${l}`)].filter(Boolean).join(', ')}. Ask the person, then run this again with --setup`);
  if (noCore) { say(`Installing ${core}\n`); must(await cli(['core', 'update-index', ...index]), 'Updating the board list'); must(await cli(['core', 'install', core, ...index], { say, minutes: 60 }), 'Installing board support'); }
  if (noLibs.length) { must(await cli(['lib', 'update-index']), 'Updating the library list'); must(await cli(['lib', 'install', ...noLibs], { say }), 'Installing libraries'); }
  let to = null;
  if (!build) {
    let ports = tools.ports;
    if (ports === null) ports = (json(await cli(['board', 'list', '--json'])).detected_ports || []).filter((x) => x.port?.protocol === 'serial' && x.port.properties?.vid).map((x) => x.port.address);
    if (!ports.length) throw new UserError('No board found. Connect it with a USB cable that carries data, not only power');
    if (port && !ports.includes(port)) throw new UserError(`No board on ${port}. Connected: ${ports.join(', ')}`);
    if (!port && ports.length > 1) throw new UserError(`More than one board is connected: ${ports.join(', ')}. Unplug the others, or choose one with --port`);
    to = port || ports[0];
  }
  say('Compiling\n'); const c = must(await cli(['compile', '--fqbn', fqbn, dir]), 'Compiling');
  if (build) return { where: null, log: c.out.trim() };
  say(`Uploading to ${to}\n`); must(await cli(['upload', '--port', to, '--fqbn', fqbn, dir], { minutes: 5 }), 'Uploading');
  return { where: to, log: c.out.trim() };
}
