// The File, Edit, View bar. A menu is { name, items() }, worked out each time it opens.
// An item is { name, key, run, href, off, on }: key 's' means Cmd or Ctrl with S, on makes it a tick. null is a line.
const mac = /Mac|iP(hone|ad)/.test(navigator.platform);
const keyText = (key) => { const shift = key.startsWith('shift+'), k = key.slice(-1).toUpperCase(); return mac ? (shift ? '⇧' : '') + '⌘' + k : 'Ctrl+' + (shift ? 'Shift+' : '') + k; };
const pressed = (e) => /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : ''; // also with a Hebrew keyboard

export function menuBar(h, menus) {
  let at = -1;
  const close = (back) => { if (at < 0) return; const b = heads[at]; at = -1; b.setAttribute('aria-expanded', 'false'); b.nextSibling.remove(); if (back) b.focus(); };
  const pick = (it) => { close(true); it.run(); };
  const show = (i) => {
    close(); at = i; heads[i].setAttribute('aria-expanded', 'true');
    heads[i].after(h('div', { class: 'menu', role: 'menu', 'aria-label': menus[i].name }, menus[i].items().map((it) => {
      if (!it) return h('div', { class: 'cut', role: 'separator' });
      const inside = [h('span', { class: 'tickmark', 'aria-hidden': 'true' }, it.on ? '✓' : ''), h('span', {}, it.name), it.key ? h('kbd', {}, keyText(it.key)) : null];
      if (it.href) return h('a', { role: 'menuitem', tabindex: -1, href: it.href, target: '_blank', rel: 'noreferrer', onclick: () => close(true) }, inside);
      return h('button', { type: 'button', role: it.on === undefined ? 'menuitem' : 'menuitemcheckbox', 'aria-checked': it.on === undefined ? null : String(!!it.on), tabindex: -1, disabled: it.off, onclick: () => pick(it) }, inside);
    })));
    const box = heads[i].nextSibling, over = box.getBoundingClientRect().right + 12 - document.documentElement.clientWidth; if (over > 0) box.style.left = -over + 'px'; // stay on a narrow screen
    (choices()[0] || heads[i]).focus();
  };
  const choices = () => [...heads[at].nextSibling.querySelectorAll('a,button:not(:disabled)')];
  const heads = menus.map((m, i) => h('button', { type: 'button', role: 'menuitem', 'aria-haspopup': 'menu', 'aria-expanded': 'false', tabindex: i ? -1 : 0, onclick: () => at === i ? close(true) : show(i), onpointerenter: (e) => { if (e.pointerType === 'mouse' && at >= 0 && at !== i) show(i); } }, m.name));
  const bar = h('div', { class: 'menus', role: 'menubar', 'aria-label': 'Menu', onkeydown: (e) => {
    const n = heads.length, side = { ArrowRight: 1, ArrowLeft: -1 }[e.key], step = { ArrowDown: 1, ArrowUp: -1 }[e.key], here = at >= 0 ? at : heads.indexOf(document.activeElement);
    if (side) { const to = (here + side + n) % n; if (at >= 0) show(to); else heads[to].focus(); }
    else if (step && at < 0) show(here);
    else if (step || e.key === 'Home' || e.key === 'End') { if (at < 0) return; const c = choices(), k = c.indexOf(document.activeElement); const to = c[e.key === 'Home' ? 0 : e.key === 'End' ? c.length - 1 : k < 0 ? 0 : (k + step + c.length) % c.length]; if (to) to.focus(); }
    else if (e.key === 'Escape' && at >= 0) close(true);
    else { if (e.key === 'Tab') close(); return; }
    e.preventDefault(); e.stopPropagation();
  } }, heads.map((b) => h('div', {}, b)));
  addEventListener('pointerdown', (e) => { if (!bar.contains(e.target)) close(); });
  addEventListener('keydown', (e) => {
    if (!(mac ? e.metaKey : e.ctrlKey) || e.altKey || document.querySelector('dialog[open]')) return;
    const key = (e.shiftKey ? 'shift+' : '') + pressed(e), it = menus.flatMap((m) => m.items()).find((x) => x && x.key === key);
    if (!it || (key.endsWith('z') && e.target.closest('input,textarea'))) return; // typing keeps its own undo
    e.preventDefault(); if (!it.off && !e.repeat) { close(); it.run(); }
  });
  return bar;
}
