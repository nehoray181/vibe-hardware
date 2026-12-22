// Real offers for the cart. The agent looks them up and writes prices.json; this file checks it and works out the cheapest order.
// The links end up in a message to a buying agent, so everything here is treated as text from strangers.
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const money = (v) => num(v) && v >= 0 && v < 1e7;
const line = (v, most = 300) => typeof v === 'string' && !!v.trim() && v.length <= most && !/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(v);
const link = (v) => { if (!line(v, 2000) || /\s/.test(v)) return false; try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.'); } catch { return false; } };
const obj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const day = (v) => /^\d{4}-\d\d-\d\d$/.test(v || '') && !Number.isNaN(Date.parse(v));
const cents = (v) => Math.round(v * 100) / 100;
const OLD_DAYS = 14;

// Countries the page offers, with the currency people pay in there.
export const COUNTRIES = Object.fromEntries('AE:AED AR:ARS AT:EUR AU:AUD BE:EUR BG:EUR BR:BRL CA:CAD CH:CHF CL:CLP CN:CNY CO:COP CY:EUR CZ:CZK DE:EUR DK:DKK EE:EUR EG:EGP ES:EUR FI:EUR FR:EUR GB:GBP GR:EUR HK:HKD HR:EUR HU:HUF ID:IDR IE:EUR IL:ILS IN:INR IS:ISK IT:EUR JP:JPY KE:KES KR:KRW LT:EUR LU:EUR LV:EUR MA:MAD MT:EUR MX:MXN MY:MYR NG:NGN NL:EUR NO:NOK NZ:NZD PE:PEN PH:PHP PK:PKR PL:PLN PT:EUR RO:RON RS:RSD SA:SAR SE:SEK SG:SGD SI:EUR SK:EUR TH:THB TR:TRY TW:TWD UA:UAH US:USD VN:VND ZA:ZAR'.split(' ').map((x) => x.split(':')));

export function checkPrices(p, rows, today = new Date()) {
  const errors = [], warnings = [], bad = (t) => errors.push(`prices.json: ${t}`), odd = (t) => warnings.push(`prices.json: ${t}`);
  if (!obj(p)) return { errors: ['prices.json must hold an object'], warnings };
  if (p.version !== 1) bad('"version" must be 1');
  if (!/^[A-Z]{2}$/.test(p.country || '')) bad('"country" must be a two-letter code such as IL');
  if (!/^[A-Z]{3}$/.test(p.currency || '')) bad('"currency" must be a three-letter code such as ILS');
  if (!day(p.checked)) bad('"checked" must be the day of the search, such as 2026-01-31');
  if (!obj(p.rates ?? {}) || !Object.entries(p.rates ?? {}).every(([k, v]) => /^[A-Z]{3}$/.test(k) && num(v) && v > 0)) bad('"rates" must look like {"USD": 3.5}: how much one unit is worth in your currency');
  if (!obj(p.stores)) bad('"stores" must be an object'); if (!obj(p.items)) bad('"items" must be an object');
  if (errors.length) return { errors, warnings };
  const known = (c) => c === p.currency || Object.hasOwn(p.rates ?? {}, c), t = p.tax;
  if (t !== undefined && !(obj(t) && num(t.percent) && t.percent >= 0 && t.percent <= 100 && line(t.name ?? 'Tax', 40))) bad('"tax" needs a "percent" from 0 to 100');
  else if (t) {
    if (t.freeUpTo !== undefined && !(obj(t.freeUpTo) && money(t.freeUpTo.amount) && known(t.freeUpTo.currency))) bad('tax "freeUpTo" needs an "amount" and a "currency" that is in "rates"');
    if (t.fee !== undefined && !money(t.fee)) bad('tax "fee" must be a number'); if (t.note !== undefined && !line(t.note, 600)) bad('tax "note" must be one line');
    if (!link(t.from)) odd('the tax rule has no "from" link, so nobody can check it');
  } else odd('no "tax", so import tax is not counted');
  for (const [id, s] of Object.entries(p.stores)) {
    const w = `store ${id}`;
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(id) || !obj(s) || !line(s.name, 80)) { bad(`${w}: needs an id of a-z, 0-9 and -, and a "name"`); continue; }
    if (!/^[A-Z]{2}$/.test(s.country || '')) bad(`${w}: "country" is where it ships from, such as CN`);
    if (typeof s.taxIncluded !== 'boolean') bad(`${w}: "taxIncluded" must be true or false`);
    const h = s.shipping;
    if (h === null || h === undefined) odd(`${s.name}: delivery cost not known`);
    else if (!(obj(h) && (money(h.price) || (h.price === null && money(h.freeFrom))) && known(h.currency) && (h.freeFrom === undefined || money(h.freeFrom)))) bad(`${w}: "shipping" needs "price" and a "currency" that is in "rates", or null when not known`);
    for (const k of ['days', 'note']) if (s[k] !== undefined && s[k] !== null && !line(s[k])) bad(`${w}: "${k}" must be one line`);
    if (s.from !== undefined && s.from !== null && !link(s.from)) bad(`${w}: "from" must be an https link`);
  }
  const byKey = new Map(rows.map((r) => [r.key, r]));
  for (const [key, it] of Object.entries(p.items)) {
    if (!obj(it) || !line(it.name) || !Array.isArray(it.offers)) { bad(`item ${key}: needs "name" and a list of "offers"`); continue; }
    const row = byKey.get(key); if (!row) odd(`"${key}" is not in the cart`); else if (row.name !== it.name) odd(`"${key}" is now "${row.name}", not "${it.name}", so its offers are not used`);
    it.offers.forEach((o, i) => {
      const w = `item ${key}, offer ${i + 1}`;
      if (!obj(o)) { bad(`${w}: must be an object`); return; }
      if (!Object.hasOwn(p.stores, o.store)) bad(`${w}: "store" is not in "stores"`);
      if (!line(o.title)) bad(`${w}: "title" must be the product title in one line`);
      if (!link(o.url)) bad(`${w}: "url" must be the https link of the product page`);
      else if (it.offers.findIndex((x) => x && x.url === o.url) !== i) bad(`${w}: the same link is there twice`);
      if (!(money(o.price) && o.price > 0)) bad(`${w}: "price" must be a number above 0`);
      if (!known(o.currency)) bad(`${w}: "currency" is not in "rates"`);
      if (o.pack !== undefined && !(Number.isInteger(o.pack) && o.pack > 0)) bad(`${w}: "pack" must be a whole number above 0`);
      if (o.shipping !== undefined && !money(o.shipping)) bad(`${w}: "shipping" must be a number`);
      if (!['page', 'search'].includes(o.seen)) bad(`${w}: "seen" must be "page" if you opened the product page, or "search" if the price came from search results`);
      if (o.note !== undefined && o.note !== null && !line(o.note)) bad(`${w}: "note" must be one line`);
    });
    if (!errors.length) { const each = it.offers.map((o) => o.price * (p.rates?.[o.currency] ?? 1) / (o.pack || 1)); if (Math.max(...each) > 5 * Math.min(...each)) odd(`${it.name}: one offer costs over five times another. Make sure they are the same thing`); }
  }
  const none = rows.filter((r) => r.qty > 0 && !(p.items[r.key]?.name === r.name && p.items[r.key].offers.length)); if (none.length) odd(`no offer for ${none.map((r) => r.name).join(', ')}`);
  if (isOld(p, today)) odd(`checked on ${p.checked}. Prices are older than ${OLD_DAYS} days`);
  return { errors, warnings };
}
export const isOld = (p, today = new Date()) => today - Date.parse(p.checked) > (OLD_DAYS + 1) * 864e5;

// The offers for one cart row, in the person's currency. "p" has passed checkPrices.
function offersFor(p, row) {
  const it = Object.hasOwn(p.items, row.key) ? p.items[row.key] : null; if (!it || it.name !== row.name) return [];
  const own = (v, c) => c === p.currency ? v : v * p.rates[c];
  return it.offers.map((o) => { const packs = Math.ceil(row.qty / (o.pack || 1)), s = p.stores[o.store]; return { store: o.store, storeName: s.name, local: s.country === p.country, title: o.title, url: o.url, price: o.price, currency: o.currency, pack: o.pack || 1, packs, goods: own(o.price, o.currency) * packs, ship: own(o.shipping || 0, o.currency), seen: o.seen, note: o.note || '' }; });
}

// One parcel per store: its goods, delivery and import tax.
function order(p, id, lines) {
  const s = p.stores[id], own = (v, c) => c === p.currency ? v : v * p.rates[c], h = s.shipping, t = p.tax, goods = lines.reduce((n, l) => n + l.goods, 0);
  const free = !!h && h.freeFrom !== undefined && goods >= own(h.freeFrom, h.currency), known = free || (!!h && h.price !== null), base = free || !known ? 0 : own(h.price, h.currency), shipping = base + lines.reduce((n, l) => n + l.ship, 0);
  const taxed = !s.taxIncluded && t && goods > (t.freeUpTo ? own(t.freeUpTo.amount, t.freeUpTo.currency) : 0), tax = taxed ? (goods + (t.shippingTaxed ? shipping : 0)) * t.percent / 100 + (t.fee || 0) : 0;
  return { goods, shipping, shippingKnown: known, tax, total: goods + shipping + tax };
}

// The cheapest way to buy every row, delivery and tax included. Splitting an order over more stores saves on parts but adds
// deliveries, so every set of stores is tried. Tax limits and
// free delivery make a perfect answer slow to find, so this is a very good order, not a proven best. "local" keeps to stores in the person's country where they have the part.
export function basketOf(p, rows, picks = {}, local = false) {
  const want = [], without = [];
  for (const r of rows) if (r.qty > 0) {
    const all = offersFor(p, r), pick = Object.hasOwn(picks, r.key) && all.find((o) => o.url === picks[r.key]), near = all.filter((o) => o.local);
    if (all.length) want.push({ row: r, offers: pick ? [pick] : local && near.length ? near : all }); else without.push(r);
  }
  // A store that hides its delivery cost is used only for what nobody else has. Stores that are the only source of something are always in.
  const hidden = (o) => !p.stores[o.store].shipping, forced = new Set(want.filter((w) => w.offers.every(hidden)).flatMap((w) => w.offers.map((o) => o.store)));
  for (const w of want) w.offers = w.offers.filter((o) => !hidden(o) || forced.has(o.store));
  const must = [...new Set(want.filter((w) => w.offers.every((o) => o.store === w.offers[0].store)).map((w) => w.offers[0].store))], ids = [...new Set(want.flatMap((w) => w.offers.map((o) => o.store)))].filter((id) => !must.includes(id));
  const price = (o) => o.goods + o.ship, limit = (id) => p.stores[id].taxIncluded || !p.tax ? Infinity : p.tax.freeUpTo ? p.tax.freeUpTo.amount * (p.tax.freeUpTo.currency === p.currency ? 1 : p.rates[p.tax.freeUpTo.currency]) : 0;
  const count = (chosen) => { // chosen[i] is the offer for want[i]
    const by = new Map(); chosen.forEach((o, i) => { const { row } = want[i]; if (!by.has(o.store)) by.set(o.store, []); by.get(o.store).push({ key: row.key, name: row.name, qty: row.qty, ...o }); });
    const stores = [...by].map(([id, lines]) => ({ id, ...order(p, id, lines), lines })), total = stores.reduce((n, s) => n + s.total, 0);
    return { chosen, stores, total, score: stores.filter((s) => !s.shippingKnown).length * 1e9 + total + stores.length * 1e-6 }; // a store with unknown delivery only looks cheap
  };
  const least = (offers) => offers.reduce((m, o) => !m || price(o) < price(m) ? o : m, null);
  const attempt = (open) => {
    const chosen = want.map((w) => least(w.offers.filter((o) => open.has(o.store)))); if (chosen.includes(null)) return null;
    let a = count(chosen);
    for (const s of a.stores) if (s.tax > 0 && limit(s.id) > 0) { // buy the parts that cost the least extra elsewhere, so this order stays under the tax limit
      const next = a.chosen.slice(); let left = s.goods;
      for (const m of next.map((o, i) => ({ o, i, other: o.store === s.id ? least(want[i].offers.filter((x) => x.store !== s.id && open.has(x.store))) : null })).filter((m) => m.other).sort((x, y) => (price(x.other) - price(x.o)) / x.o.goods - (price(y.other) - price(y.o)) / y.o.goods)) { if (left <= limit(s.id)) break; next[m.i] = m.other; left -= m.o.goods; }
      if (left <= limit(s.id)) { const c = count(next); if (c.score < a.score) a = c; }
    }
    return a;
  };
  let best = attempt(new Set([...must, ...ids]));
  if (ids.length <= 12) for (let bits = 0; bits < 2 ** ids.length; bits++) { const a = attempt(new Set([...must, ...ids.filter((_, i) => bits >> i & 1)])); if (a && a.score < best.score) best = a; }
  else for (let open = new Set([...must, ...ids]), again = true; again;) { again = false; for (const id of [...open].filter((x) => !must.includes(x))) { const less = new Set(open); less.delete(id); const a = attempt(less); if (a && a.score < best.score) { best = a; open = less; again = true; } } }
  for (let again = true; again;) { again = false; want.forEach((w, i) => { for (const o of w.offers) if (o !== best.chosen[i]) { const c = count(best.chosen.map((old, k) => k === i ? o : old)); if (c.score < best.score - 1e-6) { best = c; again = true; } } }); } // moving one part can still help, for free delivery or tax
  const usd = p.currency === 'USD' ? 1 : p.rates?.USD, sum = (k) => cents(best.stores.reduce((n, s) => n + s[k], 0)), priced = without.filter((r) => r.price !== null);
  return {
    total: cents(best.total), goods: sum('goods'), shipping: sum('shipping'), tax: sum('tax'),
    stores: best.stores.sort((a, b) => b.total - a.total).map((s) => { const x = p.stores[s.id]; return { id: s.id, name: x.name, country: x.country, days: x.days || '', note: x.note || '', goods: cents(s.goods), shipping: s.shippingKnown ? cents(s.shipping) : null, tax: cents(s.tax), total: cents(s.total), lines: s.lines.map(({ ship, ...l }) => ({ ...l, goods: cents(l.goods) })) }; }),
    without: without.map((r) => r.key), estimate: usd ? cents(priced.reduce((n, r) => n + r.price * r.qty, 0) * usd) : null,
  };
}

// What the page, the command line and the exports show. null without a prices.json.
export function shopOf(p, rows, workspace = {}, today) {
  if (!p) return null;
  const { errors, warnings } = checkPrices(p, rows, today); if (errors.length) return { errors, warnings };
  const picks = obj(workspace.picks) ? workspace.picks : {}, plan = workspace.plan === 'local' ? 'local' : 'cheapest', cheapest = basketOf(p, rows, picks), near = basketOf(p, rows, picks, true), usd = p.currency === 'USD' ? 1 : p.rates?.USD ?? null;
  return { errors, warnings, country: p.country, currency: p.currency, checked: p.checked, old: isOld(p, today), usd, tax: p.tax || null, plan, plans: { cheapest, local: near }, basket: plan === 'local' ? near : cheapest,
    offers: Object.fromEntries(rows.map((r) => [r.key, offersFor(p, { ...r, qty: r.qty || 1 }).map((o) => ({ ...o, goods: cents(o.goods), ship: cents(o.ship) })).sort((a, b) => a.goods + a.ship - b.goods - b.ship)])) };
}
