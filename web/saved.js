// Versions of projects kept in this browser. Nothing here leaves the computer.
const STORE = 'saves';
const open = () => new Promise((ok, no) => { const r = indexedDB.open('vibe-hardware', 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key', autoIncrement: true }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function run(mode, work) {
  const db = await open();
  try { return await new Promise((ok, no) => { const t = db.transaction(STORE, mode), r = work(t.objectStore(STORE)); t.oncomplete = () => ok(r.result); t.onabort = t.onerror = () => no(t.error); }); } finally { db.close(); }
}
export const saves = async () => (await run('readonly', (s) => s.getAll())).reverse(); // newest first
export const forget = (key) => run('readwrite', (s) => s.delete(key));
// Returns false when the newest version of this project is already the same.
export async function save(id, project) {
  const last = (await saves()).find((s) => s.id === id); if (last && JSON.stringify(last.project) === JSON.stringify(project)) return false;
  await run('readwrite', (s) => s.add({ id, at: new Date().toISOString(), project })); return true;
}

// What a saved version and a project file hold. Folder paths of this computer are left out.
export const pack = (d) => ({ format: 'vibe-hardware-project', version: 1, model: d.model, workspace: { notes: d.workspace.notes, moves: d.workspace.moves, cart: d.workspace.cart }, code: (d.code || []).map((c) => ({ id: c.id, files: c.files })) });
