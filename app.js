/* Kinoteka – katalog filmów i seriali z rekomendacjami uczącymi się na Twoich ocenach. */
'use strict';

const IMG = 'https://image.tmdb.org/t/p/';
const LS_KEY = 'kinoteka.v1';
const AWARDS = {
  oscar: 'Oscar', oscar_bp: 'Oscar – najlepszy film', oscar_intl: 'Oscar – film międzynarodowy', globe: 'Złoty Glob', bafta: 'BAFTA',
  cannes: 'Cannes', palme: 'Złota Palma', venice: 'Wenecja', lion: 'Złoty Lew', berlin: 'Berlinale', bear: 'Złoty Niedźwiedź',
  efa: 'Europejska Nagroda Filmowa', emmy: 'Emmy', cesar: 'César', goya: 'Goya', orzel: 'Orły', gdynia: 'Gdynia (Złote Lwy)',
  sag: 'SAG', ind: 'Independent Spirit', sundance: 'Sundance', tiff: 'Toronto (TIFF)', kv: 'Karlowe Wary', sansebastian: 'San Sebastián',
  critics: 'Critics’ Choice', annie: 'Annie'
};
const FESTIVALS = [['oscar', 'oscar_bp', 'oscar_intl'], ['cannes', 'palme'], ['venice', 'lion'], ['berlin', 'bear'], ['globe'], ['bafta'], ['efa'],
  ['gdynia'], ['orzel'], ['cesar'], ['goya'], ['sundance'], ['tiff'], ['kv'], ['sansebastian'], ['emmy'], ['sag'], ['critics'], ['ind'], ['annie']];
const COUNTRY = { PL: 'Polska', US: 'USA', GB: 'Wielka Brytania', FR: 'Francja', DE: 'Niemcy', IT: 'Włochy', ES: 'Hiszpania',
  JP: 'Japonia', KR: 'Korea Płd.', SE: 'Szwecja', DK: 'Dania', NO: 'Norwegia', CA: 'Kanada', AU: 'Australia', IE: 'Irlandia',
  BE: 'Belgia', MX: 'Meksyk', IN: 'Indie', CN: 'Chiny', HK: 'Hongkong', IR: 'Iran', AR: 'Argentyna', BR: 'Brazylia', NZ: 'Nowa Zelandia',
  CZ: 'Czechy', HU: 'Węgry', RU: 'Rosja', IS: 'Islandia', FI: 'Finlandia', NL: 'Holandia', AT: 'Austria', CH: 'Szwajcaria', IL: 'Izrael', TR: 'Turcja' };

/* ------------------------------------------------------------------ stan */
const S = {
  cat: [], byId: new Map(), meta: {}, me: { ratings: [], want: [] },
  local: { ratings: {}, want: {}, hidden: {}, subs: [], predlog: {}, filters: null, decl: {}, tune: null },
  myRatings: new Map(),   // id -> {r, date, src}
  model: null, preds: new Map(), reasons: new Map(),
  tab: 'rec', q: '', limit: 40,
  f: null,
};
const DEFAULT_F = () => ({
  type: 'all', newSvc: false, awSel: {}, moods: [], periods: [], lens: [], themes: [], sure: false, mini: false, crit: [], critRec: false, minCra: 0, genres: [], regions: [], yFrom: 1920, yTo: 2030, rtMax: 0, provs: [], onlySubs: false, wantOnly: false, people: [], awards: [], awardMode: 'win',
  minFw: 0, minImdb: 0, minRt: 0, minMc: 0, minVotes: 0, country: '', hideSeen: true, sort: 'match'
});

function loadLocal() {
  try { Object.assign(S.local, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e) { /* tryb prywatny */ }
  const before = (localStorage.getItem(LS_KEY) || '').length;
  dedupeLocal(S.local);
  try { if (JSON.stringify(S.local).length < before * .8) persistLocal(); } catch (e) { /* brak */ }
  S.f = Object.assign(DEFAULT_F(), S.local.filters || {});
  if (!S.local.bsortV2) { if (S.local.bsort === 'top') delete S.local.bsort; S.local.bsortV2 = 1; }
  for (const k of ['moods', 'periods', 'lens', 'themes', 'crit', 'regions', 'provs', 'genres', 'awards']) if (!Array.isArray(S.f[k])) S.f[k] = [];
}
let saveT;
/* 11. główny zapis w bazie przeglądarki (IndexedDB – dużo więcej miejsca niż 5 MB localStorage); localStorage = lekka kopia */
const IDB = { db: null, ok: null };
function idbOpen() {
  if (IDB.db || IDB.ok === false) return Promise.resolve(IDB.db);
  return new Promise(res => { try { const r = indexedDB.open('kinoteka', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { IDB.db = r.result; IDB.ok = true; res(IDB.db); }; r.onerror = () => { IDB.ok = false; res(null); }; } catch (e) { IDB.ok = false; res(null); } });
}
async function idbGet(k) { const db = await idbOpen(); if (!db) return null; return new Promise(res => { try { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } }); }
async function idbSet(k, v) { const db = await idbOpen(); if (!db) return false; return new Promise(res => { try { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(true); tx.onerror = tx.onabort = () => res(false); } catch (e) { res(false); } }); }
const LIGHT_KEYS = ['ratings', 'want', 'hidden', 'rejects', 'taste', 'aspects', 'surp', 'decl', 'subs', 'filters', 'rhist', 'duels', 'tune', 'seeds', 'ms', '_ts'];
function persistLocal() {   // zapis z awaryjnym zwalnianiem miejsca – nigdy po cichu
  S.local._ts = Date.now();
  const snap = JSON.parse(JSON.stringify(S.local));
  idbSet('local', snap).then(async ok => {
    if (!ok && IDB.ok) { try { IDB.db && IDB.db.close(); } catch (e) { /* brak */ } IDB.db = null; ok = await idbSet('local', snap); }   // ponowna próba z nowym połączeniem
    IDB.lastOk = ok;
    if (!ok && IDB.ok && !S._lsFullOk) { busyPill('⚠︎ Nie udało się zapisać w bazie przeglądarki'); setTimeout(() => busyPill(), 6000); }
  });
  S._lsFullOk = false;
  const put = () => localStorage.setItem(LS_KEY, JSON.stringify(S.local));
  try { put(); S._lsFullOk = true; return true; } catch (e) { /* brak miejsca – zwalniam */ }
  if (IDB.ok) { try { localStorage.removeItem('kt_home'); localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(LIGHT_KEYS.filter(k => k in S.local).map(k => [k, S.local[k]])))); return true; } catch (e) { /* dalej */ } }
  try { localStorage.removeItem('kt_home'); put(); return true; } catch (e) { /* dalej */ }
  try {
    const keep = Object.entries(S.local.predlog || {}).filter(([id]) => S.want.has(id)).concat(Object.entries(S.local.predlog || {}).sort((a, b) => b[1][0] - a[1][0]).slice(0, 800));
    S.local.predlog = Object.fromEntries(keep); S.local.opened = {}; put(); return true;
  } catch (e) { /* dalej */ }
  try { for (const k of Object.keys(localStorage)) if (k !== LS_KEY && k !== 'kinoteka.sync') localStorage.removeItem(k); put(); return true; } catch (e) { /* dalej */ }
  try { S.local.predlog = {}; S.local.imp = {}; S.local.opened = {}; S.local.openN = {}; S.local.srcLog = {}; put(); return true; } catch (e) { /* dalej */ }
  let err = '';
  try { localStorage.setItem('kt_probe', 'x'); localStorage.removeItem('kt_probe'); } catch (e) { err = 'nawet 1 bajt się nie mieści – pamięć telefonu jest pełna'; }
  const kb = Math.round(JSON.stringify(S.local).length / 1024);
  const big = Object.entries(S.local).map(([k, v]) => [k, JSON.stringify(v || '').length]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => k + ' ' + Math.round(n / 1024) + 'KB').join(', ');
  S.storeErr = `dane ${kb} KB (największe: ${big})${err ? ' · ' + err : ''}`;
  if (typeof busyPill === 'function') { busyPill('⚠︎ Ocena NIE zapisana: ' + S.storeErr); setTimeout(() => busyPill(), 15000); }
  return false;
}
function saveLocal() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    S.local.filters = S.f;
    persistLocal();
    if (typeof syncSoon === 'function') syncSoon();
  }, 150);
}

/* ------------------------------------------------------------------ pomocnicze */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (x, d = 1) => x == null ? '–' : Number(x).toFixed(d).replace('.', ',');
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;   // tytuły pisane po japońsku, chińsku, koreańsku
/* Oceniasz w pełnych punktach: prognoza 8,3 przy Twojej 8 to trafienie (zaokrąglenie). */
const pRound = p => p == null ? null : Math.max(1, Math.min(10, Math.round(p)));
const kfmt = n => n >= 1e6 ? fmt(n / 1e6) + ' mln' : n >= 1e3 ? Math.round(n / 1e3) + ' tys.' : String(n);
const genreName = id => (S.meta.genres || {})[id] || '';
const provInfo = id => (S.meta.providers || {})[id];
const today = () => new Date().toISOString().slice(0, 10);

async function getVer(url, v) {
  const r = await fetch(url + '?v=' + v);
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
}
async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
}

/* ------------------------------------------------------------------ dane */
async function load() {
  loadLocal();
  try { const v = await idbGet('local'); if (v && (v._ts || 0) >= (S.local._ts || 0)) { Object.assign(S.local, dedupeLocal(v)); S.f = Object.assign(DEFAULT_F(), S.local.filters || {}); } } catch (e) { /* brak bazy */ }
  backupDaily();
  try { syncDot(); } catch (e) { /* brak */ }
  // 10. szybki start: od razu ostatnio policzony ekran „Dla Ciebie”, przeliczenie w tle
  try { const c = localStorage.getItem('kt_home'); if (c && S.tab === 'rec' && !location.search) { $('#view').innerHTML = c; const p = document.createElement('div'); p.className = 'boot-pill'; p.id = 'bootPill'; p.textContent = 'Odświeżam rekomendacje…'; document.body.appendChild(p); } } catch (e) { /* brak */ }
  try {
    const meta = await getJSON('data/meta.json'), ver = encodeURIComponent(meta.updated || '');   // 10. katalog wersjonowany – bez zmian = z pamięci, bez pobierania
    const [cat, me] = await Promise.all([getVer('data/catalog.json', ver), getVer('data/me.json', ver)]);
    S.cat = cat; S.meta = meta; S.me = me;
    try { S.critics = await getJSON('data/critics.json'); } catch (e) { S.critics = []; }
  } catch (e) {
    $('#view').innerHTML = `<div class="empty">Brak danych katalogu.<br><small>Pierwsza aktualizacja w GitHub Actions jeszcze się nie zakończyła albo brakuje klucza TMDB.</small></div>`;
    return;
  }
  if (!S.cat.length) {
    let st = {}; try { st = await getJSON('data/status.json'); } catch (e) { /* brak */ }
    $('#view').innerHTML = `<div class="empty">Katalog jest jeszcze pusty.<br><small>${esc((st.notes || []).join(' ') || 'Aktualizacja danych trwa albo się nie powiodła.')}</small><br><br><small>Oceny z Filmwebu: ${st.filmweb?.ratings ?? '–'} · TMDB: ${st.tmdb_ok ? 'OK' : 'błąd'}</small></div>`;
    return;
  }
  for (const t of S.cat) S.byId.set(t.id, t);
  seedTaste();
  try { navigator.storage?.persist?.(); } catch (e) { /* brak */ }
  try {   // dane przeniesione z Safari (jednorazowo, łączone – nic nie ginie)
    const sd = await getJSON('seed/local.json');
    S.seed = sd && sd.local || null;   // stałe źródło – wczytywane przy każdym starcie, jak oceny z Filmwebu
    if (sd && sd.id && !(S.local.seeds || {})[sd.id]) { Object.assign(S.local, mergeLocal(S.local, sd.local)); S.local.seeds = { ...(S.local.seeds || {}), [sd.id]: today() }; saveLocal(); }
  } catch (e) { /* brak pliku */ }
  trackFilmwebChanges();
  mergeRatings();
  { const t0 = performance.now(); buildModel(); dbg('buildModel ' + Math.round(performance.now() - t0) + ' ms'); }
  if (/audit/.test(location.search)) setTimeout(auditModel, 1500);
  render();
  { const m = location.hash.match(/^#t=([mt]\d+)/); if (m && S.byId.has(m[1])) setTimeout(() => { openDetail(m[1]); history.replaceState(null, '', location.pathname + location.search); }, 300); }
  setTimeout(() => { updateBell(); syncNow(true); }, 400);
}

/* ?dbg w adresie: panel z błędami i czasami obliczeń (diagnostyka) */
function dbg(m) {
  if (!/dbg|audit/.test(location.search)) return;
  let el = document.getElementById('dbg'); if (!el) { el = document.createElement('pre'); el.id = 'dbg'; el.style.cssText = 'position:fixed;left:0;right:0;bottom:60px;max-height:40vh;overflow:auto;background:#000c;color:#0f0;font:11px monospace;z-index:99;margin:0;padding:6px;white-space:pre-wrap'; document.body.appendChild(el); }
  el.textContent += m + '\n';
}
if (/dbg/.test(location.search)) { window.addEventListener('error', e => dbg('ERR ' + e.message + ' @' + e.lineno)); const cw = console.warn; console.warn = (...a) => { dbg('WARN ' + a.map(x => x && x.stack || String(x)).join(' ')); cw(...a); }; }

/* ?audit – audyt: każdy element modelu wyłączany po kolei, walidacja 5-krotna na Twoich ocenach */
async function auditModel() {
  const real = trainingSamples(), n = real.length, F = 5, fold = real.map((_, i) => (i * 7919 + 3) % F);
  const V = /audit=em/.test(location.search) ? [['obecne', {}], ['treść: tylko podobieństwa (bez 8 osi)', { em: 'sim' }], ['treść: tylko oceny podobnych', { em: 'knn' }], ['bez treści opisów', { noEm: 1 }]] : [['obecne', {}], ['bez treści opisów', { noEm: 1 }], ['bez bliźniaków', { noTw: 1 }], ['bez cech seriali', { noTv: 1 }],
    ['bez słabych sygnałów', { noWeak: 1 }], ['bez limitu widzów+2,6', { noCap: 1 }], ['bez ostrożności epoka/region', { noShr: 1 }],
    ['ostrożność mocniejsza', { shr: [40, 25] }], ['ostrożność słabsza', { shr: [12, 8] }], ['limit widzów+2,0', { cap: 2 }], ['limit widzów+3,2', { cap: 3.2 }]];
  dbg(`AUDYT: ${n} ocen, ${F} części. MAE = błąd w pełnych punktach, traf = dokładna ocena, top = Twoje 9–10 w górnych 10%, stare/Azja = średnie zawyżenie`);
  const res = [];
  for (const [name, fl] of V) {
    S.audit = fl; for (const t of S.cat) t._d = null;
    const P = new Array(n);
    for (let f = 0; f < F; f++) {
      await new Promise(r => setTimeout(r, 0));
      const trn = real.filter((_, i) => fold[i] !== f), mu = trn.reduce((a, s) => a + s.r, 0) / trn.length;
      const m = train(fl.noWeak ? trn : [...trn, ...weakSamples(mu)]);
      const ce = {}, cr = {}; for (const s of trn) { ce[eraOf(s.t)] = (ce[eraOf(s.t)] || 0) + 1; const r = regionOf(s.t) || 'x'; cr[r] = (cr[r] || 0) + 1; }
      const [kE, kR] = fl.shr || [25, 15], g = (c, k) => c >= k ? 1 : .45 + .55 * c / k;
      real.forEach((s, i) => {
        if (fold[i] !== f) return;
        let p = m.predict(s.t).p; const q = quality(s.t);
        if (q && !fl.noCap) p = Math.min(p, q + (fl.cap || 2.6));
        p = adjP(s.t, p);
        if (!fl.noShr && p > mu) p = mu + (p - mu) * g(ce[eraOf(s.t)] || 0, kE) * g(cr[regionOf(s.t) || 'x'] || 0, kR);
        P[i] = p;
      });
    }
    const y = real.map(s => s.r0 ?? s.r), mae = P.reduce((a, p, i) => a + Math.max(0, Math.abs(p - y[i]) - .5), 0) / n;
    const hit = P.filter((p, i) => Math.round(p) === y[i]).length / n;
    const top = P.map((p, i) => [p, y[i]]).sort((a, b) => b[0] - a[0]).slice(0, Math.ceil(n / 10)); const prec = top.filter(x => x[1] >= 9).length / top.length;
    const bias = sel => { const ix = real.map((s, i) => i).filter(i => sel(real[i].t)); return ix.length ? [ix.reduce((a, i) => a + P[i] - y[i], 0) / ix.length, ix.length] : [0, 0]; };
    const [bo, no] = bias(t => t.y && t.y < 1970), [ba, na] = bias(t => regionOf(t) === 'asia');
    res.push({ name, mae, hit, prec, bo, ba });
    dbg(`${name.padEnd(30)} MAE ${mae.toFixed(3)} · traf ${(hit * 100).toFixed(1)}% · top ${(prec * 100).toFixed(0)}% · stare(${no}) ${bo >= 0 ? '+' : ''}${bo.toFixed(2)} · Azja(${na}) ${ba >= 0 ? '+' : ''}${ba.toFixed(2)}`);
  }
  S.audit = null; for (const t of S.cat) t._d = null;
  S.auditRes = res; dbg('AUDYT gotowy');
}

/* Historia zmian ocen: {id: [[ocena, data, źródło], ...]} – nic nie ginie przy zmianie */
function histPush(id, r, date, src) {
  const H = S.local.rhist = S.local.rhist || {}, h = H[id] = H[id] || [];
  const last = h[h.length - 1];
  if (last && last[0] === r) return;
  h.push([r, date || today(), src]);
}
function trackFilmwebChanges() {   // oceny zmienione na Filmwebie od ostatniego otwarcia
  const snap = S.local.fwSnap, now = {};
  for (const r of S.me.ratings || []) if (r.id && r.r) now[r.id] = [r.r, r.date];
  if (snap) for (const [id, [r, d]] of Object.entries(now)) {
    const old = snap[id];
    if (old != null && old !== r) { if (!(S.local.rhist || {})[id]) histPush(id, old, '', 'fw'); histPush(id, r, d || today(), 'fw'); }
    else if (old == null && (S.local.rhist || {})[id]) histPush(id, r, d || today(), 'fw');
  }
  S.local.fwSnap = Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v[0]]));
  saveLocal();
}
function mergeRatings() {
  S.myRatings.clear();
  for (const [id, r] of Object.entries((S.seed || {}).ratings || {})) if (!S.local.ratings[id]) S.local.ratings[id] = r;
  for (const [id, v] of Object.entries((S.seed || {}).want || {})) if (!(id in S.local.want)) S.local.want[id] = v;
  for (const r of S.me.ratings || []) if (r.id && r.r) S.myRatings.set(r.id, { r: r.r, date: r.date || '2000-01-01', src: 'fw', fav: r.fav });
  for (const [id, r] of Object.entries(S.local.ratings)) {
    const cur = S.myRatings.get(id);
    if (!cur || (r.date || '') >= (cur.date || '')) S.myRatings.set(id, { r: r.r, date: r.date, src: 'app' });
  }
  applyFwImport();
  S.want = new Set([...(S.me.want || []).filter(w => w.id).map(w => w.id), ...Object.keys(S.local.want).filter(k => S.local.want[k])]);
  for (const k of Object.keys(S.local.want)) if (S.local.want[k] === false) S.want.delete(k);
  for (const id of [...S.want]) if (S.myRatings.has(id)) S.want.delete(id);   // ocenione znika z „Chcę obejrzeć”
}

/* ================================================================== MODEL
   Przewidywana ocena = regresja grzbietowa (z wagami) na:
     • jakości tytułu wg portali (IMDb, Filmweb, TMDB, krytycy RT/Metacritic),
     • gust podobnych widzów (MovieLens – pole cf z automatu),
     • Twoim guście w grupach cech: gatunki, tematy, motywy, reżyserzy, scenarzyści,
       aktorzy, kraje, regiony, język, dekada – OSOBNO dla filmów i seriali
       (z „pożyczaniem" gustu z drugiego typu, gdy danych mało),
     • podobieństwie do tytułów, które oceniłeś (kNN).
   Dane uczące: Twoje oceny (świeższe ważą więcej) + słabe sygnały z „Chcę zobaczyć",
   „Nie dla mnie" i Twoich deklaracji. Cechy liczone metodą leave-one-out,
   a siła wygładzania dobierana automatycznie walidacją krzyżową.            */

const GROUPS = ['g', 'p', 'h', 'k', 'd', 'w', 'a', 'c', 'r', 'l', 'y'];
const BASE_LAMBDA = { p: 5, g: 6, h: 5, k: 4, d: 1.5, w: 1.5, a: 2.5, c: 5, r: 5, l: 6, y: 8 };
const SIMW = { p: 1.4, g: 1, h: 1.5, k: 1, d: 4, w: 3, a: 1.2, c: .4, r: .6, l: .5, y: .5, t: .3 };
const TYPE_POOL = 4;   // ile „wirtualnych ocen" pożycza gust drugiego typu (film↔serial)
let LAMBDA = { ...BASE_LAMBDA };
let RIDGE = 4;

const REGION = { PL: 'pl', GB: 'uk', IE: 'uk', US: 'us', CA: 'ang', AU: 'ang', NZ: 'ang',
  JP: 'asia', KR: 'asia', CN: 'asia', HK: 'asia', TW: 'asia', IN: 'asia', TH: 'asia', ID: 'asia', PH: 'asia', VN: 'asia',
  MX: 'latam', AR: 'latam', BR: 'latam', CL: 'latam', CO: 'latam', PE: 'latam', UY: 'latam', CU: 'latam',
  IR: 'me', IL: 'me', TR: 'me', LB: 'me', EG: 'me', SA: 'me', AE: 'me', JO: 'me', PS: 'me',
  RU: 'east', UA: 'east', BY: 'east', GE: 'east', KZ: 'east', AM: 'east', AZ: 'east' };
const EU = 'FR DE IT ES PT NL BE LU AT CH DK SE NO FI IS CZ SK HU RO BG GR HR SI RS BA ME MK AL LT LV EE MT CY'.split(' ');
EU.forEach(c => REGION[c] = 'eu');
const REGION_NAMES = { pl: 'kino polskie', eu: 'kino europejskie', uk: 'kino brytyjskie/irlandzkie', us: 'kino amerykańskie',
  ang: 'Kanada/Australia', asia: 'kino azjatyckie', latam: 'Ameryka Łacińska', me: 'Bliski Wschód', east: 'Europa Wschodnia', other: 'inne kraje' };

const THEMES = [
  ['war', 'wojna', /\b(war|world war|soldier|military|battle|nazi|holocaust|army|resistance|occupation)\b/i],
  ['history', 'historia', /(histor|period piece|\d{2}th century|medieval|ancient|royal|king|queen|empire|biograph)/i],
  ['politics', 'polityka i władza', /(politic|president|election|government|corruption|dictator|spy|espionage|\bcia\b|kgb|cold war|totalitarian|communis|propaganda)/i],
  ['spy', 'szpiedzy i wywiad', /(\bspy\b|spies|spying|espionage|secret agent|secret service|intelligence|\bmi6\b|\bmi5\b|\bkgb\b|\bcia\b|\bstasi\b|mossad|double agent|undercover|\bmole\b|defector|cold war|surveillance|covert|sleeper agent)/i],
  ['terror', 'terroryzm', /(terroris|hostage|bombing|counterterror|counter-terror|jihad|hijack)/i],
  ['superhero', 'superbohaterowie', /(superhero|super hero|marvel cinematic|marvel comics|dc comics|dc extended|based on comic|comic book|superpower|super power)/i],
  ['crime', 'kryminał i śledztwo', /(crime|murder|detective|police|gangster|mafia|heist|serial killer|investigat|drug|cartel|robbery|thief)/i],
  ['law', 'prawo i sąd', /(lawyer|court|trial|justice|prison|attorney|judge)/i],
  ['family', 'rodzina', /(family|father|mother|daughter|\bson\b|marriage|divorce|parent|sibling|brother|sister|grandparent)/i],
  ['love', 'miłość i związki', /(love|romance|relationship|affair|wedding|couple|dating)/i],
  ['youth', 'dorastanie', /(coming of age|teenager|high school|youth|adolescen|childhood|boarding school)/i],
  ['money', 'biznes i pieniądze', /(business|corporat|wall street|money|banker|financ|capitalis|startup|wealth|real estate|company|ceo|stock market)/i],
  ['society', 'problemy społeczne', /(poverty|social|working class|immigra|refugee|racism|inequality|class differences|discrimination|feminis)/i],
  ['psyche', 'psychologia', /(psycholog|mental|depress|obsess|identity|trauma|grief|loneliness|addiction|alcoholism|guilt|midlife)/i],
  ['scifi', 'science fiction', /(space|alien|future|dystop|time travel|robot|artificial intelligence|virtual reality|cyberpunk|post-apocalyptic)/i],
  ['fantasy', 'fantastyka', /(magic|fantasy|dragon|wizard|myth|supernatural|fairy tale|witch)/i],
  ['horror', 'groza', /(horror|ghost|zombie|vampire|demon|haunted|slasher|possession|exorcism)/i],
  ['art', 'sztuka i muzyka', /(music|musician|artist|painter|writer|novelist|filmmaking|theat|dance|singer|band|jazz|photograph)/i],
  ['sport', 'sport', /(sport|football|soccer|boxing|baseball|basketball|racing|olympic|tennis|chess)/i],
  ['faith', 'wiara i religia', /(religio|church|priest|faith|\bgod\b|catholic|\bnun\b|bible|monastery)/i],
  ['adventure', 'przygoda i przetrwanie', /(survival|wilderness|adventure|journey|road trip|expedition|mountain|ocean|island|desert)/i],
  ['satire', 'satyra i czarny humor', /(satire|parody|dark comedy|black comedy|absurd|farce)/i],
  ['book', 'adaptacje literatury', /(based on novel|based on book|literary adaptation|based on play|based on short story)/i],
  ['truth', 'prawdziwe historie', /(based on true story|true crime|based on real|real events)/i],
  ['medicine', 'medycyna', /(doctor|hospital|disease|medical|nurse|cancer|epidemic|pandemic|surgeon)/i],
  ['media', 'media i technologia', /(journalis|media|internet|social media|television|hacker|reporter|newspaper)/i],
  ['smalltown', 'prowincja', /(small town|village|rural|countryside|farm)/i],
];
const THEME_NAMES = Object.fromEntries(THEMES.map(([k, n]) => [k, n]));
const KW_THEMES = new Map();
function kwThemes(kid) {
  if (KW_THEMES.has(kid)) return KW_THEMES.get(kid);
  const name = (S.meta.keywords || {})[kid] || '';
  const out = name ? THEMES.filter(([, , rx]) => rx.test(name)).map(x => x[0]) : [];
  KW_THEMES.set(kid, out);
  return out;
}

function regionOf(t) {
  const c = (t.c || [])[0];
  return c ? (REGION[c] || 'other') : null;
}

/* cechy tytułu (bez typu); typ film/serial obsługiwany osobno */
const BILL = [1, 1, .8, .6, .5];
function fwt(t, f) {   // 4. waga roli: pierwszy plan liczy się bardziej niż epizod (tylko gdy walidacja to potwierdza)
  if (!S.billW || f[0] !== 'a') return 1;
  const i = (t.a || []).indexOf(f.slice(1)); return i < 0 ? 1 : BILL[i] ?? .5;
}
function feats(t) {
  if (t._f) return t._f;
  const f = new Set();
  for (const g of t.g || []) f.add('g' + g);
  for (const g of t.fg || []) f.add('p' + g);   // gatunki Filmwebu (np. dramat sądowy, szpiegowski)
  for (const k of t.k || []) { f.add('k' + k); for (const h of kwThemes(String(k))) f.add('h' + h); }
  for (const d of t.d || []) f.add('d' + d);
  for (const w of (t.w || []).slice(0, 3)) f.add('w' + w);
  for (const a of (t.a || []).slice(0, 5)) f.add('a' + a);
  for (const c of (t.c || []).slice(0, 2)) { f.add('c' + c); f.add('r' + (REGION[c] || 'other')); }
  if (t.lang) f.add('l' + t.lang);
  if (t.y) f.add('y' + Math.floor(t.y / 10) * 10);
  t._f = [...f];
  let n = 0; for (const x of t._f) n += SIMW[x[0]] || 1;
  t._fn = n + SIMW.t;
  return t._f;
}
const typ = t => t.id[0];   // 'm' | 't'

let NORM;
function computeNorms() {
  const acc = { ir: [], fr: [], tr: [], rt: [], mc: [], lv: [], cf: [] };
  for (const t of S.cat) {
    if (t.ir) acc.ir.push(t.ir); if (t.fr) acc.fr.push(t.fr); if (t.tv > 30) acc.tr.push(t.tr);
    if (t.rt != null) acc.rt.push(t.rt); if (t.mc != null) acc.mc.push(t.mc);
    if (t.cf != null) acc.cf.push(t.cf);
    acc.lv.push(Math.log10(1 + (t.iv || t.tv || 0)));
  }
  const st = a => { const m = a.reduce((s, x) => s + x, 0) / Math.max(1, a.length); const v = a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length); return [m, Math.sqrt(v) || 1]; };
  NORM = Object.fromEntries(Object.entries(acc).map(([k, a]) => [k, st(a)]));
}
function zq(t, k, val) { const v = val ?? t[k]; return v == null ? null : (v - NORM[k][0]) / NORM[k][1]; }

function dense(t) {
  if (t._d) return t._d;
  const zi = zq(t, 'ir'), zf = zq(t, 'fr'), zt = t.tv > 30 ? zq(t, 'tr') : null, zr = zq(t, 'rt'), zm = zq(t, 'mc');
  const avail = [zi, zf, zt].filter(x => x != null);
  const q = avail.length ? avail.reduce((a, b) => a + b, 0) / avail.length : 0;
  const crit = [zr, zm].filter(x => x != null);
  const qc = crit.length ? crit.reduce((a, b) => a + b, 0) / crit.length : q;
  const yr = t.y ? (t.y - 2005) / 15 : 0;
  const cfw = t.cfs ? Math.min(1, t.cfs / 3) : 0;   // pewność sygnału MovieLens
  t._d = [
    zi ?? q, zf ?? q, qc - q,
    zq(t, 'lv', Math.log10(1 + (t.iv || t.tv || 0))),
    yr, typ(t) === 't' ? 1 : 0, t.len ? Math.min(3, t.len / 60) - 1.8 : 0,
    (t.aw || []).length ? 1 : 0,
    t.cf != null ? t.cf * cfw : 0, t.cf != null ? cfw : 0,
    zr != null ? zr - (zi ?? q) : 0, zm != null ? zm - (zi ?? q) : 0,    // krytycy vs publiczność
    heavinessRaw(t),
    critSignal(t) ?? 0, t.cra ? (t.cra - 6.5) / 1.2 : 0,
    ...extraDense(t),
  ];
  return t._d;
}

/* Deklaracje użytkownika -> pseudo-obserwacje na cechach */
function declPriors() {
  const out = new Map();
  rejectPriors(out);   // klucz cechy (z prefiksem typu lub bez) -> [suma, liczba]
  const d = S.local.decl || {};
  for (const [key, v] of Object.entries(d)) {   // key: "m|rEU" / "t|hpolitics" / "*|g18"
    if (!v) continue;
    out.set(key, [v * 0.8 * 3, 3]);
  }
  return out;
}

/** Trenuje model na [{t, r, w}] ; zwraca obiekt z predict(t, selfIdx). */
function train(samples, opt = {}) {
  const lam = opt.lambda || LAMBDA, ridgeL = opt.ridge || RIDGE;
  const n = samples.length;
  const W = samples.map(s => s.w ?? 1);
  // Krok 1: liniowa baza na cechach gęstych
  const X1 = samples.map(s => [1, ...dense(s.t)]);
  const w1 = ridge(X1, samples.map(s => s.r), 3, W);
  const e = samples.map((s, i) => s.r - dot(X1[i], w1));
  // Krok 2: statystyki odchyleń – wspólne i osobne dla filmów/seriali
  const sum = new Map(), cnt = new Map(), post = new Map();
  const add = (k, v, c) => { sum.set(k, (sum.get(k) || 0) + v); cnt.set(k, (cnt.get(k) || 0) + c); };
  samples.forEach((s, i) => {
    const ty = typ(s.t);
    for (const f of feats(s.t)) {
      const wf = (s.ag ? (s.ag.has(f[0]) ? 2.2 : .7) : 1) * fwt(s.t, f);   // „Co zdecydowało?” – wskazane grupy cech uczą mocniej; aktor wg roli
      add(f, e[i] * W[i] * wf, W[i] * wf); add(ty + '|' + f, e[i] * W[i] * wf, W[i] * wf);
      if (s.real !== false) { let p = post.get(f); if (!p) post.set(f, p = []); p.push(i); }
    }
  });
  for (const [k, [sv, c]] of declPriors()) {
    if (k.startsWith('*|')) { add(k.slice(2), sv, c); add('m|' + k.slice(2), sv, c); add('t|' + k.slice(2), sv, c); }
    else { add(k, sv, c); add(k.slice(2), sv * .5, c * .5); }
  }
  const groupScores = (t, self) => {
    const ty = typ(t);
    const gs = Object.fromEntries(GROUPS.map(g => [g, [0, 0]]));
    const contrib = [];
    const sw = self != null ? W[self] : 0, se = self != null ? e[self] * sw : 0;
    for (const f of feats(t)) {
      let s = sum.get(f) || 0, c = cnt.get(f) || 0;
      let st = sum.get(ty + '|' + f) || 0, ct = cnt.get(ty + '|' + f) || 0;
      if (self != null && c && post.get(f)?.includes(self)) { s -= se; c -= sw; st -= se; ct -= sw; }
      if (c <= 0.01) continue;
      const g = f[0], L = lam[g];
      const shared = s / (c + L);
      const a = (st + TYPE_POOL * shared) / (ct + TYPE_POOL + L * .5);   // gust dla tego typu, ściągany do wspólnego
      const bw = fwt(t, f); gs[g][0] += a * bw; gs[g][1] += bw;
      contrib.push([f, a, ct, c]);
    }
    // kNN – ważone podobieństwo Jaccarda (+ premia za ten sam typ)
    const ov = new Map();
    for (const f of feats(t)) {
      const p = post.get(f); if (!p) continue;
      const w = SIMW[f[0]] || 1;
      for (const i of p) if (i !== self) ov.set(i, (ov.get(i) || 0) + w);
    }
    const sims = [];
    for (const [i, o] of ov) {
      const same = typ(samples[i].t) === ty ? SIMW.t : 0;
      const sim = (o + same) / (t._fn + samples[i].t._fn - o - same);
      if (sim > .08) sims.push([sim, i]);
    }
    sims.sort((a, b) => b[0] - a[0]);
    let ns = 0, ds = 0, ev = 0;
    for (const [sim, i] of sims.slice(0, 25)) { const w = sim * sim * W[i]; ns += w * e[i]; ds += w; ev += sim; }
    const knn = ns / (ds + .15);
    const v = GROUPS.map(g => gs[g][1] ? gs[g][0] / Math.sqrt(gs[g][1]) : 0);
    return { v: [...v, knn], contrib, sims: sims.slice(0, 5), evidence: ev };
  };
  // Krok 3: końcowa regresja na [gęste + grupy + kNN] z cechami LOO
  const X2 = samples.map((s, i) => [1, ...dense(s.t), ...groupScores(s.t, i).v]);
  const w2 = ridge(X2, samples.map(s => s.r), ridgeL, W);
  const gbK = opt.gb ?? GB;
  const gb = gbK > 0 && samples.length >= 60 ? gbdtFit(X2, samples.map((s, i) => s.r - dot(X2[i], w2)), W) : null;
  const resid = samples.map((s, i) => s.r - dot(X2[i], w2) - (gb ? gbK * gb(X2[i]) : 0)).filter((_, i) => samples[i].real !== false);
  const sigma = Math.sqrt(resid.reduce((a, x) => a + x * x, 0) / Math.max(1, resid.length));
  const predict = (t, self) => {
    const gsr = groupScores(t, self), x = [1, ...dense(t), ...gsr.v];
    const p = Math.max(1, Math.min(10, dot(x, w2) + (gb ? gbK * gb(x) : 0)));
    // niepewność: mniej dowodów (podobnych ocenionych, znanych cech) => szerzej
    const unc = sigma * (0.6 + 0.8 / Math.sqrt(1 + gsr.evidence + gsr.contrib.length / 6));
    return { p, gsr, unc };
  };
  return { w2, predict, samples, e, sigma };
}

function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * (b[i] || 0); return s; }
function ridge(X, y, lam, W) {
  const d = X[0]?.length || 1, A = Array.from({ length: d }, () => new Float64Array(d)), b = new Float64Array(d);
  for (let r = 0; r < X.length; r++) {
    const x = X[r], w = W ? W[r] : 1;
    for (let i = 0; i < d; i++) { b[i] += w * x[i] * y[r]; for (let j = 0; j < d; j++) A[i][j] += w * x[i] * x[j]; }
  }
  for (let i = 1; i < d; i++) A[i][i] += lam;
  A[0][0] += 1e-6;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < d; c++) {
    let piv = c; for (let r = c + 1; r < d; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const v = M[c][c] || 1e-9;
    for (let r = 0; r < d; r++) if (r !== c) { const k = M[r][c] / v; for (let j = c; j <= d; j++) M[r][j] -= k * M[c][j]; }
  }
  return M.map((row, i) => row[d] / (row[i] || 1e-9));
}

/* Waga świeżości: ocena sprzed 4 lat liczy się ~60% w porównaniu z dzisiejszą */
function recencyW(date, half) {
  if (!date || date < '2001') return .7;
  const years = (Date.now() - Date.parse(date)) / 3.15e10;
  return .45 + .55 * Math.exp(-Math.max(0, years) / (half || HALF));
}

/** Prawdziwe oceny (opcjonalnie tylko sprzed daty) */
/* „Więcej takich jak…” – podobieństwo do 1–3 wzorców (cechy ważone + ton + epoka), z domieszką dopasowania do Ciebie */
function simTo(a, t) {
  const fa = a._fs || (feats(a), a._fs = new Set(a._f)); let o = 0;
  for (const f of feats(t)) if (fa.has(f)) o += SIMW[f[0]] || 1;
  const same = typ(a) === typ(t) ? SIMW.t : 0;
  const jac = (o + same) / (a._fn + t._fn - o - same);
  const tone = 1 - Math.abs(heaviness(a) - heaviness(t)) / 2;
  const era = a.y && t.y ? Math.max(0, 1 - Math.abs(a.y - t.y) / 40) : .5;
  return jac * .7 + tone * .2 + era * .1;
}
function likeCached(id) {
  const k = id + ':' + S.preds.size + ':' + S.myRatings.size; S._likeC = S._likeC || {};
  if (!S._likeC[k]) { if (Object.keys(S._likeC).length > 20) S._likeC = {}; S._likeC[k] = likeResults([id]); }
  return S._likeC[k];
}
function likeResults(ids) {
  const A = ids.map(i => S.byId.get(i)).filter(Boolean); if (!A.length) return [];
  const out = [];
  for (const t of S.cat) {
    if (ids.includes(t.id) || S.myRatings.has(t.id) || S.local.hidden[t.id] || tasteBlocked(t)) continue;
    const sims = A.map(a => simTo(a, t)), sim = sims.reduce((x, y) => x + y, 0) / sims.length * .6 + Math.min(...sims) * .4;
    if (sim < .12) continue;
    const p = S.preds.get(t.id) ?? 6.5;
    out.push([sim * 10 + (p - 7) * .45 - famPenalty(t) * .5 + yearBonus(t) * .5, sim, t]);
  }
  out.sort((a, b) => b[0] - a[0]);
  const top = out.slice(0, 40), mx = top[0]?.[1] || 1;
  return top.map(([, sim, t]) => (t._like = Math.round(sim / mx * 100), t));
}
function openLike(addId) {
  S.like = S.like || [];
  if (addId && !S.like.includes(addId)) { S.like.push(addId); if (S.like.length > 3) S.like.shift(); }
  renderLike();
}
function renderLike() {
  const body = $('#sheet .sheet-body'); body.dataset.id = '';
  const q = (S.likeQ || '').toLowerCase();
  const best = [...S.myRatings.entries()].filter(([, r]) => r.r >= 9).sort((a, b) => b[1].r - a[1].r || (b[1].date || '').localeCompare(a[1].date || '')).map(([id, r]) => [S.byId.get(id), r.r]).filter(x => x[0]);
  const bestF = S.likeT ? best.filter(([t]) => typ(t) === S.likeT) : best;
  const sugg = q.length >= 2 ? search(q).slice(0, 12) : bestF.slice(0, S.likeAll ? 999 : 30).map(x => x[0]);
  const res = likeResults(S.like);
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button>
  <h2 style="font:700 28px var(--sfd);margin:4px 0 6px">Więcej takich jak…</h2>
  <div class="note">Wybierz od 1 do 3 tytułów-wzorców. Szukam podobnych tonem, tematem, twórcami i stylem – i dopasowanych do Ciebie.</div>
  <div class="f-chips" style="margin:10px 0">${S.like.map(id => `<button class="chip on" data-likex="${id}">${esc(S.byId.get(id)?.t || id)} ✕</button>`).join('') || '<span class="note" style="margin:0">Brak wzorców</span>'}</div>
  <input id="likeq" class="search" type="search" placeholder="Szukaj tytułu-wzorca…" value="${esc(S.likeQ || '')}" autocomplete="off">
  <div class="f-chips" style="margin:8px 0 4px">${sugg.filter(t => !S.like.includes(t.id)).map(t => { const r = S.myRatings.get(t.id)?.r; return `<button class="chip" data-likeadd="${t.id}">+ ${esc(t.t)}${r ? ` <small>${r}</small>` : t.y ? ` <small>${t.y}</small>` : ''}</button>`; }).join('')}</div>
  ${q.length < 2 ? `<div class="seg" style="margin:6px 0 8px">${[['', 'Wszystkie'], ['m', 'Filmy'], ['t', 'Seriale']].map(([k, l]) => `<button data-liket="${k}" class="${(S.likeT || '') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="note" style="margin:0 0 6px">Twoje 10 i 9 (${bestF.length}), od dziesiątek.${bestF.length > 30 && !S.likeAll ? ' <button class="linkbtn" data-likeall>Pokaż wszystkie ›</button>' : ''}</div>` : ''}
  ${res.length ? `<div class="section-h">Podobne · ${res.length}</div>${list(res, 'like')}` : ''}`;
  $('#sheet').hidden = false;
}

/* Co zdecydowało o ocenie → które grupy cech mają się z tej oceny uczyć mocniej */
const ASPECTS = {
  temat: ['Temat', ['h', 'k']], fabula: ['Scenariusz i fabuła', ['w', 'k']], rezyseria: ['Reżyseria', ['d']],
  aktorzy: ['Aktorstwo', ['a']], klimat: ['Klimat i zdjęcia', ['c', 'r', 'l', 'y']], gatunek: ['Gatunek', ['g']],
  tempo: ['Tempo', ['g', 'y']], zakonczenie: ['Zakończenie', ['w', 'd']],
};
function aspectsHTML(id) {
  const mine = S.myRatings.get(id); if (!mine) return '';
  const cur = new Set((S.local.aspects || {})[id] || []), good = mine.r >= (S.mu || 7);
  return `<div class="surp"><span>${good ? 'Co zdecydowało, że Ci się podobał?' : 'Co zawiodło?'} <small>(możesz kilka)</small></span>
    <div class="f-chips">${Object.entries(ASPECTS).map(([k, [l]]) => `<button class="chip${cur.has(k) ? ' on' : ''}" data-asp="${k}">${l}</button>`).join('')}</div></div>`;
}
function aspectStats() {
  const c = {}, A = S.local.aspects || {};
  for (const [id, as] of Object.entries(A)) { const r = S.myRatings.get(id); if (!r) continue; for (const a of as) { c[a] = c[a] || [0, 0]; c[a][r.r >= (S.mu || 7) ? 0 : 1]++; } }
  return Object.entries(c).sort((a, b) => b[1][0] + b[1][1] - a[1][0] - a[1][1]);
}
function trainingSamples(beforeDate) {
  const out = [], adj = duelAdjust();
  for (const [id, r] of S.myRatings) {
    const t = S.byId.get(id);
    const sp = (S.local.surp || {})[id];   // zaskoczenie po seansie: tytuł mówi o guście więcej, niż widać po etykietach
    const as = (S.local.aspects || {})[id], ag = as && as.length ? new Set(as.flatMap(a => ASPECTS[a]?.[1] || [])) : null;
    if (t && (!beforeDate || (r.date || '') < beforeDate)) out.push({ t, r: r.r + (adj[id] || 0), r0: r.r, date: r.date, id, ag, w: recencyW(r.date) * (sp ? 1.4 : sp === 0 ? 1.05 : 1) * (ag ? 1.15 : 1) * (S.bulkW && bulkDates().has(r.date) ? S.bulkW : 1) * (S.ipw ? ipwW(t) : 1) });
  }
  return S.normEra ? eraNormalize(out) : out;
}
/* 6. oceny wpisane hurtem (≥ 12 tego samego dnia, np. import) – data to nie dzień seansu, więc ważą mniej */
function bulkDates() {
  if (S._bulk && S._bulkN === S.myRatings.size) return S._bulk;
  const c = {}; for (const r of S.myRatings.values()) if (r.date) c[r.date] = (c[r.date] || 0) + 1;
  S._bulkN = S.myRatings.size; return S._bulk = new Set(Object.keys(c).filter(d => c[d] >= 12));
}
/* 7. korekta „oglądam to, co popularne”: oceny z rzadziej oglądanych przedziałów popularności ważą więcej */
function ipwW(t) {
  if (!S._ipw || S._ipwN !== S.myRatings.size) {
    const bin = x => Math.max(0, Math.min(12, Math.floor(Math.log10(1 + (x.iv || x.tv * 20 || 0)) * 2))), cat = Array(13).fill(1), mine = Array(13).fill(1);
    for (const x of S.cat) cat[bin(x)]++; for (const id of S.myRatings.keys()) { const x = S.byId.get(id); if (x) mine[bin(x)]++; }
    const cn = cat.reduce((a, b) => a + b), mn = mine.reduce((a, b) => a + b);
    S._ipw = { bin, w: cat.map((c, i) => Math.max(.6, Math.min(1.8, Math.sqrt((c / cn) / (mine[i] / mn))))) }; S._ipwN = S.myRatings.size;
  }
  return S._ipw.w[S._ipw.bin(t)];
}
/** Słabe sygnały: „Chcę zobaczyć" (+) i „Nie dla mnie" (−) */
function weakSamples(mu) {
  const out = [], K = S.weakK ?? 1, ret = () => (K !== 1 && out.forEach(s => s.w *= K), out);
  for (const id of S.want || []) { const t = S.byId.get(id); if (t && !S.myRatings.has(id)) out.push({ t, r: mu + .9, w: .25, id, real: false }); }
  const RW = { heavy: .5, light: .5, theme: .55, creator: .55, genre: .55, later: .1 };
  for (const id of Object.keys(S.local.hidden || {})) {
    const t = S.byId.get(id); if (!t || !S.local.hidden[id] || S.myRatings.has(id)) continue;
    const why = (S.local.rejects || {})[id];
    out.push({ t, r: mu - 2.2, w: why ? RW[why] ?? .45 : .45, id, real: false });
  }
  // 9. ciche sygnały: wielokrotnie pokazany i pomijany (−), otwierany, ale bez decyzji (+) – bardzo małe wagi
  const imp = S.local.imp || {}, op = S.local.opened || {}, on = S.local.openN || {};
  for (const [id, [days]] of Object.entries(imp)) {
    if (days < 6 || op[id] || S.want.has(id) || S.myRatings.has(id) || S.local.hidden[id]) continue;
    const t = S.byId.get(id); if (t) out.push({ t, r: mu - .6, w: Math.min(.1, .015 * days), id, real: false });
  }
  for (const id of Object.keys(op)) {
    if (S.want.has(id) || S.myRatings.has(id) || S.local.hidden[id]) continue;
    const t = S.byId.get(id); if (t) out.push({ t, r: mu + .3, w: (on[id] || 1) >= 3 ? .1 : .05, id, real: false });
  }
  return ret();
}

/* Autostrojenie: wybiera siłę wygładzania gustu i regularyzację pod Twoje dane (3-krotna CV) */
function autotune(real) {
  const key = 'v7:' + Math.floor(real.length / 10) + ':' + Math.floor(Object.keys(S.local.hidden || {}).length / 10) + ':' + Object.keys(S.local.decl || {}).length + ':' + Object.keys(S.local.taste || {}).length;
  const cached = S.local.tune;
  if (cached && cached.key === key) return cached;
  if (real.length < 40) return { key, scale: 1, ridge: 4 };
  let best = null;
  for (const scale of [.5, 1, 2]) for (const rl of [2, 5, 10]) {
    const lam = Object.fromEntries(Object.entries(BASE_LAMBDA).map(([k, v]) => [k, v * scale]));
    let err = 0, n = 0;
    for (let k = 0; k < 3; k++) {
      const test = real.filter((_, i) => i % 3 === k), trn = real.filter((_, i) => i % 3 !== k);
      const m = train(trn, { lambda: lam, ridge: rl });
      for (const s of test) { err += Math.abs(m.predict(s.t).p - s.r); n++; }
    }
    const mae = err / n;
    if (!best || mae < best.mae) best = { key, scale, ridge: rl, mae };
  }
  best.half = tuneHalf(real);
  // 2. skala ocen z epoki vs surowe oceny, 1. siła drzew (gradient boosting) – wybierane walidacją na Twoich ocenach
  const lam = Object.fromEntries(Object.entries(BASE_LAMBDA).map(([k, v]) => [k, v * best.scale]));
  const cv = (smp, gb) => { let err = 0, n = 0; for (let k = 0; k < 3; k++) { const test = smp.filter((_, i) => i % 3 === k), trn = smp.filter((_, i) => i % 3 !== k); const m = train(trn, { lambda: lam, ridge: best.ridge, gb }); for (const s of test) { err += Math.abs(m.predict(s.t).p - (s.r0 ?? s.r)); n++; } } return err / n; };
  const prevNorm = S.normEra; const errs = {};
  for (const norm of [false, true]) { S.normEra = norm; errs[norm] = cv(trainingSamples(), 0); }
  best.norm = errs[true] < errs[false] - .005; S.normEra = best.norm;
  const smp = trainingSamples(); best.gb = 0; let be = errs[best.norm];
  for (const g of [.5, 1]) { const e = cv(smp, g); if (e < be - .005) { be = e; best.gb = g; } }
  best.mae2 = be;
  // 6./7. oceny hurtowe i korekta popularności – zostają tylko, jeśli poprawiają trafność
  const pb = S.bulkW, pi = S.ipw; GB = best.gb;
  best.bulkW = 0; best.ipw = false;
  if (bulkDates().size) { S.bulkW = .6; const e = cv(trainingSamples(), best.gb); if (e < be - .004) { be = e; best.bulkW = .6; } S.bulkW = best.bulkW; }
  S.ipw = true; { const e = cv(trainingSamples(), best.gb); if (e < be - .004) { be = e; best.ipw = true; } } S.ipw = best.ipw;
  // 8. osobny model seriali: ile go domieszać do wspólnego (walidacja na Twoich serialach)
  best.tvA = 0; const smp2 = trainingSamples(), tvs = smp2.filter(s => typ(s.t) === 't');
  if (tvs.length >= 40) {
    const err = [0, 0, 0, 0], A = [0, .25, .5, .75];
    for (let k = 0; k < 3; k++) {
      const te = new Set(tvs.filter((_, i) => i % 3 === k)), mS = train(smp2.filter(s => !te.has(s)), { lambda: lam, ridge: best.ridge, gb: best.gb }), mT = train(tvs.filter(s => !te.has(s)), { lambda: lam, ridge: best.ridge, gb: 0 });
      for (const s of te) { const a = mS.predict(s.t).p, b = mT.predict(s.t).p; A.forEach((x, j) => err[j] += Math.abs((1 - x) * a + x * b - (s.r0 ?? s.r))); }
    }
    const j = err.indexOf(Math.min(...err)); if (err[j] < err[0] - .005 * tvs.length) best.tvA = A[j];
    best.tvGain = 1 - err[j] / err[0];
  }
  // 3. jak używać treści opisów: wszystko / bez 8 osi / tylko oceny podobnych / wcale – wybór walidacją
  const pe = S.emMode; let bm = 'sim', bmE = 1e9; best.emErr = {};
  for (const md of ['sim', 'all', 'knn', 'none']) { S.emMode = md; for (const t of S.cat) t._d = null; const e = cv(trainingSamples(), best.gb); best.emErr[md] = e; if (e < bmE - (md === 'sim' ? 0 : .003)) { bmE = e; bm = md; } }
  best.em = bm; S.emMode = bm; for (const t of S.cat) t._d = null;
  // 9. siła słabych sygnałów (chcę zobaczyć / nie dla mnie / ciche) – walidacja z nimi w treningu
  { const smp = trainingSamples(), mu = smp.reduce((a, x) => a + x.r, 0) / smp.length, pk = S.weakK; best.weakErr = {};
    for (const k of [1, .5, .2]) { S.weakK = k; const wk = weakSamples(mu); let e = 0;
      for (let f = 0; f < 3; f++) { const te = smp.filter((_, i) => i % 3 === f), m = train([...smp.filter((_, i) => i % 3 !== f), ...wk], { lambda: lam, ridge: best.ridge, gb: best.gb }); for (const x of te) e += Math.abs(m.predict(x.t).p - x.r); }
      best.weakErr[k] = e / smp.length; }
    best.weakK = +Object.entries(best.weakErr).sort((a, b) => a[1] - b[1] || b[0] - a[0])[0][0]; S.weakK = pk; }
  S.emMode = pe; for (const t of S.cat) t._d = null;
  // 4. waga aktorów wg kolejności w obsadzie – zostaje, jeśli poprawia trafność
  { const pb2 = S.billW; S.billW = false; const e0 = cv(trainingSamples(), best.gb); S.billW = true; const e1 = cv(trainingSamples(), best.gb); best.billW = e1 < e0 - .002; best.billErr = [+e0.toFixed(3), +e1.toFixed(3)]; S.billW = pb2; }
  best.mae3 = be; S.normEra = prevNorm; S.bulkW = pb; S.ipw = pi;
  S.local.tune = best; saveLocal();
  return best;
}

function buildModel() {
  computeNorms();
  HALF = (S.local.tune && S.local.tune.half) || 4;
  S.normEra = !!(S.local.tune && S.local.tune.norm); GB = (S.local.tune && S.local.tune.gb) || 0;
  S.bulkW = (S.local.tune && S.local.tune.bulkW) || 0; S.ipw = !!(S.local.tune && S.local.tune.ipw);
  S.emMode = (S.local.tune && S.local.tune.em) || 'sim'; S.weakK = (S.local.tune && S.local.tune.weakK) ?? 1; S.billW = !!(S.local.tune && S.local.tune.billW);
  S._cv = null; S._colFirst = null; for (const t of S.cat) t._d = null;
  let real = trainingSamples();
  S.preds.clear(); S.reasons.clear(); S.unc = new Map(); S._fam = null; S._uncQ = null; S.rank = null; S.ord = null;
  if (real.length < 15) { S.model = null; return; }
  const mu = real.reduce((a, s) => a + s.r, 0) / real.length;
  const tune = autotune(real);
  LAMBDA = Object.fromEntries(Object.entries(BASE_LAMBDA).map(([k, v]) => [k, v * tune.scale]));
  RIDGE = tune.ridge;
  S.tune = tune;
  GB = tune.gb || 0;
  S.weakK = tune.weakK ?? 1; S.billW = !!tune.billW;
  if ((tune.em || 'sim') !== S.emMode) { S.emMode = tune.em || 'sim'; for (const t of S.cat) t._d = null; real = trainingSamples(); }
  if ((tune.half && tune.half !== HALF) || !!tune.norm !== S.normEra || (tune.bulkW || 0) !== S.bulkW || !!tune.ipw !== S.ipw) { HALF = tune.half || HALF; S.normEra = !!tune.norm; S.bulkW = tune.bulkW || 0; S.ipw = !!tune.ipw; real = trainingSamples(); }
  const samples = [...real, ...weakSamples(mu)];
  const m = train(samples);
  S.model = m; S.mu = mu;
  const idx = new Map(samples.map((s, i) => [s.id, i]));
  let mT = null, idxT = null; S.tvA = tune.tvA || 0;
  if (S.tvA) { const ts = samples.filter(s => typ(s.t) === 't'); mT = train(ts, { gb: 0 }); idxT = new Map(ts.map((s, i) => [s.id, i])); }
  for (const t of S.cat) {
    t._rh = null;
    let { p, gsr, unc } = m.predict(t, idx.get(t.id));
    if (mT && typ(t) === 't') p = (1 - S.tvA) * p + S.tvA * mT.predict(t, idxT.get(t.id)).p;
    { const v = t.iv || t.tv * 20 || 0; if (v < 10000) unc *= 1 + .15 * (4 - Math.log10(1 + v)); }   // 7. nisza: mniej pewna prognoza
    const q = quality(t); if (q) p = Math.min(p, q + 2.6);   // bez skrajnych wystrzałów ponad ocenę widzów
    S.preds.set(t.id, p); S.reasons.set(t.id, gsr); S.unc.set(t.id, unc);
  }
  // siła Twoich reguł gustu – dobrana tak, by najlepiej tłumaczyła Twoje oceny (min. 0,5, bo to Twoja deklaracja)
  const hasRules = Object.values(S.local.taste || {}).some(Boolean);
  let best = [0, 1e9], base = null;
  for (const k of hasRules ? [0, .25, .5, .75, 1, 1.25, 1.5] : [0]) {
    let e = 0; for (const s of real) e += Math.abs(Math.max(1, Math.min(10, S.preds.get(s.id) + k * tasteAdj(s.t))) - s.r);
    e /= real.length; if (k === 0) base = e; if (e < best[1]) best = [k, e];
  }
  S.ruleK = hasRules ? Math.max(.5, best[0]) : 0;
  S.ruleGain = base ? 1 - best[1] / base : 0;
  if (S.ruleK) for (const t of S.cat) S.preds.set(t.id, adjP(t, S.preds.get(t.id)));
  supportShrink(real, mu);
  logPredictions();
  S.evalCache = null;
  S.pred0 = new Map(S.preds); S.risk = null; S.blendOn = false;
  whenIdle('dna', dnaRefresh, 1200);   // 8. ciężkie DNA dopiero, gdy nie dotykasz ekranu
}
/* Ostrożność tam, gdzie prawie nie oceniasz (bardzo stare kino, rzadkie regiony, np. Azja):
   wysoka prognoza bez Twoich ocen w tej epoce/regionie jest ściągana w stronę Twojej średniej. */
const eraOf = t => !t.y ? 'x' : t.y < 1960 ? '<60' : t.y < 1980 ? '60-79' : t.y < 1995 ? '80-94' : 'new';
function supportShrink(real, mu) {
  const ce = {}, cr = {};
  for (const s of real) { const e = eraOf(s.t), r = regionOf(s.t) || 'x'; ce[e] = (ce[e] || 0) + 1; cr[r] = (cr[r] || 0) + 1; }
  const f = (n, k) => n >= k ? 1 : .45 + .55 * n / k;
  S._shr = new Map();
  for (const t of S.cat) {
    const k = f(ce[eraOf(t)] || 0, 25) * f(cr[regionOf(t) || 'x'] || 0, 15);
    if (k >= .999) continue;
    S._shr.set(t.id, k);
    const p = S.preds.get(t.id); if (p > mu) S.preds.set(t.id, mu + (p - mu) * k);
  }
}
const noLatin = t => !/\p{Script=Latin}/u.test(t.t || '') && !/\p{Script=Latin}/u.test(t.ot || '');
/* 1. wspólna prognoza: po przeliczeniu DNA łączy zwykłą prognozę z szansą na 9–10 i ryzykiem (wagi z walidacji) */
function dnaRefresh() {
  let D; const t0 = performance.now(); try { D = dnaData(); dbg('dna ' + Math.round(performance.now() - t0) + ' ms'); } catch (e) { console.warn('DNA', e); return; }
  if (!D) return;
  S.risk = D.risk;
  if (D.blend) { for (const id of D.prob.keys()) { const t = S.byId.get(id); if (t && t._blend != null) S.preds.set(id, t._blend); } S.blendOn = true; }
  if (S._refined !== S.model) { S._refined = S.model; const t0 = performance.now(); try { refineModel(D); } catch (e) { console.warn('refine', e); } dbg('refine ' + Math.round(performance.now() - t0) + ' ms ' + JSON.stringify(S.refine)); }
  if (S._shr && S._shrDone !== S.model) { S._shrDone = S.model; for (const [id, k] of S._shr) { const p = S.preds.get(id), p0 = S.pred0.get(id); if (p != null && p0 != null && p > p0) S.preds.set(id, p0 + (p - p0) * k); } }
  const el = $('#dnaShelf'); if (el) el.outerHTML = dnaShelf();
  if ($('#sheet').hidden && (S.tab === 'rec' || S.tab === 'browse') && (D.blend || S.rank)) { const y = window.scrollY; render(); window.scrollTo(0, y); }
}

/* ============ Warstwa 2: eksperci od rodzin (10), model porządkowy (1), uczenie rankingu (4), pewność (5)
   Wszystko uczone na prognozach liczonych bez danego tytułu (OOF), każda warstwa zostaje tylko, gdy poprawia wynik. */
function refineModel(D) {
  const R = D.R, n = R.length; if (!R || n < 60) return;
  const lg = p => Math.log(Math.max(.01, Math.min(.99, p)) / (1 - Math.max(.01, Math.min(.99, p))));
  const y = R.map(s => s.r), mu = y.reduce((a, b) => a + b) / n;
  // prognoza OOF po połączeniu (jeśli włączone)
  const P = R.map((s, i) => { const b = D.blend; if (!b) return D.p0[i]; const v = D.Xb[i].reduce((a, x, j) => a + x * b[j], 0); return Math.max(1, Math.min(10, D.p0[i] + Math.max(-1.2, Math.min(1.2, v - D.p0[i])))); });
  const ord = R.map((_, i) => i).sort((a, b) => (a * 7919 % 101) - (b * 7919 % 101)), fold = new Array(n); ord.forEach((i, k) => fold[i] = k % 5);
  const info = S.refine = { n };

  /* 10. eksperci: rodziny treści (k-średnich na osiach treści z opisów), każda z własną poprawką prognozy */
  const ev = t => t.ev ? t.ev.map(x => x / 100) : null, withEv = R.map(s => ev(s.t));
  let corrF = null;
  if (withEv.filter(Boolean).length > n * .6) {
    const K = 5, pts = withEv.map((v, i) => [v, i]).filter(x => x[0]), d2 = (a, b) => a.reduce((s, x, j) => s + (x - b[j]) ** 2, 0);
    let C = Array.from({ length: K }, (_, k) => pts[Math.floor((k + .5) * pts.length / K)][0].slice());
    for (let it = 0; it < 15; it++) {
      const acc = Array.from({ length: K }, () => [Array(8).fill(0), 0]);
      for (const [v] of pts) { let b = 0, bd = 1e9; C.forEach((c, k) => { const d = d2(v, c); if (d < bd) { bd = d; b = k; } }); v.forEach((x, j) => acc[b][0][j] += x); acc[b][1]++; }
      C = acc.map(([s, c], k) => c ? s.map(x => x / c) : C[k]);
    }
    const tau = (() => { const a = pts.map(([v]) => Math.min(...C.map(c => d2(v, c)))).sort((a, b) => a - b); return a[a.length >> 1] || 1; })();
    const gate = v => { if (!v) return null; const z = C.map(c => Math.exp(-d2(v, c) / tau)), sz = z.reduce((a, b) => a + b) || 1; return z.map(x => x / sz); };
    const G = withEv.map(gate);
    const fit = idx => C.map((_, k) => {   // ważona regresja reszty na [1, p−μ] ze ściąganiem do zera
      let a = 0, b = 0, c = 0, d = 0, e = 0; const L = 8;
      for (const i of idx) { if (!G[i]) continue; const w = G[i][k], x = P[i] - mu, r = y[i] - P[i]; a += w; b += w * x; c += w * x * x; d += w * r; e += w * x * r; }
      a += L; c += L * 4; const det = a * c - b * b || 1; return [(c * d - b * e) / det, (a * e - b * d) / det];
    });
    const corr = (W, g, p) => g ? g.reduce((s, w, k) => s + w * (W[k][0] + W[k][1] * (p - mu)), 0) : 0;
    const errs = [0, .5, 1].map(() => 0), oofC = new Array(n).fill(0);
    for (let f = 0; f < 5; f++) { const W = fit(R.map((_, i) => i).filter(i => fold[i] !== f)); for (let i = 0; i < n; i++) if (fold[i] === f) oofC[i] = corr(W, G[i], P[i]); }
    [0, .5, 1].forEach((gm, j) => { for (let i = 0; i < n; i++) errs[j] += Math.abs(Math.max(1, Math.min(10, P[i] + gm * oofC[i])) - y[i]); });
    const j = errs.indexOf(Math.min(...errs)), gm = [0, .5, 1][j];
    info.expK = K; info.expGain = 1 - errs[j] / errs[0]; info.expOn = gm > 0 && info.expGain > .003;
    if (info.expOn) {
      const W = fit(R.map((_, i) => i)); corrF = t => gm * corr(W, gate(ev(t)), S.preds.get(t.id));
      for (let i = 0; i < n; i++) P[i] = Math.max(1, Math.min(10, P[i] + gm * oofC[i]));
      for (const t of S.cat) { const c = corrF(t); if (c) S.preds.set(t.id, Math.max(1, Math.min(10, S.preds.get(t.id) + c))); }
    }
  }

  /* 6. długie seriale (8+ sezonów): prognoza ściągana do średniej – tylko gdy to poprawia trafność na Twoich serialach */
  { const L = R.map((s, i) => [s, i]).filter(([s]) => typ(s.t) === 't' && (s.t.seasons || 0) >= 8);
    info.longN = L.length;
    if (L.length >= 6) {
      const err = k => L.reduce((a, [s, i]) => a + Math.abs(mu + (P[i] - mu) * (1 - k) - y[i]), 0) / L.length;
      const ks = [0, .25, .5], es = ks.map(err), j = es.indexOf(Math.min(...es));
      info.longK = es[j] < es[0] - .03 ? ks[j] : 0; info.longErr = es.map(e => +e.toFixed(2));
      if (info.longK) {
        for (const [s, i] of L) P[i] = mu + (P[i] - mu) * (1 - info.longK);
        for (const t of S.cat) if (typ(t) === 't' && (t.seasons || 0) >= 8 && !S.myRatings.has(t.id)) { const p = S.preds.get(t.id); if (p != null) S.preds.set(t.id, mu + (p - mu) * (1 - info.longK)); }
      }
    } }

  /* 7. kalibracja pewności: jak bardzo model myli się w danym gatunku/typie (reszty OOF), ściągane do całości */
  { const all = P.reduce((a, p, i) => a + Math.abs(p - y[i]), 0) / n, acc = {};
    R.forEach((s, i) => { for (const k of calKeys(s.t)) { const o = acc[k] = acc[k] || [0, 0]; o[0] += Math.abs(P[i] - y[i]); o[1]++; } });
    S.calib = new Map(Object.entries(acc).map(([k, [e, c]]) => [k, Math.max(.7, Math.min(1.6, (e + 8 * all) / (c + 8) / all))]));
    info.calib = Object.fromEntries([...S.calib].filter(([, v]) => Math.abs(v - 1) > .1).map(([k, v]) => [k, +v.toFixed(2)])); }

  /* 1. model porządkowy: P(ocena ≤ k) = σ((θk − prognoza)/s) – rozkład szans na każdą pełną ocenę */
  const sg = x => 1 / (1 + Math.exp(-x));
  let th = Array.from({ length: 9 }, (_, k) => k + 1.5), sc = .7;
  const ll = (th, sc) => { let L = 0; for (let i = 0; i < n; i++) { const k = y[i], hi = k <= 9 ? sg((th[k - 1] - P[i]) / sc) : 1, lo = k >= 2 ? sg((th[k - 2] - P[i]) / sc) : 0; L += Math.log(Math.max(1e-6, hi - lo)); } return L; };
  let cur = ll(th, sc);
  for (let it = 0; it < 60; it++) {   // proste przeszukiwanie współrzędnych – stabilne i wystarczające dla 10 parametrów
    let moved = false;
    for (let j = 0; j <= 9; j++) for (const st of [.15, -.15, .04, -.04]) {
      const t2 = th.slice(); let s2 = sc; if (j < 9) t2[j] += st; else s2 = Math.max(.2, sc + st);
      if (j < 9 && ((j > 0 && t2[j] <= t2[j - 1]) || (j < 8 && t2[j] >= t2[j + 1]))) continue;
      const v = ll(t2, s2); if (v > cur + 1e-6) { th = t2; sc = s2; cur = v; moved = true; }
    }
    if (!moved) break;
  }
  S.ord = { th, sc, ll: cur / n };
  const hitR = P.filter((p, i) => Math.round(p) === y[i]).length / n, hitO = P.filter((p, i) => ordMode(p) === y[i]).length / n;
  info.ordHit = hitO; info.roundHit = hitR;

  /* 5. + 4. uczenie rankingu: wynik = prognoza + w·[niepewność, szansa 9–10, ryzyko]; wagi z par Twoich ocen i pojedynków */
  const U = R.map(s => (S.unc && S.unc.get(s.id)) || 1), LT = D.oofTop.map(lg), LR = D.oofRisk.map(lg);
  const F = R.map((_, i) => [U[i], LT[i], LR[i]]), feat = i => F[i];
  const pairs = [];
  for (let a = 0; a < n; a++) for (let k = 0; k < 12; k++) { const b = (a * 31 + k * 977 + 7) % n; if (y[a] > y[b]) pairs.push([a, b, y[a] >= 9 ? 2 : 1]); else if (y[b] > y[a]) pairs.push([b, a, y[b] >= 9 ? 2 : 1]); }
  const pos = new Map(R.map((s, i) => [s.id, i]));
  for (const [w, l, tie] of S.local.duels || []) if (!tie && pos.has(w) && pos.has(l)) pairs.push([pos.get(w), pos.get(l), 3]);
  const fitRank = pp => {
    let w = [0, 0, 0]; const lr = .02;
    for (let it = 0; it < 120; it++) {
      const g = [0, 0, 0]; let W = 0;
      for (const [a, b, wt] of pp) { const fa = feat(a), fb = feat(b), d = (P[a] - P[b]) + w.reduce((s, x, j) => s + x * (fa[j] - fb[j]), 0), q = sg(-1.5 * d) * 1.5 * wt; for (let j = 0; j < 3; j++) g[j] += q * (fa[j] - fb[j]); W += wt; }
      for (let j = 0; j < 3; j++) w[j] = Math.max(-1.5, Math.min(1.5, w[j] + lr * (g[j] / W * 10 - .02 * w[j])));
    }
    return w;
  };
  const prec = (score, idx) => { const s = idx.map(i => [score(i), i]).sort((a, b) => b[0] - a[0]).slice(0, Math.max(3, Math.ceil(idx.length / 10))); return s.filter(([, i]) => y[i] >= 9).length / s.length; };
  let pb = 0, pr = 0;
  for (let f = 0; f < 5; f++) {
    const te = R.map((_, i) => i).filter(i => fold[i] === f), w = fitRank(pairs.filter(([a, b]) => fold[a] !== f && fold[b] !== f));
    pb += prec(i => P[i], te); pr += prec(i => P[i] + w.reduce((s, x, j) => s + x * feat(i)[j], 0), te);
  }
  info.precBase = pb / 5; info.precRank = pr / 5;
  const w = fitRank(pairs); info.rankW = w;
  S.rank = info.precRank > info.precBase + .005 ? new Map() : null;
  if (S.rank) for (const t of S.cat) {
    if (S.myRatings.has(t.id)) continue;
    const p = S.preds.get(t.id), u = (S.unc && S.unc.get(t.id)) || 1, pt = D.prob.get(t.id), rk = D.risk.get(t.id);
    S.rank.set(t.id, p + w[0] * u + (pt != null ? w[1] * lg(pt) : w[1] * lg(.05)) + (rk != null ? w[2] * lg(rk) : w[2] * lg(.3)));
  }
}
/* 8. „Dlaczego 8,4?” – główne czynniki prognozy (przybliżenie: model łączy kilka warstw, to nie jest dokładna suma) */
const pln = (n, a, b, c) => { const m = Math.abs(n) % 100, d = m % 10; return n === 1 ? a : d >= 2 && d <= 4 && (m < 12 || m > 14) ? b : c; };
const nTyt = n => `${n.toLocaleString('pl')} ${pln(n, 'tytuł', 'tytuły', 'tytułów')}`;
const nOcen = n => `${n} ${pln(n, 'ocena', 'oceny', 'ocen')}`;
/* 1. duża pomyłka modelu → wyraźna prośba o powód (aspekty i „lepiej/gorzej” ważą w nauce więcej) */
function missHTML(id) {
  const r = S.myRatings.get(id), lp = (S.local.predlog || {})[id]?.[0];
  if (!r || lp == null || Math.abs(lp - r.r) < 1.5) return '';
  const done = (S.local.aspects || {})[id]?.length || (S.local.surp || {})[id] != null;
  return `<div class="miss${done ? ' done' : ''}">${lp > r.r ? '▼' : '▲'} Model przewidywał <b>${fmt(lp)}</b>, a Ty dałeś <b>${r.r}</b>. ${done ? 'Dzięki – model uwzględni, co zdecydowało.' : 'Zaznacz niżej, co zdecydowało – to uczy model najwięcej.'}</div>`;
}
function whyHTML(t, p) {
  const g = S.reasons.get(t.id); if (!g || !S.model) return '';
  const sg = v => (v >= 0 ? '+' : '−') + fmt(Math.abs(v), 1);
  const rows = [];
  const seenL = new Set(), fs = g.contrib.filter(([f, a, ct, c]) => c >= (f[0] === 'k' ? 6 : 2) && Math.abs(a) > .1 && 'gpdwahcrk'.includes(f[0]) && featLabel(f) && !seenL.has(featLabel(f)) && seenL.add(featLabel(f)));
  const pos = fs.filter(x => x[1] > 0).sort((a, b) => b[1] * Math.sqrt(b[3]) - a[1] * Math.sqrt(a[3])).slice(0, 3);
  const neg = fs.filter(x => x[1] < 0).sort((a, b) => a[1] * Math.sqrt(b[3]) - b[1] * Math.sqrt(a[3])).slice(0, 2);
  for (const [f, a, , c] of pos) rows.push(['+', sg(a), `${featLabel(f)} – takie tytuły oceniasz wyżej niż zwykle (${nOcen(Math.round(c))})`]);
  if (t.tw != null && t.twn >= 3) rows.push([t.tw >= 0 ? '+' : '−', sg(t.tw), `${t.twn} osób o guście podobnym do Twojego (MovieLens) ${t.tw >= 0 ? 'oceniło go wyżej' : 'oceniło go niżej'} niż zwykle`]);
  const sims = g.sims.filter(([s]) => s > .15).slice(0, 2).map(([, i]) => S.model.samples[i]).filter(Boolean);
  if (sims.length) { const avg = sims.reduce((a, s) => a + s.r, 0) / sims.length; rows.push([avg >= S.mu ? '+' : '−', '', 'podobny do: ' + sims.map(s => `${s.t.t} (Twoja ${s.r})`).join(', ')]); }
  const ca = critAvg(t); if (ca != null) rows.push([ca >= 7 ? '+' : '−', '', `Twoi krytycy: średnio ${fmt(ca, 1)}/10`]);
  for (const [f, a, , c] of neg) rows.push(['−', sg(a), `${featLabel(f)} – takie tytuły oceniasz niżej niż zwykle (${nOcen(Math.round(c))})`]);
  const k = S._shr && S._shr.get(t.id); if (k && k < .97) rows.push(['−', '', `ostrożność: mało Twoich ocen z tej epoki lub regionu – nadwyżka ponad Twoją średnią ścięta o ${Math.round((1 - k) * 100)}%`]);
  const q = quality(t); if (q && p >= q + 2.5) rows.push(['−', '', `limit: najwyżej o 2,6 pkt powyżej ocen widzów (${fmt(q, 1)})`]);
  if (!rows.length) return '';
  const yb = yearBonus(t);
  return `<div class="d-sec"><h3>Dlaczego ${fmt(p)}?</h3><div class="why-base">Punkt wyjścia: Twoja średnia <b>${fmt(S.mu, 1)}</b></div>
    <ul class="whyl">${rows.map(([s, v, l]) => `<li class="${s === '+' ? 'up' : 'dn'}"><b>${v || s}</b><span>${esc(l)}</span></li>`).join('')}</ul>
    ${Math.abs(yb) >= .2 ? `<div class="why-base">Na listach ${yb > 0 ? 'wyżej' : 'niżej'} (${sg(yb)}), bo ${newSeason(t) ? 'nowy sezon ' + freshYear(t) : freshYear(t)} – Twoja preferencja świeżego kina. Liczby to nie zmienia.</div>` : ''}
    <small style="color:var(--tx2)">Główne czynniki – model łączy kilka warstw, więc to nie jest dokładna suma.</small></div>`;
}
function ordHTML(t, p) {
  const d = ordDist(p); if (!d) return '';
  const c = certainty(t), lab = { sure: ['Pewniak', 'model zna podobne tytuły i dużo o nich wie'], mid: ['Dość pewne', ''], lottery: ['Loteria', 'mało podobnych ocen – wynik może mocno odbiegać'] }[c];
  const ks = [5, 6, 7, 8, 9, 10], low = d.slice(0, 5).reduce((a, b) => a + b), mx = Math.max(low, ...ks.slice(1).map(k => d[k - 1]));
  const row = (l, v) => `<div class="od"><span>${l}</span><i style="width:${Math.round(v / mx * 100)}%"></i><b>${Math.round(v * 100)}%</b></div>`;
  return `<div class="d-sec"><h3>Jak ocenisz – rozkład</h3>${row('≤5', low)}${ks.slice(1).map(k => row(k, d[k - 1])).join('')}
    <p style="margin-top:6px"><b class="${c === 'sure' ? 'good' : c === 'lottery' ? 'bad' : ''}">${lab[0]}</b>${lab[1] ? ` – ${lab[1]}` : ''}</p></div>`;
}
function layersHTML() {
  const I = S.refine || {}, T = S.local.tune || {}, pc = x => Math.round(x * 100) + '%', cat = S.cat;
  const nEm = cat.filter(t => t.em).length, nTw = cat.filter(t => t.tw != null).length, nSs = cat.filter(t => t.ss?.length).length;
  const li = [];
  li.push(`<b>Treść opisów</b> (wielojęzyczny model językowy): ${nEm ? `${nEm} tytułów z wektorem znaczeń · używane: ${{ sim: 'podobieństwo do Twoich ocen', all: 'podobieństwo + osie treści', knn: 'tylko oceny podobnych', none: 'wyłączone (nie pomaga)' }[T.em || 'sim']}` : 'czeka na najbliższą aktualizację danych'}.`);
  li.push(`<b>Bliźniacy</b> – widzowie MovieLens najbardziej zgodni z Tobą: ${nTw ? `ich ocena dla ${nTw} filmów` : 'czeka na aktualizację danych'}.`);
  li.push(`<b>Model porządkowy</b>: ${I.ordHit != null ? `trafia dokładną ocenę w ${pc(I.ordHit)} (zaokrąglenie prognozy: ${pc(I.roundHit)})` : '–'}.`);
  li.push(`<b>Eksperci od rodzin treści</b>: ${I.expK ? (I.expOn ? `włączeni, ${I.expK} rodzin, błąd mniejszy o ${pc(I.expGain)}` : 'nie poprawiają trafności – wyłączeni') : 'potrzebują wektorów treści'}.`);
  li.push(`<b>Uczenie rankingu</b>: wśród 10% najwyżej ustawionych Twoje 9–10 to ${I.precBase != null ? `${pc(I.precRank)} (sama prognoza: ${pc(I.precBase)}) – ${S.rank ? 'ranking włączony' : 'bez zysku, wyłączony'}` : '–'}.`);
  li.push(`<b>Osobny model seriali</b>: ${T.tvA ? `domieszka ${pc(T.tvA)}, błąd na serialach mniejszy o ${pc(T.tvGain || 0)}` : 'nie poprawia trafności lub za mało ocen seriali'}${nSs ? ` · oceny sezonów dla ${nSs} seriali` : ''}.`);
  li.push(`<b>Oceny wpisane hurtem</b>: ${bulkDates().size ? `${bulkDates().size} takich dni – ${T.bulkW ? 'ważą mniej' : 'ważą normalnie (tak trafniej)'}` : 'brak'}. <b>Korekta popularności</b>: ${T.ipw ? 'włączona' : 'wyłączona (bez zysku)'}.`);
  const imp = Object.values(S.local.imp || {}).filter(x => x[0] >= 6).length;
  li.push(`<b>Siła słabych sygnałów</b> („Chcę zobaczyć”, „Nie dla mnie”, ciche): ${Math.round((T.weakK ?? 1) * 100)}% – dobrana walidacją.`);
  li.push(`<b>Ciche sygnały</b>: ${Object.keys(S.local.opened || {}).length} otwartych bez oceny, ${imp} wielokrotnie pomijanych.`);
  return `<div class="section-h">Warstwy modelu</div><ul class="reasons">${li.map(x => `<li>${x}</li>`).join('')}</ul>`;
}
/* rozkład szans na pełne oceny 1–10 dla prognozy p */
const calKeys = t => [typ(t) + ':' + ((t.g || [])[0] ?? 'x'), 'T:' + typ(t), ...((t.g || []).includes(99) ? ['doc'] : [])];
function calOf(t) { if (!S.calib || !t) return 1; const v = calKeys(t).map(k => S.calib.get(k)).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 1; }
function ordDist(p, mul = 1) {
  const O = S.ord; if (!O) return null; const sg = x => 1 / (1 + Math.exp(-x)), c = O.th.map(t => sg((t - p) / (O.sc * mul)));
  return Array.from({ length: 10 }, (_, k) => (k < 9 ? c[k] : 1) - (k ? c[k - 1] : 0));
}
function ordMode(p) { const d = ordDist(p); if (!d) return Math.round(p); let b = 0; d.forEach((x, k) => { if (x > d[b]) b = k; }); return b + 1; }
/* 5. pewniak czy loteria: jak szeroki jest rozkład wokół prognozy */
/* 7. przedział zamiast jednej liczby, gdy model jest niepewny (15–85% rozkładu) */
function predRange(t, p) {
  const k = calOf(t);
  if (!S.unc || p == null || (certainty(t) !== 'lottery' && k < 1.2)) return null;
  const d = ordDist(p, k); if (!d) return null;
  let c = 0, lo = null, hi = null;
  d.forEach((v, i) => { c += v; if (lo == null && c >= .15) lo = i + 1; if (hi == null && c >= .85) hi = i + 1; });
  return lo != null && hi != null && hi > lo ? [lo, hi] : null;
}
function certainty(t) {
  const u = (S.unc && S.unc.get(t.id)) || 1, all = S._uncQ || (S._uncQ = [...S.unc.values()].sort((a, b) => a - b)), q = all.length ? all.findIndex(x => x >= u) / all.length : .5;
  return q < .33 ? 'sure' : q > .7 ? 'lottery' : 'mid';
}

/* Dziennik przewidywań – żeby sprawdzić model na tym, co obejrzysz w przyszłości. */
function logPredictions() {
  const log = S.local.predlog, d = today();
  for (const [id, p] of S.preds) if (!S.myRatings.has(id) && !log[id]) log[id] = [Math.round(p * 10) / 10, d];
  saveLocal();
}

/* Ocena trafności: walidacja krzyżowa, test w czasie, test na żywo. */
function evaluate() {
  if (S.evalCache) return S.evalCache;
  const all = trainingSamples();
  if (all.length < 30) return null;
  const mu = all.reduce((a, s) => a + s.r, 0) / all.length, weak = weakSamples(mu);
  const res = {};
  const shuffled = all.map((s, i) => [((i * 2654435761) >>> 0) % 1000, s]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const K = 5, cvPairs = [];
  for (let k = 0; k < K; k++) {
    const test = shuffled.filter((_, i) => i % K === k), trn = shuffled.filter((_, i) => i % K !== k);
    const m = train([...trn, ...weak]);
    for (const s of test) { const p0 = m.predict(s.t).p, q = quality(s.t); cvPairs.push([adjP(s.t, q ? Math.min(p0, q + 2.6) : p0), s.r0 ?? s.r, s, p0]); }
  }
  res.cv = metrics(cvPairs);
  res.cvRaw = metrics(cvPairs.map(x => [x[3], x[1]]));
  res.cvMovie = metrics(cvPairs.filter(x => typ(x[2].t) === 'm'));
  res.cvTv = metrics(cvPairs.filter(x => typ(x[2].t) === 't'));
  res.baseMean = metrics(all.map(s => [mu, s.r0 ?? s.r]));
  const crowd = all.filter(s => s.t.fr || s.t.ir).map(s => [s.t.fr || s.t.ir, s.r0 ?? s.r]);
  const off = crowd.reduce((a, [p, r]) => a + (r - p), 0) / Math.max(1, crowd.length);
  res.baseCrowd = metrics(crowd.map(([p, r]) => [p + off, r]));
  const dated = all.filter(s => s.date && s.date > '2001').sort((a, b) => a.date.localeCompare(b.date));
  if (dated.length >= 40) {
    const cut = Math.floor(dated.length * .8);
    const m = train([...dated.slice(0, cut), ...weak]);
    const pairs = dated.slice(cut).map(s => [adjP(s.t, m.predict(s.t).p), s.r0 ?? s.r, s]);
    res.time = metrics(pairs); res.timeFrom = dated[cut].date; res.timePairs = pairs;
  }
  const live = [];
  for (const [id, [p, d]] of Object.entries(S.local.predlog)) {
    const r = S.myRatings.get(id);
    if (r && r.date && r.date >= d) live.push([p, r.r, { t: S.byId.get(id), r: r.r, date: r.date }]);
  }
  res.live = live.length ? metrics(live) : null; res.livePairs = live;
  // czy z czasem trafia lepiej: uczenie na wszystkim sprzed okresu, test na ocenach z okresu
  if (dated.length >= 60) {
    const start = Math.floor(dated.length * .4), B = Math.min(6, Math.floor((dated.length - start) / 12)), size = Math.floor((dated.length - start) / B);
    res.curve = [];
    for (let b = 0; b < B; b++) {
      const lo = start + b * size, hi = b === B - 1 ? dated.length : lo + size;
      const trn = dated.slice(0, lo), test = dated.slice(lo, hi);
      const m = train([...trn, ...weak]);
      const cr = trn.filter(s => s.t.fr || s.t.ir), o = cr.reduce((a, s) => a + s.r - (s.t.fr || s.t.ir), 0) / Math.max(1, cr.length);
      const mm = metrics(test.map(s => [m.predict(s.t).p, s.r]));
      const cm = metrics(test.filter(s => s.t.fr || s.t.ir).map(s => [(s.t.fr || s.t.ir) + o, s.r]));
      res.curve.push({ from: test[0].date, to: test.at(-1).date, n: lo, mae: mm.mae, crowd: cm?.mae, w1: mm.within1 });
    }
  }
  res.cvPairs = cvPairs; res.n = all.length;
  S.evalCache = res;
  try { const H = S.local.maeHist = S.local.maeHist || {}; H[today()] = +res.cv.mae.toFixed(3); const ks = Object.keys(H).sort(); for (const k of ks.slice(0, Math.max(0, ks.length - 60))) delete H[k]; saveLocal(); } catch (e) { /* brak */ }
  return res;
}
function metrics(pairs) {
  const n = pairs.length; if (!n) return null;
  // błąd liczony w pełnych punktach: prognoza w granicy ±0,5 od Twojej oceny = trafienie
  const mae = pairs.reduce((a, [p, r]) => a + Math.max(0, Math.abs(p - r) - .5), 0) / n;
  const within1 = pairs.filter(([p, r]) => Math.abs(pRound(p) - r) <= 1).length / n;
  const exact = pairs.filter(([p, r]) => pRound(p) === r).length / n;
  const top = pairs.filter(([p]) => p >= 7.5), hit = top.filter(([, r]) => r >= 7).length;
  const ps = pairs.map(x => x[0]), rs = pairs.map(x => x[1]);
  return { n, mae, within1, exact, topN: top.length, hit: top.length ? hit / top.length : null, corr: pearson(ps, rs) };
}
function pearson(a, b) {
  const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let sab = 0, sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
  return sa && sb ? sab / Math.sqrt(sa * sb) : 0;
}

const fwGenre = id => ((S.meta || {}).fwgenres || {})[id];
const KW_PL = { 'dark comedy': 'czarna komedia', 'black comedy': 'czarna komedia', 'satire': 'satyra', 'husband wife relationship': 'relacja męża i żony', 'marriage': 'małżeństwo', 'aggressive': 'agresja', 'based on novel or book': 'adaptacja książki', 'based on true story': 'oparty na faktach', 'biography': 'biografia', 'friendship': 'przyjaźń', 'family': 'rodzina', 'father son relationship': 'ojciec i syn', 'mother daughter relationship': 'matka i córka', 'father daughter relationship': 'ojciec i córka', 'mother son relationship': 'matka i syn', 'coming of age': 'dorastanie', 'revenge': 'zemsta', 'murder': 'morderstwo', 'serial killer': 'seryjny morderca', 'investigation': 'śledztwo', 'police': 'policja', 'heist': 'skok', 'politics': 'polityka', 'war': 'wojna', 'world war ii': 'II wojna światowa', 'dystopia': 'dystopia', 'space': 'kosmos', 'time travel': 'podróże w czasie', 'artificial intelligence': 'sztuczna inteligencja', 'superhero': 'superbohater', 'based on comic': 'na podstawie komiksu', 'sequel': 'kontynuacja', 'remake': 'remake', 'sports': 'sport', 'music': 'muzyka', 'romance': 'romans', 'love': 'miłość', 'dramedy': 'komediodramat', 'small town': 'małe miasteczko', 'road trip': 'podróż', 'lawyer': 'prawnik', 'courtroom': 'sala sądowa', 'journalism': 'dziennikarstwo', 'drugs': 'narkotyki', 'drug cartel': 'kartel', 'mafia': 'mafia', 'gangster': 'gangster', 'spy': 'szpieg', 'espionage': 'szpiegostwo', 'survival': 'przetrwanie', 'suspenseful': 'trzymający w napięciu', 'intense': 'intensywny', 'inspirational': 'inspirujący', 'witty': 'dowcipny', 'absurd': 'absurd', 'melancholy': 'melancholia', 'wistful': 'nostalgiczny', 'dinner party': 'kolacja', 'neighbor': 'sąsiedzi', 'miniseries': 'miniserial', 'period drama': 'kostiumowy', 'woman director': 'reżyserka' };
function featLabel(f) {
  const k = f[0], v = f.slice(1);
  if (k === 'g') return genreName(v) ? 'gatunek ' + genreName(v).toLowerCase() : null;
  if (k === 'p') return fwGenre(v) ? 'gatunek ' + fwGenre(v).toLowerCase() : null;
  if (k === 'h') return 'temat: ' + (THEME_NAMES[v] || v);
  if (k === 'k') { const n = (S.meta.keywords || {})[v]; return n ? 'motyw „' + (KW_PL[n] || n) + '"' : null; }
  if (k === 'd') return 'reżyser ' + v;
  if (k === 'w') return 'scenarzysta ' + v;
  if (k === 'a') return v;
  if (k === 'c') return 'kraj: ' + (COUNTRY[v] || v);
  if (k === 'r') return REGION_NAMES[v] || v;
  if (k === 'l') return 'język: ' + v;
  if (k === 'y') return 'lata ' + v.slice(2) + '.';
  return null;
}

/* Uzasadnienie rekomendacji po polsku */
function explain(t, max = 3) {
  const g = S.reasons.get(t.id); if (!g || !S.model) return [];
  const out = [];
  const cs = critSignal(t);
  const rh = ruleHits(t).filter(([, lv]) => lv === 'like' || lv === 'love').map(([k]) => tasteLabel(k).toLowerCase());
  if (critRecommended(t)) { const best = t.ctop.slice().sort((a, b) => b[1] - a[1])[0]; out.push(`Twoi krytycy go cenią – ${S.critics[best[0]]?.name || ''} ${best[1]}/10`); }
  if (t.cf != null && t.cfs > 1 && t.cf > .35) out.push('Widzowie o guście podobnym do Twojego oceniają go wysoko');
  if (g.sims.length) {
    const names = g.sims.filter(([s]) => s > .15).slice(0, 2).map(([, i]) => {
      const s = S.model.samples[i]; return `${s.t.t} (${s.r})`;
    });
    if (names.length) out.push('Podobny do: ' + names.join(', '));
  }
  const kind = typ(t) === 't' ? 'w serialach' : 'w filmach';
  const pos = g.contrib.filter(([f, a, ct, c]) => a > .12 && c >= 2 && !'lyk'.includes(f[0]))
    .sort((a, b) => b[1] * Math.sqrt(b[3]) - a[1] * Math.sqrt(a[3])).map(([f]) => featLabel(f)).filter((l, i, a) => l && a.indexOf(l) === i).slice(0, 3);
  if (pos.length) out.push(`Lubisz ${kind}: ` + pos.join(', '));
  if (rh.length) out.push('Twój gust: ' + rh.slice(0, 3).join(', '));
  const neg = g.contrib.filter(([f, a, ct, c]) => a < -.35 && c >= 3 && 'gdhrw'.includes(f[0])).sort((a, b) => a[1] - b[1]).slice(0, 1).map(([f]) => featLabel(f));
  if (neg.length) out.push('Uwaga: zwykle słabiej oceniasz – ' + neg[0]);
  return out.slice(0, max);
}

/* Ranking z uwzględnieniem pewności i różnorodności (MMR) */
function familiarity() {
  if (S._fam) return S._fam;
  const dec = {}, n = Math.max(1, S.myRatings.size);
  for (const id of S.myRatings.keys()) { const t = S.byId.get(id); if (t && t.y) { const d = Math.floor(t.y / 10); dec[d] = (dec[d] || 0) + 1; } }
  S._fam = { dec, n };
  return S._fam;
}
function famPenalty(t) {
  // tytuły z epok, których prawie nie oglądasz, wymagają mocniejszych dowodów
  const F = familiarity(); if (!t.y) return .2;
  const share = (F.dec[Math.floor(t.y / 10)] || 0) / F.n;
  const votes = t.iv || t.tv * 20 || 0;
  return (share < .04 ? .9 * (.04 - share) / .04 : 0) + (votes < 15000 ? .3 : 0);
}
function rankRecs(items) {
  const SL = S.local.sl || {}, risk = SL.risk || 0;
  const score = t => (S.rank?.has(t.id) ? S.rank.get(t.id) + .2 * risk * ((S.unc && S.unc.get(t.id)) || 0) : (S.preds.get(t.id) ?? 0) - .35 * (1 - .4 * risk) * ((S.unc && S.unc.get(t.id)) || 0)) - famPenalty(t) * (1 - .3 * risk) + (t.pop > 30 ? .02 : 0) + sliderAdj(t, SL) + yearBonus(t) + tvQ(t);
  const sorted = items.map(t => [score(t), t]).sort((a, b) => b[0] - a[0]);
  const head = sorted.slice(0, 160), rest = sorted.slice(160).map(x => x[1]);
  const chosen = [], used = new Map();
  while (head.length) {
    let bi = 0, bv = -1e9;
    for (let i = 0; i < head.length; i++) {
      const t = head[i][1];
      let pen = 0;
      for (const f of feats(t)) if ('dh'.includes(f[0]) || f[0] === 'g') pen += (used.get(f) || 0) * (f[0] === 'd' ? .25 : .03);
      const v = head[i][0] - Math.min(.8, pen);
      if (v > bv) { bv = v; bi = i; }
    }
    const [, t] = head.splice(bi, 1)[0];
    chosen.push(t);
    for (const f of feats(t)) used.set(f, (used.get(f) || 0) + 1);
  }
  return [...chosen, ...rest];
}

/* ================================================================== PROFIL WIDZA
   Portret gustu z Twoich ocen: wymiary (osie), archetyp, tematy, twórcy, kanon,
   miejsca, gdzie różnisz się od tłumu. To opis gustu filmowego – nie test psychologiczny. */
const LIGHT_G = new Set([35, 10751, 16, 10402, 10749, 12]);      // komedia, familijny, animacja, muzyczny, romans, przygoda
const HEAVY_G = new Set([18, 10752, 36, 99, 80, 53, 9648, 10768]);  // dramat, wojenny, historyczny, dokument, kryminał, thriller…
function entropy(counts) {
  const tot = counts.reduce((a, b) => a + b, 0); if (!tot) return 0;
  return -counts.reduce((a, c) => c ? a + (c / tot) * Math.log(c / tot) : a, 0) / Math.log(Math.max(2, counts.length));
}
function profileData() {
  const R = [...S.myRatings.entries()].map(([id, r]) => ({ t: S.byId.get(id), r: r.r, date: r.date })).filter(x => x.t);
  if (R.length < 20) return null;
  const mean = a => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const mu = mean(R.map(x => x.r));
  const sd = Math.sqrt(mean(R.map(x => (x.r - mu) ** 2)));
  const crowdPairs = R.filter(x => x.t.fr || x.t.ir);
  const generosity = mean(crowdPairs.map(x => x.r - (x.t.fr || x.t.ir)));
  const corr = (k, sel) => { const p = R.filter(x => sel(x.t) != null); return p.length > 15 ? pearson(p.map(x => sel(x.t)), p.map(x => x.r)) : null; };
  const cAud = corr('aud', t => t.fr || t.ir), cCrit = corr('crit', t => t.mc != null ? t.mc / 10 : (t.rt != null ? t.rt / 10 : null));
  const votes = R.map(x => Math.log10(1 + (x.t.iv || x.t.tv * 20 || 1)));
  const mainstream = mean(votes);                              // ~3 nisza … ~6 hit
  const years = R.filter(x => x.t.y).map(x => x.t.y);
  const medYear = years.sort((a, b) => a - b)[Math.floor(years.length / 2)];
  const reg = {}; R.forEach(x => { const g = regionOf(x.t) || 'other'; reg[g] = (reg[g] || 0) + 1; });
  const nonUS = 1 - (reg.us || 0) / R.length;
  let light = 0, heavy = 0; R.forEach(x => { (x.t.g || []).forEach(g => { if (LIGHT_G.has(g)) light++; if (HEAVY_G.has(g)) heavy++; }); });
  const gravity = heavy / Math.max(1, light + heavy);
  const gc = {}; R.forEach(x => (x.t.g || []).forEach(g => gc[g] = (gc[g] || 0) + 1));
  const dc = {}; R.forEach(x => (x.t.d || []).forEach(d => dc[d] = (dc[d] || 0) + 1));
  const variety = (entropy(Object.values(gc)) + Math.min(1, Object.keys(dc).length / R.length)) / 2;
  const tvShare = R.filter(x => typ(x.t) === 't').length / R.length;
  const lens = R.filter(x => x.t.len && typ(x.t) === 'm').map(x => x.t.len);
  // tematy / regiony / twórcy z odchyleniem od tłumu
  const aff = (pref, ty, minN) => {
    const s = {}, c = {};
    R.forEach(x => { if (ty && typ(x.t) !== ty) return; const base = x.t.fr || x.t.ir || mu; for (const f of feats(x.t)) if (f[0] === pref) { s[f] = (s[f] || 0) + (x.r - base - generosity); c[f] = (c[f] || 0) + 1; } });
    return Object.keys(s).filter(f => c[f] >= minN).map(f => ({ f, a: s[f] / (c[f] + 3), n: c[f] })).sort((a, b) => b.a - a.a);
  };
  const themeCount = {}; R.forEach(x => new Set(feats(x.t).filter(f => f[0] === 'h')).forEach(f => themeCount[f] = (themeCount[f] || 0) + 1));
  const dirs = Object.entries(dc).filter(([, n]) => n >= 2).map(([d, n]) => ({ d, n, avg: mean(R.filter(x => (x.t.d || []).includes(d)).map(x => x.r)) })).sort((a, b) => b.avg * Math.sqrt(b.n) - a.avg * Math.sqrt(a.n));
  const canon = R.slice().sort((a, b) => b.r - a.r || (b.t.fr || 0) - (a.t.fr || 0)).slice(0, 10);
  const against = crowdPairs.map(x => ({ ...x, d: x.r - (x.t.fr || x.t.ir) - generosity })).sort((a, b) => b.d - a.d);
  // dryf gustu: porównanie ostatnich 2 lat z wcześniejszymi
  const recent = R.filter(x => x.date && x.date >= new Date(Date.now() - 2 * 3.15e10).toISOString().slice(0, 10));
  const older = R.filter(x => x.date && !recent.includes(x));
  const shift = (sel) => recent.length >= 15 && older.length >= 15 ? mean(recent.map(x => sel(x.t))) - mean(older.map(x => sel(x.t))) : null;
  return {
    R, mu, sd, generosity, cAud, cCrit, mainstream, medYear, reg, nonUS, gravity, variety, tvShare, lens,
    themesM: aff('h', 'm', 3), themesT: aff('h', 't', 2), regions: aff('r', null, 3), themeCount, dirs, canon,
    above: against.slice(0, 6), below: against.slice(-6).reverse(),
    driftEU: shift(t => regionOf(t) === 'us' ? 0 : 1), driftHeavy: shift(t => (t.g || []).some(g => HEAVY_G.has(g)) ? 1 : 0), driftTV: shift(t => typ(t) === 't' ? 1 : 0),
  };
}
function archetype(P) {
  const tags = [];
  if (P.nonUS > .5 && P.gravity > .6) tags.push(['Koneser kina autorskiego', 'Szukasz filmów spoza głównego nurtu Hollywood, z ciężarem i przemyśleniem.']);
  else if (P.nonUS > .5) tags.push(['Kosmopolita', 'Chętnie wychodzisz poza kino amerykańskie – ciekawią Cię inne kultury i style opowiadania.']);
  if (P.gravity > .7) tags.push(['Poszukiwacz sensu', 'Wybierasz historie, które poruszają poważne tematy – rozrywka sama w sobie to dla Ciebie za mało.']);
  else if (P.gravity < .4) tags.push(['Hedonista ekranu', 'Kino to dla Ciebie przyjemność i odpoczynek – liczy się lekkość i dobra zabawa.']);
  if (P.mainstream < 4.3) tags.push(['Odkrywca', 'Sięgasz po tytuły mało znane – nie potrzebujesz, by coś było głośne, żeby dać temu szansę.']);
  else if (P.mainstream > 5.3) tags.push(['Uczestnik rozmowy', 'Oglądasz to, o czym się mówi – kino jest dla Ciebie też tematem do rozmów z innymi.']);
  if (P.tvShare > .35) tags.push(['Maratończyk', 'Lubisz długie formy i rozbudowane postaci – seriale to ważna część Twojego oglądania.']);
  if (P.variety > .75) tags.push(['Eklektyk', 'Twój gust jest szeroki – skaczesz między gatunkami i twórcami.']);
  else if (P.variety < .5) tags.push(['Wierny swoim', 'Masz wyraźne ulubione rejony i do nich wracasz.']);
  if (P.medYear && P.medYear < 2000) tags.push(['Strażnik klasyki', 'Doceniasz starsze kino – nie musi być nowe, żeby było warte uwagi.']);
  return tags.length ? tags : [['Widz zrównoważony', 'Twój gust jest wyważony – bez skrajności w żadną stronę.']];
}
function axis(label, left, right, v) {   // v w [0,1]
  const p = Math.round(Math.max(0, Math.min(1, v)) * 100);
  return `<div class="axis"><div class="ax-l"><span>${left}</span><b>${label}</b><span>${right}</span></div><div class="ax-bar"><i style="left:${p}%"></i></div></div>`;
}
/* ================================================================== STATYSTYKI ocen */
function statsHTML() {
  const ty = S.statType || 'all';
  const R = [...S.myRatings.entries()].map(([id, r]) => ({ t: S.byId.get(id), r: r.r, date: r.date })).filter(x => x.t && (ty === 'all' || typ(x.t) === ty));
  const segT = `<div class="seg" style="margin:0 0 14px">${[['all', 'Wszystko'], ['m', 'Filmy'], ['t', 'Seriale']].map(([k, l]) => `<button data-stat="${k}" class="${ty === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (R.length < 5) return segT + `<div class="empty">Za mało ocen.</div>`;
  const mean = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  const rs = R.map(x => x.r).sort((a, b) => a - b), mu = mean(rs);
  const med = rs.length % 2 ? rs[(rs.length - 1) / 2] : (rs[rs.length / 2 - 1] + rs[rs.length / 2]) / 2;
  const sd = Math.sqrt(mean(rs.map(r => (r - mu) ** 2)));
  const cr = R.filter(x => quality(x.t)), gen = mean(cr.map(x => x.r - quality(x.t)));
  const sgn = x => (x > 0 ? '+' : x < 0 ? '−' : '±') + fmt(Math.abs(x));
  const tile = (v, l) => `<div class="st-tile"><b>${v}</b><span>${l}</span></div>`;
  const nm = R.filter(x => typ(x.t) === 'm').length, nt = R.length - nm;
  // grupowanie: klucze → [liczba, średnia, różnica vs widzowie]
  const group = (keysOf, min = 1) => {
    const g = new Map();
    for (const x of R) for (const k of keysOf(x)) { if (k == null || k === '') continue; const a = g.get(k) || g.set(k, []).get(k); a.push(x); }
    return [...g].filter(([, a]) => a.length >= min).map(([k, a]) => {
      const c = a.filter(x => quality(x.t));
      return { k, n: a.length, avg: mean(a.map(x => x.r)), vs: c.length >= 2 ? mean(c.map(x => x.r - quality(x.t))) - gen : null };
    });
  };
  // wiersze słupków: etykieta | słupek (liczba) | liczba · średnia | vs widzowie
  const bars = (rows, label, opts = {}) => {
    if (!rows.length) return '';
    const mx = Math.max(...rows.map(r => r.n));
    return `<div class="sbars">${rows.map(r => `<div class="sbar" title="${esc(label(r.k))}: ${r.n} ocen, średnia ${fmt(r.avg)}">
      <span class="sl">${esc(label(r.k))}</span><span class="sb"><i style="width:${Math.max(4, r.n / mx * 100)}%"></i></span>
      <span class="sn">${r.n}</span><span class="sa">${fmt(r.avg)}</span>${opts.vs ? `<span class="sv ${r.vs == null ? '' : r.vs > .15 ? 'good' : r.vs < -.15 ? 'bad' : ''}">${r.vs == null ? '' : sgn(r.vs)}</span>` : ''}</div>`).join('')}</div>`;
  };
  const head = (t, sub) => `<div class="section-h">${t}</div>${sub ? `<div class="note" style="margin-top:-4px">${sub}</div>` : ''}`;
  const colhead = vs => `<div class="sbar shead"><span class="sl"></span><span class="sb"></span><span class="sn">ocen</span><span class="sa">śr.</span>${vs ? '<span class="sv">vs widzowie</span>' : ''}</div>`;
  // rozkład 1–10
  const dist = Array.from({ length: 10 }, (_, i) => rs.filter(r => r === i + 1).length), dmx = Math.max(...dist);
  const distHTML = `<div class="sdist">${dist.map((n, i) => `<div title="${i + 1}: ${n} ocen"><span class="dn">${n || ''}</span><i style="height:${n ? Math.max(3, n / dmx * 100) : 0}%"></i><b>${i + 1}</b></div>`).join('')}</div>`;
  const dec = group(x => [x.t.y ? Math.floor(x.t.y / 10) * 10 : null]).sort((a, b) => a.k - b.k);
  const yrs = group(x => [x.t.y]).filter(r => r.k >= new Date().getFullYear() - 14).sort((a, b) => b.k - a.k);
  const gen_ = group(x => (x.t.g || []).map(String), 3).sort((a, b) => b.n - a.n);
  const reg = group(x => [regionOf(x.t)], 2).sort((a, b) => b.n - a.n);
  const ctry = group(x => (x.t.c || []).slice(0, 1), 2).sort((a, b) => b.n - a.n).slice(0, 14);
  const ry = group(x => [x.date && x.date > '2001' ? x.date.slice(0, 4) : null]).sort((a, b) => b.k.localeCompare(a.k));
  const lenB = x => { const L = x.t.len; if (!L) return null; if (typ(x.t) === 't') return L <= 30 ? 'odcinek do 30 min' : L <= 55 ? 'odcinek 30–55 min' : 'odcinek ponad 55 min'; return L < 95 ? 'do 95 min' : L < 120 ? '95–120 min' : L < 150 ? '120–150 min' : 'ponad 150 min'; };
  const lens = group(x => [lenB(x)]); const LO = ['do 95 min', '95–120 min', '120–150 min', 'ponad 150 min', 'odcinek do 30 min', 'odcinek 30–55 min', 'odcinek ponad 55 min']; lens.sort((a, b) => LO.indexOf(a.k) - LO.indexOf(b.k));
  const dirs = group(x => x.t.d || [], 2).sort((a, b) => b.n - a.n || b.avg - a.avg).slice(0, 12);
  const acts = group(x => (x.t.a || []).slice(0, 4), 3).sort((a, b) => b.n - a.n || b.avg - a.avg).slice(0, 12);
  const aw = group(x => [(x.t.aw || []).length ? 'Nagrodzone' : (x.t.an || []).length ? 'Tylko nominowane' : 'Bez nagród']).sort((a, b) => b.avg - a.avg);
  const pop = group(x => { const v = x.t.iv || (x.t.tv || 0) * 20; return [v >= 500000 ? 'hity (500 tys.+ głosów)' : v >= 100000 ? 'popularne (100–500 tys.)' : v >= 20000 ? 'średnio znane (20–100 tys.)' : 'niszowe (do 20 tys.)']; });
  const POPO = ['hity (500 tys.+ głosów)', 'popularne (100–500 tys.)', 'średnio znane (20–100 tys.)', 'niszowe (do 20 tys.)']; pop.sort((a, b) => POPO.indexOf(a.k) - POPO.indexOf(b.k));
  const best = R.slice().sort((a, b) => b.r - a.r || (quality(b.t) || 0) - (quality(a.t) || 0));
  return segT + `<div class="st-tiles">
    ${tile(R.length, ty === 'all' ? `ocen · ${nm} filmów, ${nt} seriali` : 'ocen')}${tile(fmt(mu, 2), 'średnia')}${tile(fmt(med), 'mediana')}
    ${tile(Math.round(rs.filter(r => r >= 9).length / rs.length * 100) + '%', 'ocen 9–10')}${tile(sgn(gen), 'vs średnia portali')}${tile(fmt(sd, 2), 'rozrzut ocen')}</div>
  ${head('Rozkład ocen')}${distHTML}
  ${head('Dekady produkcji')}${colhead(true)}${bars(dec, k => k + '.', { vs: true })}
  ${head('Roczniki – ostatnie 15 lat')}${colhead()}${bars(yrs, k => String(k))}
  ${head('Gatunki', 'Min. 3 oceny · „vs widzowie” – o ile oceniasz wyżej/niżej niż portale, ponad swoją zwykłą różnicę.')}${colhead(true)}${bars(gen_, k => genreName(k) || k, { vs: true })}
  ${head('Regiony')}${colhead(true)}${bars(reg, k => REGION_NAMES[k] || k, { vs: true })}
  ${head('Kraje (główny kraj produkcji)')}${colhead(true)}${bars(ctry, k => COUNTRY[k] || k, { vs: true })}
  ${head('Długość')}${colhead()}${bars(lens, k => k)}
  ${head('Popularność tytułu')}${colhead(true)}${bars(pop, k => k, { vs: true })}
  ${head('Nagrody')}${colhead(true)}${bars(aw, k => k, { vs: true })}
  ${dirs.length ? head('Reżyserzy (min. 2 tytuły)') + colhead() + bars(dirs, k => k) : ''}
  ${acts.length ? head('Aktorzy (min. 3 tytuły)') + colhead() + bars(acts, k => k) : ''}
  ${head('Kiedy oceniałeś', 'Rok wystawienia oceny.')}${colhead()}${bars(ry, k => k)}
  ${head('Najwyżej i najniżej')}
  <table class="mini">${[...best.slice(0, 5), ...best.slice(-5)].map((x, i) => `${i === 5 ? '<tr><td colspan="3" style="color:var(--tx2)">…</td></tr>' : ''}<tr class="row-link" data-id="${x.t.id}"><td>${esc(x.t.t)} <small style="color:var(--tx2)">${x.t.y || ''}</small></td><td>portale ${fmt(quality(x.t))}</td><td><b>${x.r}</b></td></tr>`).join('')}</table>`;
}

/* ============ Analityka psychologiczna i społeczna: hipotezy z Twoich wyborów (nie test psychologiczny)
   Każda cecha = jak oceniasz określone rodzaje kina względem własnej średniej + co i jak często wybierasz. */
function psychoData(P) {
  const R = P.R, mu = P.mu, mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const has = (t, th) => feats(t).includes('h' + th);
  const lift = sel => { const a = R.filter(x => sel(x.t, x)); const d = a.length ? mean(a.map(x => x.r)) - mu : 0; return { d: d * a.length / (a.length + 6), n: a.length, share: a.length / R.length }; };
  const sq = (x, k = 1) => .5 + .5 * Math.tanh(x * k * 2.2);   // → [0,1]
  const nonEn = R.filter(x => x.t.lang && x.t.lang !== 'en').length / R.length;
  const niche = Math.max(0, Math.min(1, 1 - (P.mainstream - 3.5) / 2.5));
  const docs = R.filter(x => (x.t.g || []).includes(99)).length / R.length;
  const slow = lift(t => tempo(t)[0] < -.3), long = lift(t => typ(t) === 'm' && t.len > 135);
  const reflect = lift(t => has(t, 'psyche') || has(t, 'society') || has(t, 'truth') || has(t, 'faith'));
  const rel = lift(t => has(t, 'family') || has(t, 'love') || has(t, 'youth'));
  const thrill = lift(t => (t.g || []).some(g => [53, 27, 28, 10759].includes(g)) || has(t, 'crime'));
  const irony = lift(t => has(t, 'satire'));
  const old = lift((t, x) => t.y && (+(x.date || '').slice(0, 4) || new Date().getFullYear()) - t.y >= 25);
  const civic = lift(t => ['society', 'politics', 'law', 'truth', 'war', 'history'].some(h => has(t, h)));
  const money = lift(t => has(t, 'money') || has(t, 'media'));
  const pl = lift(t => (t.c || []).includes('PL'));
  const crowd = R.filter(x => x.t.fr || x.t.ir), dev = crowd.filter(x => Math.abs(x.r - (x.t.fr || x.t.ir) - P.generosity) >= 2).length / Math.max(1, crowd.length);
  // nawyki: bez dni importu hurtowego
  const bulk = bulkDates(), dated = R.filter(x => x.date && x.date > '2001' && !bulk.has(x.date));
  const mon = Array(12).fill(0), wd = Array(7).fill(0), perDay = {};
  for (const x of dated) { const d = new Date(x.date + 'T12:00:00'); mon[d.getMonth()]++; wd[d.getDay()]++; perDay[x.date] = (perDay[x.date] || 0) + 1; }
  const binge = Object.values(perDay).filter(n => n >= 3).length, days = Object.keys(perDay).length;
  const MON = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'], WD = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
  const winter = mon[10] + mon[11] + mon[0] + mon[1], summer = mon[5] + mon[6] + mon[7];
  const weekend = wd[5] + wd[6] + wd[0];
  return {
    psy: [
      { k: 'Otwartość na nowe doświadczenia', l: 'znane i sprawdzone', r: 'nowe i nieznane', v: .35 * P.nonUS + .25 * nonEn + .2 * niche + .2 * P.variety + docs * .5,
        hi: 'Sięgasz po kino z innych kultur, w innych językach i spoza głównego nurtu – ciekawość świata jest u Ciebie silna.', lo: 'Wolisz sprawdzone rejony kina – wiesz, czego chcesz, i nie tracisz czasu na eksperymenty.',
        ev: `${Math.round(P.nonUS * 100)}% spoza USA · ${Math.round(nonEn * 100)}% w innym języku niż angielski` },
      { k: 'Refleksyjność', l: 'emocje i akcja', r: 'myśl i sens', v: sq(reflect.d + .6 * slow.d + .4 * long.d + ((P.cCrit ?? 0) - (P.cAud ?? 0)), 1.2),
        hi: 'Najwyżej oceniasz filmy, które zostawiają z pytaniami – psychologia, sprawy społeczne, wiara, prawdziwe historie. Lubisz myśleć po seansie.', lo: 'Kino ma Cię przede wszystkim porwać – długie rozważania i powolne tempo rzadko Cię przekonują.',
        ev: `tematy refleksyjne: ${sg1(reflect.d)} pkt względem Twojej średniej (${reflect.n} tyt.) · wolne tempo: ${sg1(slow.d)}` },
      { k: 'Empatia i relacje', l: 'dystans', r: 'bliskość', v: sq(rel.d, 1.5),
        hi: 'Historie o rodzinie, miłości i dorastaniu trafiają w Ciebie mocniej niż przeciętnie – ważne są dla Ciebie ludzie i więzi.', lo: 'Opowieści o relacjach i rodzinie rzadziej Cię poruszają – cenisz raczej idee, intrygę lub formę.',
        ev: `rodzina/miłość/dorastanie: ${sg1(rel.d)} pkt (${rel.n} tyt.)` },
      { k: 'Poszukiwanie wrażeń', l: 'spokój', r: 'adrenalina', v: sq(thrill.d, 1.5) * .7 + Math.min(.3, thrill.share * .6),
        hi: 'Napięcie, zagrożenie i tempo działają na Ciebie – thrillery i kryminały oceniasz wysoko.', lo: 'Adrenalina nie jest tym, po co sięgasz – thrillery i akcja wypadają u Ciebie poniżej średniej.',
        ev: `thriller/akcja/kryminał: ${sg1(thrill.d)} pkt (${thrill.n} tyt.)` },
      { k: 'Ironia i dystans', l: 'serio', r: 'z przymrużeniem oka', v: sq(irony.d, 1.5),
        hi: 'Satyra i czarny humor to Twój język – cenisz inteligentny dystans do świata.', lo: 'Satyra i czarny humor rzadko Cię bawią – wolisz szczerość od ironii.',
        ev: `satyra i czarny humor: ${sg1(irony.d)} pkt (${irony.n} tyt.)` },
      { k: 'Nostalgia', l: 'tu i teraz', r: 'dawne czasy', v: sq(old.d, 1.5),
        hi: 'Starsze kino (25+ lat w chwili seansu) oceniasz wyżej niż nowe – masz sentyment do klasyki.', lo: 'Starsze kino wypada u Ciebie słabiej niż współczesne – żyjesz teraźniejszością ekranu.',
        ev: `filmy sprzed 25+ lat: ${sg1(old.d)} pkt (${old.n} tyt.)` },
      { k: 'Niezależność sądów', l: 'zgodny z tłumem', r: 'własne zdanie', v: Math.max(0, Math.min(1, (1 - (P.cAud ?? .5)) * .8 + dev * 1.2)),
        hi: 'Często oceniasz wyraźnie inaczej niż większość – masz własne kryteria i nie sugerujesz się średnią.', lo: 'Twoje oceny zwykle pokrywają się z opinią widzów – dobrze wyczuwasz to, co ogólnie uznawane za dobre.',
        ev: `zgodność z widzami: korelacja ${fmt(P.cAud ?? 0, 2)} · ${Math.round(dev * 100)}% ocen różni się o 2+ pkt` },
      { k: 'Wymagania wobec kina', l: 'wyrozumiały', r: 'surowy', v: .5 - P.generosity / 2,
        hi: 'Jesteś surowszy niż przeciętny widz – wysoką ocenę trzeba u Ciebie naprawdę zdobyć.', lo: 'Jesteś łaskawszy niż przeciętny widz – dajesz filmom kredyt zaufania.',
        ev: `średnio ${sg1(P.generosity)} pkt względem portali` },
    ],
    soc: [
      { k: 'Zaangażowanie społeczne', l: 'prywatne historie', r: 'sprawy publiczne', v: sq(civic.d, 1.5) * .7 + Math.min(.3, civic.share * .5),
        hi: 'Polityka, prawo, historia i problemy społeczne to tematy, które oceniasz najwyżej – interesuje Cię, jak działa świat i władza.', lo: 'Kino o polityce i sprawach publicznych rzadziej Cię przekonuje – wolisz historie osobiste.',
        ev: `polityka/prawo/historia/społeczeństwo: ${sg1(civic.d)} pkt (${civic.n} tyt.)` },
      { k: 'Świat pracy, pieniędzy i mediów', l: 'obojętny', r: 'fascynuje', v: sq(money.d, 1.5),
        hi: 'Biznes, pieniądze i media to dla Ciebie wciągający temat – lubisz zaglądać za kulisy gospodarki i władzy.', lo: 'Opowieści o biznesie i mediach nie są Twoim ulubionym tematem.',
        ev: `biznes/pieniądze/media: ${sg1(money.d)} pkt (${money.n} tyt.)` },
      { k: 'Lokalność', l: 'świat', r: 'Polska', v: sq(pl.d, 1.5) * .6 + Math.min(.4, pl.share * 2),
        hi: 'Polskie kino ma u Ciebie szczególne miejsce – oceniasz je wyżej niż inne.', lo: 'Polskie kino oceniasz chłodniej niż zagraniczne – szukasz raczej perspektywy z zewnątrz.',
        ev: `kino polskie: ${Math.round(pl.share * 100)}% ocen · ${sg1(pl.d)} pkt` },
      { k: 'Kino jako temat rozmów', l: 'własne odkrycia', r: 'to, o czym się mówi', v: Math.max(0, Math.min(1, (P.mainstream - 3.5) / 2.5)),
        hi: 'Oglądasz to, o czym się mówi – kino jest dla Ciebie także wspólnym tematem z innymi.', lo: 'Wybierasz tytuły, o których mało kto słyszał – lubisz odkrywać, zanim coś stanie się głośne.',
        ev: `typowa popularność Twoich tytułów: ok. ${kfmt(Math.round(10 ** P.mainstream))} głosów` },
    ],
    habits: dated.length >= 30 ? [
      `Najczęściej oceniasz w miesiącu: <b>${MON[mon.indexOf(Math.max(...mon))]}</b>; ${winter > summer * 1.4 ? 'zimą oglądasz wyraźnie więcej niż latem' : summer > winter * 1.1 ? 'latem oglądasz więcej niż zimą' : 'oglądasz równo przez cały rok'}.`,
      `Ulubiony dzień: <b>${WD[wd.indexOf(Math.max(...wd))]}</b>; weekend to ${Math.round(weekend / dated.length * 100)}% Twoich seansów${weekend / dated.length > .5 ? ' – kino to Twój sposób na odpoczynek' : weekend / dated.length < .38 ? ' – oglądasz głównie w tygodniu, wieczorami' : ''}.`,
      binge ? `Dni maratonów (3+ tytuły jednego dnia): <b>${binge}</b> z ${days} dni z seansami.` : 'Nie robisz maratonów – oglądasz po jednym tytule.',
    ] : [],
  };
}
const sg1 = x => (x >= 0 ? '+' : '−') + fmt(Math.abs(x), 1);
/* 22. Twój kanon: 20 tytułów, które najlepiej definiują Twój gust – wysoka ocena, typowe dla Twoich ulubionych i wyżej niż u innych */
function canonList() {
  const R = [...S.myRatings.entries()].map(([id, r]) => ({ t: S.byId.get(id), r: r.r })).filter(x => x.t);
  const hi = R.filter(x => x.r >= 8); if (hi.length < 8) return [];
  const sample = hi.length > 120 ? hi.filter((_, i) => i % Math.ceil(hi.length / 120) === 0) : hi;
  const scored = hi.map(x => {
    const rep = sample.reduce((a, y) => a + (y.t === x.t ? 0 : simTo(x.t, y.t)), 0) / Math.max(1, sample.length - 1);
    const q = quality(x.t), dist = q ? Math.max(-1, Math.min(2, x.r - q)) : 0;
    return [x.r * .6 + rep * 8 + dist * .45, x.t];
  }).sort((a, b) => b[0] - a[0]);
  const out = [], dirs = {};
  for (const [, t] of scored) { const d = (t.d || [])[0]; if (d && (dirs[d] = (dirs[d] || 0) + 1) > 2) continue; out.push(t); if (out.length >= 20) break; }
  return out;
}
function psychoHTML(P) {
  const D = psychoData(P);
  const row = x => { const v = Math.max(0, Math.min(1, x.v)), strong = Math.abs(v - .5) >= .12; return `${axis(x.k, x.l, x.r, v)}<div class="psy-t">${strong ? (v > .5 ? x.hi : x.lo) : 'Tu jesteś pośrodku – ani jedno, ani drugie nie dominuje.'}<small>${x.ev}</small></div>`; };
  const top = [...D.psy, ...D.soc].map(x => [x, Math.abs(Math.max(0, Math.min(1, x.v)) - .5)]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([x]) => `${x.k.split(' ')[0].replace(/^Świat$/, 'Biznes')}: ${x.v > .5 ? x.r : x.l}`);
  const can = canonList();
  return `${can.length ? `<div class="section-h">Twój kanon <small>${can.length}</small></div><div class="note">Tytuły, które najlepiej mówią, co lubisz: wysoko ocenione, podobne do reszty Twoich ulubionych i często ocenione przez Ciebie wyżej niż przez innych.</div><div class="shelf">${can.map(tile).join('')}</div>` : ''}
  <div class="section-h">Analityka psychologiczna</div>
  <div class="note">Najwyraźniej widać u Ciebie: <b>${esc(top.join(' · '))}</b>. To hipotezy wyliczone z tego, co wybierasz i jak oceniasz względem własnej średniej – nie diagnoza ani test osobowości.</div>
  <div class="axes">${D.psy.map(row).join('')}</div>
  <div class="section-h">Analityka społeczna</div>
  <div class="axes">${D.soc.map(row).join('')}</div>
  ${D.habits.length ? `<div class="section-h">Nawyki oglądania</div><div class="arch"><ul class="reasons">${D.habits.map(h => `<li>${h}</li>`).join('')}</ul></div>` : ''}`;
}
function viewProfile() {
  const v = $('#view'), P = profileData();
  if (!P) { v.innerHTML = `<div class="empty">Profil powstanie, gdy będzie co najmniej 20 Twoich ocen dopasowanych do katalogu.</div>`; return; }
  const arch = archetype(P);
  const pct = x => Math.round(x * 100) + '%';
  const lbl = f => featLabel(f);
  const regList = Object.entries(P.reg).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${REGION_NAMES[k] || k} ${pct(n / P.R.length)}`).join(' · ');
  const topThemes = Object.entries(P.themeCount).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const drift = [];
  if (P.driftEU != null && Math.abs(P.driftEU) > .08) drift.push(P.driftEU > 0 ? 'coraz częściej sięgasz po kino spoza USA' : 'ostatnio częściej wracasz do kina amerykańskiego');
  if (P.driftHeavy != null && Math.abs(P.driftHeavy) > .08) drift.push(P.driftHeavy > 0 ? 'wybierasz coraz poważniejsze tytuły' : 'ostatnio szukasz lżejszych historii');
  if (P.driftTV != null && Math.abs(P.driftTV) > .08) drift.push(P.driftTV > 0 ? 'seriale zajmują coraz więcej miejsca' : 'wracasz do filmów kosztem seriali');
  // zdania o Tobie – ostrożnie, jako hipotezy wynikające z wyborów
  const traits = [];
  if (P.themesM[0]) traits.push(`W filmach najmocniej reagujesz na: <b>${esc(P.themesM.filter(x => x.a > .1).slice(0, 3).map(x => lbl(x.f).replace('temat: ', '')).join(', ') || '—')}</b>.`);
  if (P.themesT[0]) traits.push(`W serialach cenisz: <b>${esc(P.themesT.filter(x => x.a > .1).slice(0, 3).map(x => lbl(x.f).replace('temat: ', '')).join(', ') || '—')}</b>.`);
  if (P.cCrit != null && P.cAud != null) traits.push(P.cCrit > P.cAud + .05 ? 'Twoje oceny są bliżej krytyków niż publiczności – zwracasz uwagę na warsztat i oryginalność, nie tylko na emocje.' : P.cAud > P.cCrit + .05 ? 'Twoje oceny są bliżej publiczności niż krytyków – liczy się dla Ciebie przede wszystkim to, jak film działa na widza.' : 'Twoje oceny równie dobrze zgadzają się z krytykami, jak z publicznością.');
  traits.push(P.sd < 1.3 ? 'Oceniasz spokojnie i konsekwentnie – rzadko skrajnie.' : 'Mocno różnicujesz oceny – wiesz, co Cię zachwyca, a co nie.');
  if (P.lens.length > 20) { const m = P.lens.reduce((a, b) => a + b, 0) / P.lens.length; traits.push(m > 125 ? 'Nie boisz się długich filmów – cierpliwość do wolnego tempa to Twoja mocna strona.' : 'Wolisz zwarte historie – rzadko sięgasz po bardzo długie filmy.'); }
  const part = S.profPart || 'portret';
  if (part === 'rok') { v.innerHTML = `<div class="seg seg5" style="margin:4px 0 14px">${[['portret', 'Portret'], ['gust', 'Mój gust'], ['hist', 'Historia'], ['stat', 'Statystyki'], ['rok', 'Rok']].map(([k, l]) => `<button data-prof="${k}" class="${part === k ? 'on' : ''}">${l}</button>`).join('')}</div>` + yearHTML(); return; }
  if (part === 'stat') { v.innerHTML = `<div class="seg seg5" style="margin:4px 0 14px">${[['portret', 'Portret'], ['gust', 'Mój gust'], ['hist', 'Historia'], ['stat', 'Statystyki'], ['rok', 'Rok']].map(([k, l]) => `<button data-prof="${k}" class="${part === k ? 'on' : ''}">${l}</button>`).join('')}</div>` + statsHTML(); return; }
  const seg = `<div class="seg seg5" style="margin:4px 0 14px">${[['portret', 'Portret'], ['gust', 'Mój gust'], ['hist', 'Historia'], ['stat', 'Statystyki'], ['rok', 'Rok']].map(([k, l]) => `<button data-prof="${k}" class="${part === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (part === 'gust') {
    const asp = aspectStats();
    v.innerHTML = seg + `<button class="quick" data-sl-open style="margin:0 0 14px"><i style="background:linear-gradient(135deg,#8e8e93,#48484a)">⚙︎</i><div><b>Dostosuj propozycje</b><span>${slSummary()}</span></div></button>` + declHTML() + (asp.length ? `<div class="section-h">Co decyduje o Twoich ocenach</div>
    <table class="mini">${asp.map(([k, [g, b]]) => `<tr><td>${ASPECTS[k][0]}</td><td class="good">${g ? '▲ ' + g : ''}</td><td class="bad">${b ? '▼ ' + b : ''}</td></tr>`).join('')}</table>` : '') + `
    <div class="section-h">Skąd jest kino, które oglądasz</div><div class="note">${esc(regList)}</div>
    <div class="section-h">Tematy, do których wracasz</div>
    <div class="f-chips">${topThemes.map(([f, n]) => `<span class="chip">${esc(THEME_NAMES[f.slice(1)] || f)} · ${n}</span>`).join('')}</div>
    <div class="note" style="margin-top:18px">Poniżej: czego model nauczył się z Twoich ocen – niezależnie od reguł powyżej.</div>
    ${tasteHTML('m', 'Filmy')}${tasteHTML('t', 'Seriale')}${tasteTimeHTML()}`;
    return;
  }
  if (part === 'hist') {
    v.innerHTML = seg + `
    <div class="section-h">Twój kanon</div>
    ${list(P.canon.map(x => x.t), 'mine')}
    ${P.dirs.length ? `<div class="section-h">Twoi twórcy</div><table class="mini">${P.dirs.slice(0, 8).map(x => `<tr><td>${esc(x.d)}</td><td>${x.n} tyt.</td><td>śr. ${fmt(x.avg)}</td></tr>`).join('')}</table>` : ''}
    ${(S.critics || []).length ? `<div class="section-h">Twoi krytycy</div><div class="note">Krytycy Filmwebu, których oceny są najbliższe Twoim (wspólne filmy · zgodność w granicy 1 pkt).</div>
      <table class="mini">${S.critics.map((c, i) => `<tr><td><b>${i + 1}. ${esc(c.name)}</b><br><small style="color:var(--tx2)">${esc(c.pub || '')}</small></td><td>${c.n} wsp.</td><td>${Math.round(c.agree * 100)}%</td></tr>`).join('')}</table>` : ''}
    <div class="section-h">Wbrew tłumowi – cenisz bardziej niż inni</div>
    <table class="mini">${P.above.map(x => `<tr><td>${esc(x.t.t)}</td><td>portale ${fmt(x.t.fr || x.t.ir)}</td><td class="good">Ty ${x.r}</td></tr>`).join('')}</table>
    <div class="section-h">Rozczarowania – cenisz mniej niż inni</div>
    <table class="mini">${P.below.map(x => `<tr><td>${esc(x.t.t)}</td><td>portale ${fmt(x.t.fr || x.t.ir)}</td><td class="bad">Ty ${x.r}</td></tr>`).join('')}</table>
    ${histHTML()}`;
    return;
  }
  v.innerHTML = seg + `
  <div class="eyebrow" style="margin-top:6px">Portret widza · ${P.R.length} ocen</div>
  <p class="lead">${esc(arch.slice(0, 3).map((x, i) => i ? x[0].toLowerCase() : x[0]).join(arch.length > 2 ? ', ' : ' i ').replace(/, ([^,]*)$/, ' i $1'))}.</p>
  <div class="note">To interpretacja Twoich wyborów filmowych – nie test psychologiczny.</div>
  <div class="section-h">Twój typ widza</div>
  ${arch.slice(0, 3).map(([n, d]) => `<div class="arch"><b>${n}</b><span>${d}</span></div>`).join('')}
  <div class="section-h">Twoje osie</div>
  <div class="axes">${axis('Wymagania', 'wyrozumiały', 'surowy', .5 - P.generosity / 2)}
  ${axis('Nastrój', 'lekko', 'poważnie', P.gravity)}
  ${axis('Popularność', 'nisza', 'hity', (P.mainstream - 3.5) / 2.5)}
  ${axis('Geografia', 'Hollywood', 'świat', P.nonUS)}
  ${axis('Epoka', 'klasyka', 'nowości', P.medYear ? (P.medYear - 1975) / 50 : .5)}
  ${axis('Różnorodność', 'wierny', 'eklektyczny', P.variety)}
  ${axis('Forma', 'filmy', 'seriale', P.tvShare * 1.6)}</div>
  <div class="section-h">Co mówią o Tobie Twoje wybory</div>
  <div class="arch"><ul class="reasons">${traits.map(t => `<li>${t}</li>`).join('')}</ul></div>
  ${drift.length ? `<div class="note">Zmiana w ostatnich 2 latach: ${drift.join('; ')}.</div>` : ''}
  ${(() => { try { return psychoHTML(P); } catch (e) { console.warn(e); return ''; } })()}`;
}

/* ================================================================== NASTRÓJ: lekko ↔ ciężko */
const G_LIGHT = { 35: 1, 10751: 1, 16: .8, 10402: .7, 10749: .5, 12: .5, 14: .3, 10762: 1, 10759: .3, 10765: .2, 28: .2 };
const G_HEAVY = { 10752: 1, 18: .6, 36: .6, 80: .45, 53: .5, 27: .4, 99: .35, 9648: .3, 10768: .8 };
const H_HEAVY = { war: 1, psyche: .7, society: .6, faith: .4, truth: .4, politics: .5, law: .3, medicine: .4, crime: .3, history: .3 };
const H_LIGHT = { love: .5, satire: .3, sport: .3, adventure: .3, art: .2, youth: .2 };
const FUN_G = new Set([35, 10751, 16, 10402, 10762]);
function heavinessRaw(t) { return heaviness(t); }
function heaviness(t) {   // ~ -1 (lekko) … +1 (ciężko)
  if (t._hv != null) return t._hv;
  let l = 0, h = 0;
  for (const g of t.g || []) { l += G_LIGHT[g] || 0; h += G_HEAVY[g] || 0; }
  for (const f of feats(t)) if (f[0] === 'h') { l += H_LIGHT[f.slice(1)] || 0; h += (H_HEAVY[f.slice(1)] || 0) * .6; }
  let v = Math.max(-1, Math.min(1, (h - l) / 1.6));
  const g = t.g || []; if (v < 0 && !g.some(x => FUN_G.has(x))) v = Math.max(v, (t.g || []).includes(18) ? .05 : 0);
  t._hv = v;
  return t._hv;
}
const PERIODS = { any: ['Dowolnie'], new: ['Nowości'], y5: ['Ostatnie 5 lat'], y2000: ['Od 2000'], y90: ['Lata 80–90.'], classic: ['Klasyka (do 1979)'] };
function inPeriod(t, p) {
  const y = t.y || 0, now = new Date().getFullYear();
  return p === 'any' || (p === 'new' && y >= now - 1) || (p === 'y5' && y >= now - 5) || (p === 'y2000' && y >= 2000) || (p === 'y90' && y >= 1980 && y < 2000) || (p === 'classic' && y && y < 1980);
}
const LENB = { any: 'Dowolnie', short: 'Krótko', mid: 'Średnio', long: 'Długo' };
function inLen(t, b) {
  if (b === 'any' || !t.len) return b === 'any';
  const tv = typ(t) === 't', L = t.len;
  if (b === 'short') return tv ? L <= 30 : L <= 100;
  if (b === 'mid') return tv ? L > 30 && L <= 55 : L > 100 && L <= 130;
  return tv ? L > 55 : L > 130;
}
function critSignal(t) {   // ważone odchylenie ocen „Twoich” krytyków od ich średniej
  if (!t.ctop || !(S.critics || []).length) return null;
  let num = 0, den = 0;
  for (const [i, v] of t.ctop) { const c = S.critics[i]; if (!c) continue; num += c.score * (v - c.mean); den += c.score; }
  return den ? num / (den + .3) : null;
}
function critAvg(t) {      // średnia ocen Twoich krytyków (ważona dopasowaniem)
  if (!t.ctop || !(S.critics || []).length) return null;
  let n = 0, d = 0;
  for (const [i, v] of t.ctop) { const c = S.critics[i]; if (!c) continue; n += c.score * v; d += c.score; }
  return d ? n / d : null;
}
function critRecommended(t) {   // polecają: wysoko u Twoich krytyków + co najmniej 7,0 dopasowania do Ciebie
  const a = critAvg(t);
  return a != null && (a >= 7.5 || (critSignal(t) ?? 0) >= .3) && (S.preds.get(t.id) ?? 0) >= 7;
}
function isSure(t) { const p = S.preds.get(t.id) || 0, u = (S.unc && S.unc.get(t.id)) || 9, r = S.risk && S.risk.get(t.id); return p - .5 * u >= 7.6 && !(r > .22); }

/* ================================================================== MÓJ GUST – jawne reguły
   Klucze: s:specjalne, r:region, c:kraj, g:gatunek, h:temat. Poziomy: never (nie pokazuj),
   top (tylko wybitne), dislike, like, love. Działają podwójnie: filtrują listy i przesuwają
   prognozę – siła przesunięcia dobierana automatycznie na Twoich ocenach. */
const TASTE_LV = [['never', 'Nie pokazuj'], ['top', 'Tylko wybitne'], ['dislike', 'Nie lubię'], ['', 'Obojętne'], ['like', 'Lubię'], ['love', 'Uwielbiam']];
const TASTE_ADJ = { never: -1.4, top: -.5, dislike: -.6, like: .35, love: .6 };
const TOP_Q = 7.6;     // „wybitne”: średnia Filmweb/IMDb co najmniej tyle
const SPECIAL = {
  classic: ['Klasyka (przed 1980)', t => t.y && t.y < 1980],
  y80: ['Kino lat 80.', t => t.y >= 1980 && t.y < 1990],
  y90: ['Kino lat 90.', t => t.y >= 1990 && t.y < 2000],
  anim: ['Animacje', t => (t.g || []).includes(16)],
  animAsia: ['Animacje azjatyckie (anime)', t => (t.g || []).includes(16) && (t.c || []).slice(0, 2).some(c => REGION[c] === 'asia')],
  romcom: ['Komedie romantyczne', isRomcom],
  superhero: ['Superbohaterowie (Marvel, DC)', t => feats(t).includes('hsuperhero')],
  fantasy: ['Fantasy', t => (t.g || []).includes(14) || feats(t).includes('hfantasy')],
  kids: ['Familijne i dla dzieci', t => (t.g || []).includes(10751) || (t.g || []).includes(10762)],
  docs: ['Dokumenty', t => (t.g || []).includes(99)],
  reality: ['Reality i talk-show', t => (t.g || []).some(g => [10764, 10767, 10763].includes(g))],
};
const TASTE_COUNTRIES = ['PL', 'FR', 'IT', 'GB', 'DE', 'ES', 'CZ', 'DK', 'SE', 'NO', 'BE', 'IE', 'HU', 'RO', 'IS', 'FI', 'AT', 'US', 'CA', 'AU', 'JP', 'KR', 'CN', 'IN', 'IR', 'IL', 'TR', 'RU', 'MX', 'AR', 'BR'];
const COUNTRY_ADJ = { PL: 'polskie', FR: 'francuskie', IT: 'włoskie', GB: 'brytyjskie', DE: 'niemieckie', ES: 'hiszpańskie', CZ: 'czeskie', DK: 'duńskie', SE: 'szwedzkie', NO: 'norweskie', US: 'amerykańskie', JP: 'japońskie', KR: 'koreańskie' };
function tasteLabel(k) {
  const p = k[0], v = k.slice(2);
  if (p === 's') return SPECIAL[v]?.[0] || v;
  if (p === 'r') return (REGION_NAMES[v] || v).replace(/^kino /, 'kino ');
  if (p === 'c') return 'kino ' + (COUNTRY_ADJ[v] || (COUNTRY[v] || v));
  if (p === 'g') return genreName(v) || v;
  if (p === 'h') return THEME_NAMES[v] || v;
  return k;
}
/* komedia romantyczna = romans jest głównym wątkiem: słowo kluczowe „romantic comedy” albo komedia+romans jako dwa pierwsze gatunki.
   Czarne komedie i satyry (np. „Zaproszenie” – farsa o małżeństwie w stylu „Rzezi”) nie są komediami romantycznymi. */
function isRomcom(t) {
  const g = t.g || []; if (!g.includes(35) || !g.includes(10749)) return false;
  const kw = (S.meta || {}).keywords || {}, names = (t.k || []).map(k => (kw[k] || '').toLowerCase());
  if (names.some(n => /dark comedy|black comedy|satire|farce|marriage crisis|dinner party/.test(n))) return false;
  if (names.some(n => /romantic comedy|rom-com|romcom/.test(n))) return true;
  const top = g.slice(0, 2); return top.includes(35) && top.includes(10749) && !g.includes(18);
}
function ruleMatch(k, t) {
  const p = k[0], v = k.slice(2);
  if (p === 's') return !!SPECIAL[v]?.[1](t);
  if (p === 'r') return (t.c || []).slice(0, 2).some(c => (REGION[c] || 'other') === v);
  if (p === 'c') return (t.c || []).slice(0, 2).includes(v);
  if (p === 'g') return (t.g || []).includes(+v);
  if (p === 'h') return feats(t).includes('h' + v);
  return false;
}
function ruleHits(t) {
  if (t._rh) return t._rh;
  const out = [];
  for (const [k, lv] of Object.entries(S.local.taste || {})) if (lv && ruleMatch(k, t)) out.push([k, lv]);
  return (t._rh = out);
}
const quality = t => { const q = [t.fr, t.ir].filter(Boolean); return q.length ? q.reduce((a, b) => a + b, 0) / q.length : (t.tv > 50 ? t.tr : 0); };
function tasteAdj(t) {
  let a = 0;
  for (const [, lv] of ruleHits(t)) a += lv === 'top' ? (quality(t) >= TOP_Q ? 0 : TASTE_ADJ.top) : TASTE_ADJ[lv];
  return Math.max(-1.5, Math.min(1, a));
}
function tasteBlocked(t) {   // ukryte regułami (nie dotyczy wyszukiwania i listy „Chcę zobaczyć”)
  if (S.want && S.want.has(t.id)) return false;
  for (const [, lv] of ruleHits(t)) if (lv === 'never' || (lv === 'top' && quality(t) < TOP_Q)) return true;
  return false;
}
const adjP = (t, p) => Math.max(1, Math.min(10, p + (S.ruleK || 0) * tasteAdj(t)));
/* Startowe reguły z Twoich deklaracji (25.11) – możesz je zmienić w Profil → Mój gust */
function seedTaste() {
  if (S.local.tasteSeeded) return;
  const T0 = S.local.taste || {}, T = S.local.taste = {};
  Object.assign(T, {
    's:classic': 'top', 's:anim': 'dislike', 's:animAsia': 'never', 'r:asia': 'top',
    'r:eu': 'like', 'c:IT': 'like', 'c:CZ': 'like', 'c:FR': 'like', 'c:GB': 'like', 'c:ES': 'dislike',
    'r:pl': 'top', 'c:PL': 'like',
    'h:war': 'like', 'h:spy': 'like', 'h:terror': 'like',
    's:romcom': 'dislike', 's:fantasy': 'dislike', 's:superhero': 'never',
  }, T0);
  // dawne deklaracje (♥/✕) przechodzą do reguł
  for (const [k, v] of Object.entries(S.local.decl || {})) {
    const f = k.split('|')[1]; if (!f || !v) continue;
    const key = f[0] + ':' + f.slice(1);
    if ('rgh'.includes(f[0]) && !T[key]) T[key] = v > 0 ? 'like' : 'dislike';
  }
  S.local.decl = {};
  S.local.tasteSeeded = 1; saveLocal();
}

/* ================================================================== FILTRY */
function passes(t, f, ignoreSeen) {
  if (f.wantOnly && !S.want.has(t.id)) return false;
  if ((f.people || []).length && !f.people.some(p => (t[p[0]] || []).includes(p.slice(2)))) return false;
  if (f.type === 'movie' && t.id[0] !== 'm') return false;
  if (f.type === 'tv' && t.id[0] !== 't') return false;
  if (f.genres.length && !f.genres.every(g => (t.g || []).includes(+g))) return false;
  if (f.moods.length) { const hv = heaviness(t); if (!f.moods.some(m => (m === 'light' && hv <= -.15) || (m === 'heavy' && hv >= .25) || (m === 'mid' && hv > -.15 && hv < .25))) return false; }
  if (f.periods.length && !f.periods.some(p => inPeriod(t, p))) return false;
  if (f.lens.length && !f.lens.some(b => inLen(t, b))) return false;
  if (f.crit.length && !f.crit.some(i => (t.ctop || []).some(([r, v]) => r === +i && v >= 7))) return false;
  if (f.critRec && !critRecommended(t)) return false;
  if (f.minCra && !(t.cra >= f.minCra)) return false;
  if (f.themes && f.themes.length) { const fs = feats(t); if (!f.themes.some(h => fs.includes('h' + h))) return false; }
  if (f.mini && !(typ(t) === 't' && (t.seasons || 0) <= 1)) return false;
  if (f.sure && !isSure(t)) return false;
  if (f.newSvc && !newOnServices(t)) return false;
  if (t.y && (t.y < f.yFrom || t.y > f.yTo)) return false;
  if (!t.y && (f.yFrom > 1920 || f.yTo < 2030)) return false;
  if (f.rtMax && t.len && t.len > f.rtMax) return false;
  const pv = t.pv || {};
  const provSel = f.onlySubs ? S.local.subs : f.provs;
  if (provSel.length && !provSel.some(p => pv[p] && 'sfa'.includes(pv[p]))) return false;
  const sel = Object.entries(f.awSel || {});
  if (sel.length && !sel.some(([code, mode]) => mode === 'win' ? (t.aw || []).includes(code) : mode === 'nom' ? (t.an || []).includes(code) : ((t.aw || []).includes(code) || (t.an || []).includes(code)))) return false;
  if (f.awards.length) {
    const pool = f.awardMode === 'win' ? (t.aw || []) : [...(t.aw || []), ...(t.an || [])];
    if (!f.awards.some(a => pool.includes(a))) return false;
  }
  if (f.minFw && !(t.fr >= f.minFw)) return false;
  if (f.minImdb && !(t.ir >= f.minImdb)) return false;
  if (f.minRt && !(t.rt >= f.minRt)) return false;
  if (f.minMc && !(t.mc >= f.minMc)) return false;
  if (f.minVotes && (t.iv || t.tv || 0) < f.minVotes) return false;
  if (f.country === 'PL' && !(t.c || []).includes('PL')) return false;
  if (f.regions && f.regions.length && !f.regions.includes(regionOf(t))) return false;
  if (f.country === 'notUS' && (t.c || [])[0] === 'US') return false;
  if (!ignoreSeen && f.hideSeen && (S.myRatings.has(t.id) || S.local.hidden[t.id])) return false;
  if (!ignoreSeen && !S.myRatings.has(t.id) && tasteBlocked(t)) return false;
  return true;
}
function activeFilterCount() {
  const f = S.f, d = DEFAULT_F(); let n = 0;
  for (const k of Object.keys(d)) {
    if (k === 'sort' || k === 'awardMode') continue;
    if (JSON.stringify(f[k]) !== JSON.stringify(d[k])) n++;
  }
  return n;
}
function topScore(t) {   // najwyżej oceniane z uwzględnieniem liczby głosów (średnia Bayesa)
  const q = quality(t); if (!q) return 0;
  const v = t.iv || (t.tv || 0) * 8;
  return (v * q + 25000 * 6.4) / (v + 25000);
}
function sortFn(sort) {
  const P = t => S.preds.get(t.id) ?? 0;
  return {
    match: (a, b) => (P(b) + yearBonus(b) + (b.pop > 30 ? .02 : 0)) - (P(a) + yearBonus(a) + (a.pop > 30 ? .02 : 0)),
    fw: (a, b) => (b.fr || 0) - (a.fr || 0),
    imdb: (a, b) => (b.ir || 0) - (a.ir || 0),
    rt: (a, b) => (b.rt ?? -1) - (a.rt ?? -1),
    mc: (a, b) => (b.mc ?? -1) - (a.mc ?? -1),
    pure: (a, b) => (Math.round(P(b) * 10) - Math.round(P(a) * 10)) || (yearBonus(b) - yearBonus(a)),   // dokładnie wg pokazanej oceny „dla Ciebie”
    top: (a, b) => topScore(b) - topScore(a),
    cra: (a, b) => (b.cra || 0) - (a.cra || 0),
    new: (a, b) => (b.y || 0) - (a.y || 0),
    pop: (a, b) => (b.pop || 0) - (a.pop || 0),
    votes: (a, b) => (b.iv || b.tv || 0) - (a.iv || a.tv || 0),
  }[sort] || ((a, b) => P(b) - P(a));
}

function search(q) {
  q = q.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return S.cat.filter(t => norm(t.t).includes(q) || norm(t.ot).includes(q) ||
    (t.d || []).some(x => norm(x).includes(q)) || (t.a || []).some(x => norm(x).includes(q)));
}

/* ================================================================== WIDOKI */
function render() {
  document.getElementById('bootPill')?.remove();
  const titles = { rec: 'Dla Ciebie', browse: 'Katalog', mine: 'Moje', profile: 'Profil', stats: 'Trafność' };
  $('#title').innerHTML = S.tab === 'rec'
    ? `<span class="logo" aria-label="Kinoteka"><b>KINO</b>TEKA</span><span class="logo-sub">Fryderyk’s Choice</span>`
    : titles[S.tab];
  $('#title').classList.toggle('brand', S.tab === 'rec');
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  $('#searchBar').hidden = S.tab !== 'browse';
  $('#filterBtn').hidden = !(S.tab === 'rec' || S.tab === 'browse');
  const n = activeFilterCount(); $('#filterCount').hidden = !n; $('#filterCount').textContent = n;
  renderChips();
  ({ rec: viewRec, browse: viewBrowse, mine: viewMine, profile: viewProfile, stats: viewStats })[S.tab]();
}

function renderChips() {
  const el = $('#chips');
  if (true) { el.innerHTML = ''; el.style.display = 'none'; return; }   // szybkie filtry usunięte – wszystko pod przyciskiem Filtry
  const f = S.f;
  const chips = [
    ['type:all', 'Wszystko', f.type === 'all'], ['type:movie', 'Filmy', f.type === 'movie'], ['type:tv', 'Seriale', f.type === 'tv'],
    ['moods:light', '☀︎ Lekko', f.moods.includes('light')], ['moods:heavy', '◐ Na poważnie', f.moods.includes('heavy')],
    ['periods:new', 'Nowości', f.periods.includes('new')],  ['sure', '★ Pewniaki', f.sure], ['newSvc', '✦ Nowe w serwisach', f.newSvc], ['themes:spy', '🕵︎ Szpiegowskie', (f.themes || []).includes('spy')], ['critRec', '✎ Twoi krytycy polecają', f.critRec], ['lens:short', 'Krótko', f.lens.includes('short')],
  ];
  if (S.local.subs.length) chips.push(['subs', 'Moje serwisy', f.onlySubs]);
  chips.push(['eu', 'Europejskie', (f.regions || []).includes('eu')], ['pl', 'Polskie', f.country === 'PL'], ['aw:oscar', 'Oscary', f.awards.includes('oscar')]);
  const vis = S.chipsAll ? chips : chips.filter((c, i) => i < 5 || c[2]);
  el.innerHTML = vis.map(([k, l, on]) => `<button class="chip${on ? ' on' : ''}" data-chip="${k}">${l}</button>`).join('')
    + `<button class="chip ghost" data-chip="__more">${S.chipsAll ? 'Mniej' : 'Więcej…'}</button>`;
}

function card(t, mode) {
  const p = S.preds.get(t.id), mine = S.myRatings.get(t.id);
  const poster = t.p ? `style="background-image:url('${IMG}w185${t.p}')"` : '';
  const genres = (t.g || []).map(genreName).filter(Boolean).slice(0, 2).join(', ');
  const meta = [t.id[0] === 't' ? 'Serial' : null, t.y, genres, t.len ? t.len + ' min' : null].filter(Boolean).join(' · ');
  const sc = [];
  if (t.fr) sc.push(`<span class="sc">Filmweb <b>${fmt(t.fr)}</b></span>`);
  if (t.ir) sc.push(`<span class="sc">IMDb <b>${fmt(t.ir)}</b></span>`);
  if (t.rt != null && mode !== 'rec' && mode !== 'newsvc') sc.push(`<span class="sc">RT <b>${t.rt}%</b></span>`);
  if (t.mc != null && mode !== 'rec' && mode !== 'newsvc') sc.push(`<span class="sc">MC <b>${t.mc}</b></span>`);
  if (!t.ir && !t.fr && t.tv > 30) sc.push(`<span class="sc">TMDB <b>${fmt(t.tr)}</b></span>`);
  const aw = (t.aw || []).length ? `<span class="aw">🏆 ${t.aw.slice(0, 3).map(a => AWARDS[a]).join(', ')}</span>` : '';
  const nsv = mode === 'newsvc' || S.f.newSvc ? newOnServices(t) : null;
  const nsb = nsv ? `<span class="aw nsv">✦ ${esc(nsv.l)} · ${dpl(nsv.d)}</span>` : '';
  const provs = Object.entries(t.pv || {}).filter(([, c]) => 'sfa'.includes(c)).sort((a, b) => (provInfo(a[0])?.[2] ?? 99) - (provInfo(b[0])?.[2] ?? 99)).slice(0, 3)
    .map(([id]) => { const pi = provInfo(id); return pi?.[1] ? `<img src="${IMG}w45${pi[1]}" alt="${esc(pi[0])}" title="${esc(pi[0])}" loading="lazy">` : ''; }).join('');
  const avb = mode === 'want' ? availBadge(t) : '';
  const why = mode === 'crit' ? t._critWhy : mode === 'dna' ? t._dnaWhy : mode === 'rec' || mode === 'newsvc' ? explain(t, 1)[0] : '';
  const right = mine ? `<div class="mine"><b>${mine.r}</b><span>Ty</span></div>`
    : p != null ? `<div class="pred"><b>${fmt(p)}</b><span>${(rg => rg ? `dla Ciebie · ${rg[0]}–${rg[1]}` : 'dla Ciebie')(predRange(t, p))}</span>${PRED_SORT.has(mode) ? (newSeason(t) ? `<i class="fresh" title="Wyżej na liście: nowy sezon ${freshYear(t)}">nowy sezon</i>` : (t.y || 0) >= 2020 ? `<i class="fresh" title="Wyżej na liście, bo z ${t.y}">nowe</i>` : '') : ''}</div>` : '';
  return `<button class="card" data-id="${t.id}">
    <div class="poster" ${poster}>${t.p ? '' : `<div class="ph">${esc(t.t)}</div>`}</div>
    <div class="info"><div class="ttl">${esc(t.t)}</div><div class="sub">${esc(meta)}</div>
      ${nsb}${avb}${why ? `<div class="why">${esc(why)}</div>` : aw}
      <div class="scores">${sc.join('')}</div>${provs ? `<div class="provs">${provs}</div>` : ''}</div>${right}</button>`;
}

const ACT_MODES = new Set(['rec', 'dna', 'want', 'newsvc', 'crit', 'like', 'coll']);
function cardActs(t, mode) {
  const w = S.want.has(t.id);
  return `<div class="cact" data-cid="${t.id}"><button data-ca="rate">✓ Oceń</button><button data-ca="later">${mode === 'want' ? 'Usuń' : w ? '★ Na liście' : '+ Później'}</button><button data-ca="no" aria-label="Nie dla mnie">✕</button></div>`;
}
function list(items, mode, src) {
  if (PRED_SORT.has(mode)) items = byPred(items);
  const shown = items.slice(0, S.limit), acts = ACT_MODES.has(mode);
  return `<div class="list${acts ? ' wacts' : ''}" data-src="${esc(src || mode || '')}">${shown.map(t => acts ? `<div class="cw">${card(t, mode)}${cardActs(t, mode)}</div>` : card(t, mode)).join('')}</div>` +
    (items.length > S.limit ? `<button class="more" data-more>Pokaż więcej (${items.length - S.limit})</button>` : '');
}

function tile(t) {
  const p = S.preds.get(t.id), mine = S.myRatings.get(t.id);
  return `<button class="tile" data-id="${t.id}"><div class="poster" ${t.p ? `style="background-image:url('${IMG}w342${t.p}')"` : ''}>${t.p ? '' : `<div class="ph">${esc(t.t)}</div>`}</div>
    <div class="t1">${esc(t.t)}</div><div class="t2">${mine ? `Twoja ocena <b>${mine.r}</b>` : p != null ? `<b>${fmt(p)}</b> · ${t.y || ''}` : t.y || ''}</div></button>`;
}
/* Nowości z ostatniego miesiąca na Twoich serwisach (Netflix, HBO Max, Apple TV+ albo te zaznaczone w filtrach) */
function myServices() {
  if (S.local.subs && S.local.subs.length) return S.local.subs.map(String);
  const P = S.meta.providers || {}, out = Object.keys(P).filter(id => /^(netflix|hbo max|max|apple tv\+?|apple tv plus)$/i.test(String((P[id] || [])[0] || '').trim()));
  return out.length ? out : ['8', '1899', '350'];
}
function availInfo(t) {   // dostępność na Twoich serwisach / w streamingu / do wypożyczenia
  const pv = t.pv || {}, mine = myServices(), name = id => provInfo(id)?.[0] || id;
  const my = mine.filter(id => pv[id] && 'sfa'.includes(pv[id])).map(name);
  const other = Object.keys(pv).filter(id => 'sfa'.includes(pv[id]) && !mine.includes(id)).sort((a, b) => (provInfo(a)?.[2] ?? 99) - (provInfo(b)?.[2] ?? 99)).map(name);
  const rent = Object.keys(pv).some(id => 'rb'.includes(pv[id]));
  return { my, other, rent, k: my.length ? 'mine' : other.length ? 'stream' : rent ? 'rent' : 'none' };
}
function availBadge(t) {
  const A = availInfo(t);
  if (A.k === 'mine') return `<span class="avl mine">▶ U Ciebie: ${esc(A.my.join(', '))}</span>`;
  if (A.k === 'stream') return `<span class="avl other">Nie na Twoich serwisach · jest na: ${esc(A.other.slice(0, 2).join(', '))}${A.other.length > 2 ? ` +${A.other.length - 2}` : ''}</span>`;
  if (A.k === 'rent') return `<span class="avl none">Tylko do wypożyczenia lub kupienia</span>`;
  return `<span class="avl none">Teraz niedostępne w streamingu w Polsce</span>`;
}
function newOnServices(t, days = 31) {
  const on = myServices().filter(p => (t.pv || {})[p] && 'sfa'.includes(t.pv[p])); if (!on.length) return null;
  const cut = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10), now = today();
  const pn = p => ((provInfo(p) || [])[0] || 'serwis');
  let best = null; const cand = (d, l) => { if (d && d >= cut && d <= now && (!best || d > best.d)) best = { d, l }; };
  for (const p of on) if (t.pa && t.pa[p]) cand(t.pa[p], 'Nowość w ' + pn(p));
  if (typ(t) === 't') { if (t.rd && t.rd >= cut) cand(t.rd, 'Nowy serial · ' + pn(on[0])); else cand(t.ns, 'Nowy sezon · ' + pn(on[0])); }
  else cand(t.rd, 'Premiera · ' + pn(on[0]));
  return best;
}
function newSvcRecs(items) {
  return items.filter(t => (S.preds.get(t.id) ?? 0) >= 7 && newOnServices(t))
    .sort((a, b) => (S.preds.get(b.id) - .3 * (S.unc?.get(b.id) || 0)) - (S.preds.get(a.id) - .3 * (S.unc?.get(a.id) || 0)));
}
/* kolejność wyświetlania: zawsze od najwyższej prognozy „dla Ciebie” (przy remisie – kolejność modelu) */
/* Preferencja świeżości: wolisz oglądać kino po 2010, najchętniej po 2020. Nie zmienia prognozy oceny
   (liczba na karcie zostaje uczciwa), tylko kolejność i wybór we wszystkich sekcjach. */
const newSeason = t => typ(t) === 't' && t.ns && +t.ns.slice(0, 4) >= new Date().getFullYear() - 1 && +t.ns.slice(0, 4) > (t.y || 0) && +t.ns.slice(0, 4) - (t.y || 0) <= 8 && (!t.seasons || t.seasons <= 8);   // sezon z tego lub zeszłego roku
const freshYear = t => newSeason(t) ? +t.ns.slice(0, 4) : (t.y || 0);
const ASIA_LANG = new Set(['ko', 'ja', 'zh', 'cn', 'th', 'hi', 'ta', 'te', 'ml', 'kn', 'bn', 'mr', 'id', 'ms', 'vi', 'tl', 'ur']);
const isAsian = t => regionOf(t) === 'asia' || ASIA_LANG.has(t.lang);
const isKids = t => { const g = t.g || []; return g.includes(10762) || (g.includes(16) && g.includes(10751)) || (typ(t) === 't' && g.includes(16) && t.len && t.len <= 15); };
const isSpecial = t => typ(t) === 'm' && ((t.g || []).includes(10770) || /\b(special|specjal\w*|świąteczn\w*|christmas|dzień doktora)\b/i.test((t.t || '') + ' ' + (t.ot || '')) || (t.len && t.len < 40));
/* co trafia do rekomendacji: bez bajek dla dzieci, odcinków specjalnych i kina azjatyckiego (kraj lub język) – chyba że jest na liście „Chcę zobaczyć” */
const NOREC_G = new Set([10763, 10764, 10766, 10767]);   // wiadomości, reality, telenowele, talk-show
/* stand-up: słowa kluczowe TMDB, gatunek Filmwebu albo „Komik: Tytuł” (komedia, a nazwisko przed dwukropkiem jest w obsadzie) */
const STANDUP_RX = /stand.?up|comedy special|komedia stand/i;
function isStandup(t) {
  if (t._su != null) return t._su;
  const kw = (S.meta || {}).keywords || {}, fg = (S.meta || {}).fwgenres || {};
  let v = (t.k || []).some(k => STANDUP_RX.test(kw[k] || '')) || (t.fg || []).some(g => STANDUP_RX.test(fg[g] || ''));
  if (!v && typ(t) === 'm' && (t.g || []).includes(35) && (t.g || []).every(g => g === 35 || g === 99) && (!t.len || t.len <= 100)) {
    const head = ((t.ot || t.t || '').split(':')[0] || '').trim().toLowerCase();
    v = /:/.test(t.ot || t.t || '') && (t.a || []).some(a => a.toLowerCase() === head);
  }
  return (t._su = v);
}
function isTalk(t) {
  if (t._tk != null) return t._tk;
  const kw = (S.meta || {}).keywords || {}, names = (t.k || []).map(k => (kw[k] || '').toLowerCase()).join('|');
  const g = t.g || [];
  return t._tk = typ(t) === 't' && ((t.tt && 'rknv'.includes(t.tt)) || /talk show|web series|youtube|vlog|late.?night|podcast|variety show|game show/.test(names) || (t.len && t.len <= 15 && !g.includes(16) && g.length <= 1));
}
const recOK = t => !isStandup(t) && !isTalk(t) && (S.want.has(t.id) || (!isAsian(t) && !noLatin(t) && !isKids(t) && !isSpecial(t) && !(t.g || []).some(g => NOREC_G.has(g))));
const yearBonus = t => { const y = freshYear(t); if (!y) return -.2; return y >= 2020 ? .6 : y >= 2015 ? .35 : y >= 2010 ? .2 : y >= 2000 ? 0 : y >= 1990 ? -.35 : y >= 1980 ? -.7 : -1; };
/* 7. seriale: model ma dla nich mniej danych (bliźniacy obejmują tylko filmy), więc w kolejności pomaga ocena widzów Filmwebu/IMDb */
const tvQ = t => { if (typ(t) !== 't') return 0; const q = quality(t); return q ? .15 * Math.max(-1, Math.min(1.5, q - 7.5)) : 0; };
const prio = t => (S.preds.get(t.id) ?? -1) + yearBonus(t) + tvQ(t);
const byPred = arr => arr.map((t, i) => [t, i]).sort((a, b) => (prio(b[0]) - prio(a[0])) || a[1] - b[1]).map(x => x[0]);
const PRED_SORT = new Set(['rec', 'newsvc', 'dna', 'coll', 'like']);
function shelf(title, items, more) {
  if (!items.length) return '';
  if (!items.some(t => S.myRatings.has(t.id))) items = byPred(items);
  return `<div class="shelf-blk" data-shelfk="${esc(title)}"><div class="section-h">${esc(title)}${more ? `<small>${more}</small>` : ''}</div><div class="shelf" data-src="${esc(title)}">${items.map(tile).join('')}</div></div>`;
}
function hero(t) {
  const bg = t.bd ? `${IMG}w1280${t.bd}` : t.p ? `${IMG}w780${t.p}` : '';
  const why = explain(t, 1)[0] || '';
  const meta = [typ(t) === 't' ? 'Serial' : 'Film', t.y, (t.g || []).slice(0, 2).map(genreName).join(', ')].filter(Boolean).join(' · ');
  return `<button class="hero" data-id="${t.id}" ${bg ? `style="background-image:url('${bg}')"` : ''}>
    <div class="h-top"><div class="eyebrow">Na dziś dla Ciebie</div><h2>${esc(t.t)}</h2></div>
    <div class="h-bot">${why ? `<div class="why">${esc(why)}</div>` : ''}
      <div class="h-meta"><span class="match"><b>${fmt(S.preds.get(t.id))}</b> dla Ciebie</span><span>${esc(meta)}</span></div></div></button>`;
}
/* 9. które tytuły widziałeś na półkach (raz dziennie) – długo pomijane uczą model delikatnie „raczej nie” */
function logImpressions(ids) {
  const I = S.local.imp = S.local.imp || {}, d = today();
  for (const id of ids) { const x = I[id]; if (!x) I[id] = [1, d]; else if (x[1] !== d) { x[0]++; x[1] = d; } }
  const ks = Object.keys(I); if (ks.length > 4000) ks.sort((a, b) => I[a][1].localeCompare(I[b][1])).slice(0, ks.length - 3500).forEach(k => delete I[k]);
  saveLocal();
}
function viewRec() {
  const v = $('#view');
  if (!S.model) {
    v.innerHTML = `<div class="empty">Potrzebuję co najmniej 15 Twoich ocen dopasowanych do katalogu, żeby nauczyć się Twojego gustu.<br><br>Teraz mam: ${trainingSamples().length}.</div>`;
    return;
  }
  let items = S.cat.filter(t => passes(t, S.f) && !S.myRatings.has(t.id) && !S.local.hidden[t.id] && recOK(t));
  items = S.f.sort === 'match' ? byPred(rankRecs(items)) : items.sort(sortFn(S.f.sort));
  if (!items.length) { v.innerHTML = `<div class="empty">Nic nie pasuje do tych filtrów.<br><br><button class="btn" data-reset-quick>Wyczyść filtry</button></div>`; return; }
  const filtered = activeFilterCount() > 0 || S.f.sort !== 'match';
  let html = '';
  if (!filtered) {
    const used = new Set();
    const pick = (arr, n, o = {}) => { const out = []; let docs = 0; const cap = o.docs ?? 3;
      for (const t of arr) { if (out.length >= n) break; if (used.has(t.id)) continue;
        if (!o.old && (t.y || 0) < 1990 && !S.want.has(t.id)) continue;
        const doc = (t.g || []).includes(99); if (doc && docs >= cap) continue;
        out.push(t); used.add(t.id); if (doc) docs++; }
      return out; };
    const top = pick(items.filter(t => t.p || t.bd), 1)[0];
    if (top) html += hero(top);
    const tool = (attr, ic, bg, l) => `<button class="tool" ${attr}><i style="background:${bg}">${ic}</i><span>${l}</span></button>`;
    html += `<div class="tools">${tool('data-pick="start"', '?', 'linear-gradient(135deg,#ff375f,#bf5af2)', 'Co dziś?')}${tool('data-dna="cand"', '✦', 'linear-gradient(135deg,#ffd60a,#ff375f)', 'DNA')}${tool('data-like-open', '≈', 'linear-gradient(135deg,#30d158,#64d2ff)', 'Podobne')}${tool('data-quick', '⚡︎', 'linear-gradient(135deg,#5e5ce6,#0a84ff)', 'Dopasuj')}${tool('data-duelskip', '⚔︎', 'linear-gradient(135deg,#ff9f0a,#ff375f)', 'Pojedynki')}${tool('data-fest', '🏆', 'linear-gradient(135deg,#ffd60a,#ff9f0a)', 'Festiwale')}${tool('data-surprise', '🎲', 'linear-gradient(135deg,#64d2ff,#5e5ce6)', 'Zaskocz mnie')}${tool('data-qseen', '👆', 'linear-gradient(135deg,#30d158,#ffd60a)', 'Oceń serią')}</div>`;
    const pw = items.filter(t => (S.preds.get(t.id) ?? 0) >= 7.3 && newOnServices(t, 10) && ((t.y || 0) >= new Date().getFullYear() - 1 || newSeason(t)));
    if (pw.length >= 3) html += shelf('Premiery tygodnia', pw.slice(0, 12), '<span>nowości i nowe sezony na Twoich serwisach</span>');
    const pwS = new Set(pw.length >= 3 ? pw.slice(0, 12).map(t => t.id) : []);
    const ns = newSvcRecs(items).filter(t => !pwS.has(t.id));
    if (ns.length) html += shelf('Nowe na Twoich serwisach', ns.slice(0, 12), `<button class="linkbtn" data-chip="newSvc">wszystkie (${ns.length}) ›</button>`);
    { const ns2 = S.cat.filter(t => typ(t) === 't' && S.myRatings.has(t.id) && S.myRatings.get(t.id).r >= 7 && t.ns && +t.ns.slice(0, 4) >= new Date().getFullYear() - 1 && (!S.myRatings.get(t.id).date || t.ns > S.myRatings.get(t.id).date) && !S.local.hidden[t.id]).sort((a, b) => b.ns.localeCompare(a.ns));
      if (ns2.length) html += shelf('Nowe sezony Twoich seriali', ns2.slice(0, 12), '<span>oceniłeś je na 7+, a od tego czasu wyszedł nowy sezon</span>'); }
    html += dnaShelf();
    const rs = retroShelf(items);
    let shv = '';
    setTimeout(() => logImpressions(used), 0);
    const mineSubs = S.local.subs.length ? items.filter(t => S.local.subs.some(p => (t.pv || {})[p] && 'sfa'.includes(t.pv[p]))) : [];
    shv += shelf('Na Twoich serwisach', pick(mineSubs, 12));
    html += shelf('Z Twojej listy „Chcę zobaczyć”', byPred(items.filter(t => S.want.has(t.id))).slice(0, 12), `<button class="linkbtn" data-wantall>cała lista (${S.want.size}) ›</button>`);
    shv += shelf('Twoi krytycy polecają', pick(items.filter(critRecommended).sort((a, b) => (prio(b) + .3 * (critAvg(b) - 7)) - (prio(a) + .3 * (critAvg(a) - 7))), 14));
    shv += shelf('Filmy dla Ciebie', pick(items.filter(t => typ(t) === 'm'), 12));
    shv += shelf('Seriale dla Ciebie', pick(items.filter(t => typ(t) === 't'), 12));
    shv += shelf('Dokumenty dla Ciebie', pick(items.filter(t => (t.g || []).includes(99)), 12, { docs: 99 }));
    if (S.ord) {   // 5. loteria: mniej pewne prognozy, ale z realną szansą na Twoje 10
      const lot = items.slice(0, 600).filter(t => certainty(t) === 'lottery').map(t => [ordDist(S.preds.get(t.id))[9] + ordDist(S.preds.get(t.id))[8] * .5 + .06 * yearBonus(t), t]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
      shv += shelf('Loteria – może być 10', pick(lot, 10));
    }
    shv += shelf('Szpiegowskie dla Ciebie', pick(items.filter(t => feats(t).includes('hspy')), 12), '<button class="linkbtn" data-chip="themes:spy">wszystkie ›</button>');
    shv += shelf('Kino europejskie', pick(items.filter(t => ['eu', 'uk', 'pl'].includes(regionOf(t))), 12));
    shv += shelf('Nagradzane, których nie znasz', pick(items.filter(t => (t.aw || []).length), 12));
    shv += shelf('Nowości', pick(items.filter(t => t.y >= new Date().getFullYear() - 1), 12));
    if (rs.items.length) shv += shelf('Twoi reżyserzy – czego jeszcze nie widziałeś', pick(rs.items, 12), rs.names.join(', '));
    // 10. ukryte perełki: wysoko dla Ciebie, mało znane
    shv += shelf('Ukryte perełki', pick(items.filter(t => (S.preds.get(t.id) ?? 0) >= 7.2 && (t.iv || (t.tv || 0) * 20 || 0) < 25000 && (t.iv || t.tv || 0) > 300), 12, { old: true }), '<span>wysoko dla Ciebie, mało głosów na portalach</span>');
    // 13. bo podobało Ci się X – ostatnie tytuły ocenione na 8+
    for (const [id] of [...S.myRatings.entries()].filter(([id, r]) => r.r >= 8 && r.date && S.byId.get(id)).sort((a, b) => b[1].date.localeCompare(a[1].date)).slice(0, 3)) {
      const src = S.byId.get(id), sim = likeCached(id).filter(t => recOK(t) && passes(t, S.f) && (S.preds.get(t.id) ?? 0) >= 7);
      if (sim.length >= 4) shv += shelf(`Bo podobało Ci się: ${src.t}`, pick(sim, 10, { old: true }), `<span>Twoja ocena ${S.myRatings.get(id).r}</span>`);
    }
    // minimalnie: 4 najlepsze półki (kolejność wg tego, jak oceniasz tytuły z każdej), reszta po stuknięciu
    const ord = shelfOrder(shv), i0 = Math.max(0, ord.indexOf('<div class="shelf-blk"')), head = ord.slice(0, i0), parts = ord.slice(i0).split(/(?=<div class="shelf-blk")/).filter(Boolean), SH = 4;
    html += head + parts.slice(0, SH).join('');
    const cc = collCards();
    if (parts.length > SH || cc) html += S.moreShelves ? parts.slice(SH).join('') + cc + `<button class="linkbtn moresh" data-chip="__shelves">Mniej półek</button>`
      : `<button class="linkbtn moresh" data-chip="__shelves">Więcej półek (${parts.length - SH + 1}) ›</button>`;
    html += `<div class="section-h">Wszystkie rekomendacje</div>`;
  } else {
    const top = items.find(t => t.p || t.bd);
    if (top && S.f.sort === 'match') html += hero(top).replace('Na dziś dla Ciebie', 'Najlepsze dopasowanie');
    html += `<div class="note">${nTyt(items.length)} ${pln(items.length, 'pasuje', 'pasują', 'pasuje')} · <button class="linkbtn" data-reset-quick>wyczyść filtry</button></div>`;
  }
  v.innerHTML = html + list(items, 'rec');
  document.getElementById('bootPill')?.remove();
  if (!filtered) setTimeout(() => { try { if (v.innerHTML.length < 250000) localStorage.setItem('kt_home', v.innerHTML); else localStorage.removeItem('kt_home'); } catch (e) { try { localStorage.removeItem('kt_home'); } catch (e2) { /* brak */ } } }, 1500);
}

function viewBrowse() {
  const base = S.q.length >= 2 ? search(S.q) : S.cat;
  const items = base.filter(t => passes(t, S.f, S.q.length >= 2) && !isStandup(t)).sort(sortFn((S.local.bsort || 'match') === 'match' ? 'pure' : (S.local.bsort || 'match')));
  const BS = { match: 'dla Ciebie', top: 'oceny portali + liczba głosów', fw: 'Filmweb', imdb: 'IMDb', rt: 'Rotten Tomatoes', mc: 'Metacritic', cra: 'krytycy Filmwebu', new: 'najnowsze', pop: 'popularne teraz', votes: 'liczba głosów' };
  $('#view').innerHTML = `<div class="note">${nTyt(items.length)} · sortowanie: <button class="linkbtn" data-open-filters>${BS[S.local.bsort || 'match'] || 'dla Ciebie'} ▾</button></div>` + (items.length ? list(items, 'browse') : `<div class="empty">Brak wyników.</div>`);
}

const MS_DEF = { sort: 'date', type: 'all', rate: 'all', rates: [], genre: '', region: '', country: '', decade: '', ry: '', src: '', q: '', wsort: 'order', av: '' };
function mineTabs(sub) {
  return `<div class="chips" style="padding:0 0 10px">${[['rated', 'Ocenione'], ['want', 'Chcę zobaczyć'], ['critics', 'Moi krytycy'], ['hidden', 'Ukryte'], ['backup', 'Kopia zapasowa']]
    .map(([k, l]) => `<button class="chip${sub === k ? ' on' : ''}" data-mine="${k}">${l}</button>`).join('')}</div>`;
}
function mineControls(sub) {
  const M = S.local.ms = Object.assign({}, MS_DEF, S.local.ms || {});
  const sel = (key, opts) => `<select data-ms="${key}" class="${M[key] && M[key] !== 'all' && !['sort', 'wsort'].includes(key) ? 'on' : ''}">${opts.map(([v, l]) => `<option value="${v}"${String(M[key]) === String(v) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  const pool = (sub === 'rated' ? [...S.myRatings.keys()] : [...S.want]).map(id => S.byId.get(id)).filter(Boolean);
  const cnt = f => { const c = {}; for (const t of pool) for (const k of f(t)) if (k != null && k !== '') c[k] = (c[k] || 0) + 1; return Object.entries(c); };
  const genres = cnt(t => t.g || []).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, `${genreName(k) || k} (${n})`]);
  const ctry = cnt(t => (t.c || []).slice(0, 1)).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, `${COUNTRY[k] || k} (${n})`]);
  const regs = cnt(t => [regionOf(t)]).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, `${REGION_NAMES[k] || k} (${n})`]);
  const decs = cnt(t => [t.y ? Math.floor(t.y / 10) * 10 : null]).sort((a, b) => b[0] - a[0]).map(([k, n]) => [k, `${k}–${+k + 9} (${n})`]);
  const rys = sub === 'rated' ? cnt(t => { const d = S.myRatings.get(t.id)?.date; return [d && d > '2001' ? d.slice(0, 4) : null]; }).sort((a, b) => b[0] - a[0]).map(([k, n]) => [k, `ocenione w ${k} (${n})`]) : [];
  const sorts = sub === 'rated'
    ? [['date', 'Ostatnio ocenione'], ['dateAsc', 'Najdawniej ocenione'], ['rDesc', 'Moja ocena: najwyższe'], ['rAsc', 'Moja ocena: najniższe'], ['yDesc', 'Rok produkcji: najnowsze'], ['yAsc', 'Rok produkcji: najstarsze'], ['portal', 'Ocena portali: najwyższe'], ['above', 'Oceniam wyżej niż widzowie'], ['below', 'Oceniam niżej niż widzowie'], ['pred', 'Trafność prognozy: największy błąd'], ['len', 'Długość: najdłuższe'], ['title', 'Tytuł A–Z']]
    : [['order', 'Proponowana kolejność'], ['match', 'Dopasowanie do mnie'], ['avail', 'Najpierw dostępne u mnie'], ['fw', 'Ocena Filmweb'], ['yDesc', 'Rok: najnowsze'], ['yAsc', 'Rok: najstarsze'], ['len', 'Długość: najkrótsze'], ['title', 'Tytuł A–Z']];
  const active = ['type', 'genre', 'region', 'country', 'decade', 'ry', 'src', 'q', 'av'].some(k => M[k] && M[k] !== 'all') || M.rates.length;
  return `<div class="mpanel">
    <input id="mq" class="search" type="search" placeholder="${sub === 'rated' ? 'Szukaj w ocenach: tytuł, reżyser, aktor…' : 'Szukaj na liście…'}" value="${esc(M.q || '')}" autocomplete="off">
    <div class="mrow"><span class="mlab">Sortuj</span>${sel(sub === 'rated' ? 'sort' : 'wsort', sorts)}</div>
    ${sub === 'rated' ? `<div class="mrow"><span class="mlab">Ocena</span><div class="rchips">${[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(r => `<button class="${M.rates.includes(r) ? 'on' : ''}" data-msr="${r}">${r}</button>`).join('')}</div></div>` : ''}
    <div class="mctl">${sel('type', [['all', 'Filmy i seriale'], ['m', 'Filmy'], ['t', 'Seriale']])}
      ${sel('genre', [['', 'Gatunek'], ...genres])}${sel('decade', [['', 'Dekada'], ...decs])}
      ${sel('country', [['', 'Kraj'], ...ctry])}${sel('region', [['', 'Region'], ...regs])}
      ${sub === 'want' ? sel('av', [['', 'Dostępność'], ['mine', 'Na moich serwisach'], ...myServices().map(id => ['p' + id, 'Tylko ' + (provInfo(id)?.[0] || id)]), ['stream', 'Gdziekolwiek w streamingu'], ['other', 'Na innych serwisach'], ['off', 'Niedostępne w streamingu']]) : ''}
      ${sub === 'rated' ? sel('ry', [['', 'Rok oceny'], ...rys]) + sel('src', [['', 'Źródło'], ['fw', 'Z Filmwebu'], ['app', 'Z aplikacji']]) : ''}</div>
    ${active ? `<button class="linkbtn" data-msreset style="margin:2px 0 0">✕ Wyczyść filtry</button>` : ''}
  </div>`;
}
function mineFilter(items, sub) {
  const M = Object.assign({}, MS_DEF, S.local.ms || {}), R = id => S.myRatings.get(id) || {};
  const band = { 9: [9, 10], 7: [7, 8], 5: [5, 6], 1: [1, 4] }[M.rate];
  const q = (M.q || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  const hay = t => [t.t, t.ot, ...(t.d || []), ...(t.a || []), ...(t.w || [])].filter(Boolean).join(' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  items = items.filter(t => (M.type === 'all' || typ(t) === M.type) && (!M.genre || (t.g || []).includes(+M.genre)) && (!M.region || regionOf(t) === M.region)
    && (!M.country || (t.c || [])[0] === M.country) && (!M.decade || (t.y && Math.floor(t.y / 10) * 10 === +M.decade))
    && (!q || hay(t).includes(q))
    && (sub !== 'want' || !M.av || (() => { const A = availInfo(t); return M.av === 'mine' ? A.k === 'mine' : M.av === 'stream' ? A.k === 'mine' || A.k === 'stream' : M.av === 'other' ? A.k === 'stream' : M.av === 'off' ? A.k === 'rent' || A.k === 'none' : M.av[0] === 'p' ? 'sfa'.includes((t.pv || {})[M.av.slice(1)] || '-') : true; })())
    && (sub !== 'rated' || ((!band || (R(t.id).r >= band[0] && R(t.id).r <= band[1])) && (!M.rates.length || M.rates.includes(R(t.id).r))
      && (!M.ry || (R(t.id).date || '').startsWith(M.ry)) && (!M.src || (M.src === 'app' ? R(t.id).src === 'app' : R(t.id).src !== 'app')))));
  const crowd = t => R(t.id).r - (quality(t) || R(t.id).r);
  const perr = t => { const p = (S.local.predlog || {})[t.id]?.[0] ?? S.preds.get(t.id); return p == null ? -1 : Math.abs(p - R(t.id).r); };
  const f = {
    date: (a, b) => (R(b.id).date || '').localeCompare(R(a.id).date || ''), dateAsc: (a, b) => (R(a.id).date || '').localeCompare(R(b.id).date || ''),
    rDesc: (a, b) => R(b.id).r - R(a.id).r || (R(b.id).date || '').localeCompare(R(a.id).date || ''), rAsc: (a, b) => R(a.id).r - R(b.id).r,
    yDesc: (a, b) => (b.y || 0) - (a.y || 0), yAsc: (a, b) => (a.y || 9999) - (b.y || 9999), title: (a, b) => a.t.localeCompare(b.t, 'pl'),
    above: (a, b) => crowd(b) - crowd(a), below: (a, b) => crowd(a) - crowd(b), portal: (a, b) => (quality(b) || 0) - (quality(a) || 0),
    pred: (a, b) => perr(b) - perr(a), len: sub === 'rated' ? (a, b) => (b.len || 0) - (a.len || 0) : (a, b) => (a.len || 999) - (b.len || 999),
    match: (a, b) => (S.preds.get(b.id) || 0) - (S.preds.get(a.id) || 0),
    order: (a, b) => wantScore(b) - wantScore(a),
    avail: (a, b) => { const o = { mine: 0, stream: 1, rent: 2, none: 3 }; return o[availInfo(a).k] - o[availInfo(b).k] || (S.preds.get(b.id) || 0) - (S.preds.get(a.id) || 0); }, fw: (a, b) => (b.fr || 0) - (a.fr || 0),
  }[sub === 'rated' ? M.sort : M.wsort] || ((a, b) => 0);
  return items.sort(f);
}
/* 15. proponowana kolejność na liście „Chcę obejrzeć”: dopasowanie + świeżość + dostępność bez dopłat + nowo w serwisie */
function wantScore(t) {
  const av = { mine: .45, stream: .15, rent: -.1, none: -.35 }[availInfo(t).k] ?? 0;
  const fresh = typeof newOnServices === 'function' && newOnServices(t, 30) ? .25 : 0;
  return (S.preds.get(t.id) || 6) + .5 * yearBonus(t) + av + fresh - (t.len > 150 ? .1 : 0);
}
function viewMyCritics() {
  const C = S.critics || [], sel = S.critSel;
  let html = mineTabs('critics');
  if (!C.length) { $('#view').innerHTML = html + `<div class="empty">Dopasowuję krytyków do Twoich ocen – lista pojawi się po najbliższej aktualizacji danych.</div>`; return; }
  const order = C.map((c, i) => [c, i]).sort((a, b) => (b[0].score || 0) - (a[0].score || 0) || b[0].agree - a[0].agree);
  if (sel == null) {
    // polecane: nieobejrzane tytuły, uszeregowane od najwyższych ocen Twoich krytyków (ważonych dopasowaniem krytyka)
    const recs = [];
    for (const t of S.cat) {
      if (!t.ctop || S.myRatings.has(t.id) || S.local.hidden[t.id] || tasteBlocked(t)) continue;
      const vals = t.ctop.filter(([i]) => C[i]); if (!vals.length) continue;
      const a = critAvg(t), mx = Math.max(...vals.map(v => v[1]));
      const sc = a + .15 * Math.min(4, vals.length) + .25 * ((S.preds.get(t.id) || 7) - 7);
      const who = vals.slice().sort((x, y) => y[1] - x[1] || (C[y[0]].score || 0) - (C[x[0]].score || 0)).slice(0, 2).map(([i, v]) => `${C[i].name} ${v}`).join(', ');
      recs.push([sc, a, mx, t, who, vals.length]);
    }
    recs.sort((x, y) => y[0] - x[0]);
    S.critRecs = recs;
    const top = recs.slice(0, S.critLimit || 30).map(([, a, , t, who, n]) => (t._critWhy = `Krytycy: ${fmt(a)} średnio (${n}) · ${who}`, t));
    html += `<div class="section-h">Polecają Ci <small>${recs.length}</small></div><div class="note">Filmy, których nie widziałeś, od najwyżej ocenionych przez Twoich krytyków (ich głos waży tym więcej, im bardziej krytyk jest zgodny z Tobą).</div>`
      + (top.length ? list(top, 'crit') + (recs.length > top.length ? `<button class="btn" data-critmore style="margin-top:10px;width:100%">Pokaż więcej</button>` : '') : `<div class="note">Jeszcze zbieram ich oceny – przybędzie po kolejnych aktualizacjach.</div>`);
  }
  html += `<div class="section-h">Twoi krytycy – od najbardziej dopasowanego</div><div class="note">Krytycy Filmwebu, których oceny najbardziej przypominają Twoje. Stuknij, żeby zobaczyć, co polecają i jak oceniali to, co Ty.</div>
    <div class="list">${order.map(([c, i], k) => `<button class="card crit${sel === i ? ' on' : ''}" data-crit="${i}" style="padding:12px 16px"><div class="info"><div class="ttl">${k + 1}. ${esc(c.name)}</div><div class="sub">${esc(c.pub || '')}${c.pub ? ' · ' : ''}${c.n} wspólnych · zgodność ${Math.round(c.agree * 100)}% · korelacja ${fmt(c.corr, 2)}</div></div><div class="badge">${sel === i ? '▾' : '›'}</div></button>`).join('')}</div>`;
  if (sel != null && C[sel]) {
    const c = C[sel], rated = [], recs = [];
    for (const t of S.cat) { const v = (t.ctop || []).find(x => x[0] === sel); if (!v) continue; (S.myRatings.has(t.id) ? rated : recs).push([t, v[1]]); }
    recs.sort((a, b) => b[1] - a[1] || (S.preds.get(b[0].id) || 0) - (S.preds.get(a[0].id) || 0));
    rated.sort((a, b) => Math.abs(S.myRatings.get(a[0].id).r - a[1]) - Math.abs(S.myRatings.get(b[0].id).r - b[1]));
    html = html.replace('<div class="section-h">Twoi krytycy', `<button class="linkbtn" data-crit="-1" style="margin:4px 0 8px">‹ Wszyscy polecani</button><div class="section-h">Twoi krytycy`);
    html += `<div class="section-h">${esc(c.name)} poleca – nie widziałeś <small>${recs.length}</small></div>`
      + (recs.length ? list(recs.slice(0, 40).map(([t, v]) => (t._critWhy = `${c.name}: ${v}/10`, t)), 'crit') : `<div class="note">Jeszcze zbieram – przybędzie po kolejnych aktualizacjach.</div>`)
      + `<div class="section-h">Wspólne filmy <small>${rated.length}</small></div>
      <table class="mini">${rated.map(([t, v]) => { const r = S.myRatings.get(t.id).r; return `<tr data-id="${t.id}" class="row-link"><td>${esc(t.t)}</td><td>Ty <b>${r}</b></td><td class="${Math.abs(r - v) <= 1 ? 'good' : 'bad'}">krytyk <b>${v}</b></td></tr>`; }).join('')}</table>`;
  }
  $('#view').innerHTML = html;
}
function viewBackup() {
  const b = S._bak || {};
  const n = Object.keys(S.local.ratings).length;
  $('#view').innerHTML = mineTabs('backup') + syncHTML() + `<div class="section-h">Twoje dane w aplikacji</div>
    <div class="note">Oceny z Filmwebu są bezpieczne – aplikacja pobiera je sama 3 razy dziennie. Na tym urządzeniu przechowywane są tylko: ${n} ocen nadanych w aplikacji, „Chcę zobaczyć”, ukryte tytuły, pojedynki, reguły „Mój gust” i ustawienia.<br><br>
    Uwaga: aplikacja z ekranu głównego iPhone’a i Safari mają <b>osobne</b> pamięci. Kopia pozwala przenieść dane między nimi albo na nowy telefon. Wczytanie kopii <b>łączy</b> dane – niczego nie usuwa.</div>
    ${IN_SAFARI ? `<div class="note"><b>Jesteś teraz w Safari</b> (${n} ocen z aplikacji). Zapisz tu kopię, potem otwórz Kinotekę z ikony → Moje → Kopia → Wczytaj kopię.</div>` : ''}
    <div class="btn-row"><button class="btn gold" data-bak="export">Zapisz kopię (Pliki / iCloud)</button></div>
    <div class="btn-row" style="margin-top:8px"><label class="btn" style="text-align:center">Wczytaj kopię z pliku<input type="file" accept="application/json,.json" data-bak-file hidden></label></div>
    ${fwImportHTML()}
    <div class="note" style="margin-top:14px">Automatyczna kopia dzienna: ${b.prevDay ? `stan z ${b.prevDay} – <button class="linkbtn" data-bak="restore">przywróć</button>` : 'pojawi się jutro'}.</div>`;
}
function viewMine() {
  const sub = S.mineTab || 'rated';
  if (sub === 'critics') { viewMyCritics(); return; }
  if (sub === 'backup') { viewBackup(); return; }
  let items, html = safariNote() + mineTabs(sub);
  html += (sub === 'rated' || sub === 'want') ? mineControls(sub) : '';
  if (false) html = `<div class="chips" style="padding:0 0 10px">${[['rated', 'Ocenione'], ['want', 'Chcę zobaczyć'], ['hidden', 'Ukryte'], ['unmatched', 'Niedopasowane']]
    .map(([k, l]) => `<button class="chip${sub === k ? ' on' : ''}" data-mine="${k}">${l}</button>`).join('')}</div>`;
  const tfw = toFilmweb();
  if (tfw.length && sub === 'rated') html += `<details class="fwx"${S._fwOpen ? ' open' : ''} ontoggle="S._fwOpen=this.open"><summary class="section-h">Do przepisania na Filmweb <small>${tfw.length}</small></summary>
    <div class="note">Oceny z aplikacji – wpisz je na Filmwebie, wtedy wejdą też do Twojego profilu tam.</div>
    <table class="mini">${tfw.map(x => `<tr><td><a href="${x.t.fw ? `https://www.filmweb.pl/${typ(x.t) === 't' ? 'serial' : 'film'}/x-${x.t.y || 0}-${x.t.fw}` : `https://www.filmweb.pl/search#/?query=${encodeURIComponent(x.t.ot || x.t.t)}`}" target="_blank" rel="noopener" style="color:var(--tint);text-decoration:none">${esc(x.t.t)}</a></td><td><b>${x.r}</b></td><td><button class="linkbtn" data-fwdone="${x.t.id}">✓ wpisane</button></td></tr>`).join('')}</table></details><div class="section-h">Wszystkie oceny</div>`;
  if (sub === 'rated') {
    items = mineFilter([...S.myRatings.keys()].map(id => S.byId.get(id)).filter(Boolean), 'rated');
    const avg = items.length ? items.reduce((a, t) => a + S.myRatings.get(t.id).r, 0) / items.length : 0;
    html += `<div class="note">${items.length} z ${S.myRatings.size} ocen · średnia ${fmt(avg)} · źródło: Filmweb (${esc(S.me.user)})${Object.keys(S.local.ratings).length ? ' + oceny z aplikacji' : ''}</div>`;
  } else if (sub === 'want') {
    items = mineFilter([...S.want].map(id => S.byId.get(id)).filter(Boolean), 'want');
    const all = [...S.want].map(id => S.byId.get(id)).filter(Boolean), nm = all.filter(t => availInfo(t).k === 'mine').length;
    const svc = myServices().map(id => [provInfo(id)?.[0] || id, all.filter(t => 'sfa'.includes((t.pv || {})[id] || '-')).length]).filter(([, n]) => n);
    html += `<div class="want-sum"><button data-avq="mine" class="${(S.local.ms || {}).av === 'mine' ? 'on' : ''}"><b>${nm}</b><span>na Twoich serwisach</span></button>${svc.map(([n, c]) => `<div><b>${c}</b><span>${esc(n)}</span></div>`).join('')}<div><b>${all.length}</b><span>na liście</span></div></div>
      <div class="note">${nTyt(items.length)}${items.length !== all.length ? ' po filtrach' : ''}. Przy każdym widać, czy obejrzysz go na swoich serwisach.</div>`;
  } else if (sub === 'hidden') {
    items = Object.keys(S.local.hidden).filter(k => S.local.hidden[k]).map(id => S.byId.get(id)).filter(Boolean);
    html += `<div class="note">Tytuły oznaczone przez Ciebie „✕ Nie dla mnie”. Nie pojawiają się w rekomendacjach, a model uczy się z podanych powodów, co Ci nie pasuje. Otwórz tytuł i stuknij „Przywróć”, jeśli zmienisz zdanie.</div>`;
  } else if (sub === 'unmatched') {
    const um = [...(S.me.ratings || []), ...(S.me.want || [])].filter(r => !r.id || !S.byId.has(r.id));
    $('#view').innerHTML = html + `<div class="note">Tytuły z Filmwebu, których nie udało się znaleźć w TMDB (${um.length}). Nie biorą udziału w nauce.</div>` +
      `<table class="mini">${um.map(r => `<tr><td>${esc(r.t || 'Filmweb #' + r.fw)}</td><td>${r.y || ''}</td><td>${r.r || ''}</td></tr>`).join('')}</table>`;
    return;
  }
  $('#view').innerHTML = html + (items.length ? list(items, sub === 'want' ? 'want' : 'mine') : `<div class="empty">Pusto.</div>`);
}

/* Zaskoczenia po seansie: czy aplikacja wyprzedza Twoje oczekiwania (prognoza vs ocena tłumu) */
function surpHTML() {
  const pct = x => Math.round(x * 100) + "%";
  const sp = Object.entries(S.local.surp || {}).filter(([id]) => S.byId.get(id) && S.myRatings.has(id));
  if (!sp.length) return '';
  const lab = { '-1': 'gorzej', 0: 'jak myślałem', 1: 'lepiej' };
  const rows = sp.map(([id, v]) => { const t = S.byId.get(id), base = t.fr || t.ir, p = (S.local.predlog || {})[id]?.[0] ?? S.preds.get(id); return { t, v, base, p, r: S.myRatings.get(id).r }; });
  const sure = rows.filter(x => x.v && x.base && x.p != null);
  const hit = sure.filter(x => Math.sign(x.p - x.base) === x.v).length;
  const c = k => rows.filter(x => x.v === k).length;
  return `<div class="section-h">Zaskoczenia po seansie</div>
    <div class="note">Lepiej niż myślałeś: <b>${c(1)}</b> · gorzej: <b>${c(-1)}</b> · bez niespodzianek: <b>${c(0)}</b>.${sure.length ? ` Przy zaskoczeniach aplikacja przewidziała kierunek (wyżej/niżej niż ocena widzów) w <b>${pct(hit / sure.length)}</b> przypadków.` : ''} Zaskoczenia mają w nauce większą wagę – pokazują to, czego nie widać po gatunku i obsadzie.</div>
    <table class="mini">${rows.slice(-10).reverse().map(x => `<tr><td>${esc(x.t.t)}</td><td>${lab[x.v]}</td><td>${x.p != null ? 'prognoza ' + fmt(x.p) : ''}</td><td>Ty ${x.r}</td></tr>`).join('')}</table>`;
}
function curveHTML(C) {
  const W = 340, H = 170, pl = 30, pr = 10, pt = 14, pb = 30;
  const vals = C.flatMap(c => [c.mae, c.crowd].filter(x => x != null));
  const lo = Math.floor(Math.min(...vals) * 4) / 4 - .1, hi = Math.ceil(Math.max(...vals) * 4) / 4 + .1;
  const x = i => pl + i * (W - pl - pr) / (C.length - 1), y = v => pt + (v - lo) / (hi - lo) * (H - pt - pb);
  const yy = v => H - pb - (y(v) - pt);
  const line = (k, cls) => `<polyline class="${cls}" fill="none" points="${C.map((c, i) => c[k] != null ? `${x(i)},${yy(c[k])}` : '').filter(Boolean).join(' ')}"/>` + C.map((c, i) => c[k] != null ? `<circle class="${cls}" cx="${x(i)}" cy="${yy(c[k])}" r="3.5"/>` : '').join('');
  const ticks = [lo + .1, (lo + hi) / 2, hi - .1].map(v => `<text x="${pl - 6}" y="${yy(v) + 4}" text-anchor="end">±${fmt(v, 1)}</text><line x1="${pl}" x2="${W - pr}" y1="${yy(v)}" y2="${yy(v)}" class="grid"/>`).join('');
  const lab = C.map((c, i) => `<text x="${x(i)}" y="${H - 10}" text-anchor="middle">${c.to.slice(5, 7)}.${c.to.slice(2, 4)}</text>`).join('');
  const first = C[0], last = C.at(-1), d = first.mae - last.mae;
  return `<div class="section-h">Czy trafia coraz lepiej</div>
  <svg class="curve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Błąd prognoz w kolejnych okresach">${ticks}${line('crowd', 'c2')}${line('mae', 'c1')}${lab}</svg>
  <div class="legend"><span><i class="c1"></i>Kinoteka</span><span><i class="c2"></i>sama ocena portali</span><small>niżej = mniejszy błąd</small></div>
  <div class="note">Dla każdego okresu model uczy się tylko na ocenach sprzed niego i przewiduje te, które dałeś później. ${Math.abs(d) >= .05 ? (d > 0 ? `Błąd spadł z ±${fmt(first.mae, 2)} do <b class="good">±${fmt(last.mae, 2)}</b> – im więcej ocen, tym lepiej Cię zna.` : `Ostatnio błąd wzrósł (±${fmt(first.mae, 2)} → ±${fmt(last.mae, 2)}) – możliwe, że Twój gust się zmienia; nowe oceny szybko to wyrównają.`) : `Błąd jest stabilny (ok. ±${fmt(last.mae, 2)}).`}</div>`;
}
/* 4. stan systemu: dane z serwera, schowek, pamięć telefonu i trend trafności – ostrzega, zanim coś się zepsuje */
function healthHTML(ev) {
  if (!S._health) { S._health = {}; Promise.all([getJSON('data/health.json').catch(() => null), getJSON('data/status.json').catch(() => null)]).then(([h, st]) => { S._health = { h, st, done: true }; const b = $('#healthBox'); if (b) b.innerHTML = healthHTML(S.evalCache); }); }
  const { h, st } = S._health, warn = [], ok = [];
  if (st?.omdb?.error) warn.push(`Klucz OMDb nie działa („${esc(st.omdb.error)}”) – oceny Rotten Tomatoes i Metacritic się nie odświeżają. Wygeneruj nowy klucz na omdbapi.com i wklej go jako sekret OMDB_KEY.`);
  for (const w of h?.warn || []) warn.push('Schowek synchronizacji: ' + esc(w));
  if (h) ok.push(`schowek ${h.gistKB} KB${h.backups?.length ? ` · kopie tygodniowe: ${h.backups.length}` : ''}`);
  const H = S.local.maeHist || {}, ks = Object.keys(H).sort(), cur = ev?.cv?.mae, old = ks.filter(k => k <= new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)).pop();
  if (cur != null && old && cur - H[old] > .04) warn.push(`Trafność spadła: błąd ±${fmt(H[old], 2)} → ±${fmt(cur, 2)} w ciągu tygodnia. Sprawdzę przyczynę przy najbliższej okazji – napisz mi o tym.`);
  else if (cur != null) ok.push(`trafność stabilna (±${fmt(cur, 2)})`);
  if (S.storeErr) warn.push('Pamięć telefonu: ' + esc(S.storeErr));
  else ok.push(IDB.ok ? 'dane zapisane w bazie przeglądarki' : 'dane w pamięci przeglądarki');
  const c = syncCfg(); if (c?.err) warn.push('Synchronizacja: błąd ' + esc(c.err)); else if (c) ok.push('synchronizacja OK');
  return warn.length ? `<div class="note bad-box"><b>⚠︎ Do sprawdzenia</b><ul style="margin:6px 0 0 18px">${warn.map(w => `<li>${w}</li>`).join('')}</ul>${ok.length ? `<small>W porządku: ${ok.join(' · ')}</small>` : ''}</div>`
    : `<div class="note"><b style="color:#34c759">✓ Wszystko działa</b> – ${ok.join(' · ')}</div>`;
}
function viewStats() {
  const v = $('#view'), ev = evaluate();
  if (!ev) { v.innerHTML = `<div class="empty">Za mało ocen do oceny trafności (potrzeba 30).</div>` + declHTML() + settingsHTML(); return; }
  const pct = x => x == null ? '–' : Math.round(x * 100) + '%';
  const gain = 1 - ev.cv.mae / ev.baseCrowd.mae;
  let html = `<div id="healthBox">${healthHTML(ev)}</div><div class="section-h">Jak dobrze model Cię zna</div>
  <div class="stat-grid">
    <div class="stat"><b>±${fmt(ev.cv.mae, 2)}</b><span>średni błąd w pełnych punktach (8,3 przy Twojej 8 = 0)</span></div>
    <div class="stat"><b>${pct(ev.cv.within1)}</b><span>przewidywań trafionych z dokładnością do 1 pkt</span></div>
    <div class="stat"><b>${pct(ev.cv.exact)}</b><span>trafionych dokładnie (np. prognoza 8,3 i Twoje 8)</span></div>
    <div class="stat"><b>${pct(ev.cv.hit)}</b><span>tytułów z prognozą ≥ 7,5, które oceniłeś na 7+</span></div>
    <div class="stat"><b>${fmt(ev.cv.corr, 2)}</b><span>korelacja prognoz z Twoimi ocenami</span></div>
  </div>
  <table class="mini" style="margin-top:10px">
    <tr><td>Filmy (${ev.cvMovie?.n || 0} ocen)</td><td>±${fmt(ev.cvMovie?.mae, 2)}</td></tr>
    <tr><td>Seriale (${ev.cvTv?.n || 0} ocen)</td><td>±${fmt(ev.cvTv?.mae, 2)}</td></tr>
  </table>
  <div class="note">Walidacja krzyżowa: model ocenia każdy tytuł, nie widząc Twojej oceny tego tytułu.${S.tune?.mae ? ` Ustawienia modelu dobrane automatycznie pod Twoje oceny (wygładzanie ×${S.tune.scale}, regularyzacja ${S.tune.ridge}).` : ''}</div>
  <div class="section-h">W porównaniu z prostszymi metodami</div>
  <table class="mini">
    <tr><td>Kinoteka (Twój model)</td><td><b>±${fmt(ev.cv.mae, 2)}</b></td></tr>
    <tr><td>Ocena Filmwebu/IMDb (dopasowana do Twojej średniej)</td><td>±${fmt(ev.baseCrowd.mae, 2)}</td></tr>
    <tr><td>Zawsze Twoja średnia</td><td>±${fmt(ev.baseMean.mae, 2)}</td></tr>
  </table>
  <div class="note">${gain > 0 ? `Model przewiduje Twoje oceny o <b class="good">${Math.round(gain * 100)}% dokładniej</b> niż sama ocena portali.` : `Na razie model nie bije ocen portali – potrzebuje więcej Twoich ocen.`}
  ${S.cat.some(t => t.cf != null) ? ` Gust podobnych widzów (MovieLens) dostępny dla ${S.cat.filter(t => t.cf != null).length.toLocaleString('pl')} filmów.` : ''}</div>`;
  if (ev.time) {
    html += `<div class="section-h">Test w czasie</div>
    <div class="note">Model uczony tylko na ocenach sprzed ${ev.timeFrom} przewidział ${ev.time.n} najnowszych: średni błąd <b>±${fmt(ev.time.mae, 2)}</b>, ${pct(ev.time.within1)} w granicy 1 pkt.</div>
    <table class="mini">${ev.timePairs.slice(-10).reverse().map(([p, r, s]) => `<tr><td>${esc(s.t.t)}</td><td>prognoza ${fmt(p)}</td><td class="${pRound(p) === r ? 'good' : Math.abs(pRound(p) - r) <= 1 ? '' : 'bad'}">Ty ${r}</td></tr>`).join('')}</table>`;
  }
  if (ev.curve && ev.curve.length >= 2) html += curveHTML(ev.curve);
  html += surpHTML();
  html += `<div class="section-h">Na żywo</div>`;
  html += ev.live ? `<div class="note">Przewidywania zapisane, zanim oceniłeś tytuł (${ev.live.n}): średni błąd <b>±${fmt(ev.live.mae, 2)}</b>.</div>
    <table class="mini">${ev.livePairs.slice(-15).reverse().map(([p, r, s]) => `<tr><td>${esc(s.t?.t)}</td><td>prognoza ${fmt(p)}</td><td class="${pRound(p) === r ? 'good' : Math.abs(pRound(p) - r) <= 1 ? '' : 'bad'}">Ty ${r}</td></tr>`).join('')}</table>`
    : `<div class="note">Aplikacja zapisała prognozy dla ${Object.keys(S.local.predlog).length.toLocaleString('pl')} tytułów. Gdy obejrzysz coś i ocenisz (na Filmwebie albo tutaj), pojawi się tu porównanie prognozy z Twoją oceną.</div>`;
  html += `<div class="note" style="margin-top:18px">Twoje reguły i to, czego model nauczył się o Twoim guście, znajdziesz w Profil → Mój gust.</div>`;
  html += settingsHTML();
  html += srcHTML();
  v.innerHTML = html;
}

/* Co model wie o guście – osobno dla filmów i seriali */
function tasteHTML(ty, label) {
  const m = S.model; if (!m) return '';
  const sum = new Map(), cnt = new Map();
  m.samples.forEach((s, i) => {
    if (s.real === false || typ(s.t) !== ty) return;
    for (const f of feats(s.t)) if ('gdhr'.includes(f[0])) { sum.set(f, (sum.get(f) || 0) + m.e[i]); cnt.set(f, (cnt.get(f) || 0) + 1); }
  });
  const aff = [...sum].map(([f, s]) => [f, s / (cnt.get(f) + LAMBDA[f[0]]), cnt.get(f)]).filter(x => x[2] >= (ty === 't' ? 2 : 3));
  if (!aff.length) return '';
  aff.sort((a, b) => b[1] - a[1]);
  const top = aff.filter(x => x[1] > .05).slice(0, 8), bot = aff.filter(x => x[1] < -.05).slice(-6).reverse();
  const row = ([f, a, c], cls) => `<tr><td>${esc(featLabel(f))}</td><td>${c} tyt.</td><td class="${cls}">${a > 0 ? '+' : ''}${fmt(a, 2)}</td></tr>`;
  return `<div class="section-h">Czego model nauczył się o Tobie – ${label}</div>
    <div class="note">Oceniasz wyżej, niż wynikałoby z ocen portali:</div><table class="mini">${top.map(x => row(x, 'good')).join('') || '<tr><td>–</td></tr>'}</table>
    <div class="note" style="margin-top:12px">Oceniasz niżej:</div><table class="mini">${bot.map(x => row(x, 'bad')).join('') || '<tr><td>–</td></tr>'}</table>`;
}

function settingsHTML() {
  const provs = Object.entries(S.meta.providers || {}).filter(([id]) => S.cat.some(t => t.pv && 'sfa'.includes(t.pv[id] || 'x')))
    .sort((a, b) => a[1][2] - b[1][2]).slice(0, 30);
  return `<div class="section-h">Moje serwisy</div><div class="note">Zaznacz, co masz – filtr „Moje serwisy" pokaże tylko to, co obejrzysz bez dopłat.</div>
  <div class="f-chips">${provs.map(([id, p]) => `<button class="chip${S.local.subs.includes(id) ? ' on' : ''}" data-sub="${id}">${p[1] ? `<img src="${IMG}w45${p[1]}" style="width:16px;height:16px;border-radius:4px;vertical-align:-3px;margin-right:5px">` : ''}${esc(p[0])}</button>`).join('')}</div>
  <div class="foot">Dane z ${esc(S.meta.updated || '–')} · ${S.cat.length.toLocaleString('pl')} tytułów<br>
  Oceny: Filmweb, IMDb, Rotten Tomatoes, Metacritic · Katalog i plakaty: <a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a> · Dostępność VOD: JustWatch · Nagrody: Wikidata.<br>
  Ten produkt korzysta z API TMDB, ale nie jest przez TMDB wspierany ani certyfikowany.</div>`;
}

/* ------------------------------------------------------------------ szczegóły */
const dpl = d => d ? d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(2, 4) : '';
function histLine(id) {
  const h = (S.local.rhist || {})[id];
  if (!h || h.length < 2) return '';
  return `<div class="note" style="margin:8px 0 0">Historia oceny: ${h.map(([r, d]) => `<b>${r}</b>${d ? ` <small>(${dpl(d)})</small>` : ''}`).join(' → ')}</div>`;
}
function histHTML() {
  const rows = Object.entries(S.local.rhist || {}).filter(([id, h]) => h.length > 1 && S.byId.get(id))
    .sort((a, b) => (b[1].at(-1)[1] || '').localeCompare(a[1].at(-1)[1] || ''));
  return `<div class="section-h">Zmiany ocen</div>` + (rows.length
    ? `<table class="mini">${rows.slice(0, 30).map(([id, h]) => { const a = h[0][0], b = h.at(-1)[0]; return `<tr class="row-link" data-id="${id}"><td>${esc(S.byId.get(id).t)}</td><td>${h.map(x => x[0]).join(' → ')}</td><td class="${b > a ? 'good' : 'bad'}">${b > a ? '▲' : '▼'} ${dpl(h.at(-1)[1])}</td></tr>`; }).join('')}</table>`
    : `<div class="note">Gdy zmienisz ocenę (tutaj albo na Filmwebie), poprzednia zostanie zapisana i zobaczysz tu, jak zmieniało się Twoje zdanie.</div>`);
}
async function openDetail(id) {
  const t = S.byId.get(id); if (!t) return;
  { const body = $('#sheet .sheet-body'); if (!$('#sheet').hidden && body.innerHTML && body.dataset.id !== id) { (S.sheetStack = S.sheetStack || []).push({ html: body.innerHTML, y: body.scrollTop, id: body.dataset.id }); if (S.sheetStack.length > 8) S.sheetStack.shift(); } }
  if (!S.myRatings.has(id)) { S.local.opened = S.local.opened || {}; if (!S.local.opened[id]) S.local.opened[id] = new Date().toISOString(); S.local.openN = S.local.openN || {}; S.local.openN[id] = (S.local.openN[id] || 0) + 1; saveLocal(); }
  const p = S.preds.get(id), mine = S.myRatings.get(id);
  const reasons = mine ? [] : explain(t, 4);
  const pv = Object.entries(t.pv || {}).sort((a, b) => 'sfarb'.indexOf(a[1]) - 'sfarb'.indexOf(b[1]));
  const kind = { s: 'abonament', f: 'za darmo', a: 'z reklamami', r: 'wypożyczenie', b: 'kupno' };
  const tmdbUrl = `https://www.themoviedb.org/${t.id[0] === 'm' ? 'movie' : 'tv'}/${t.id.slice(1)}`;
  const awards = [...(t.aw || []).map(a => `🏆 ${AWARDS[a]}`), ...(t.an || []).map(a => `nominacja: ${AWARDS[a]}`)];
  const body = $('#sheet .sheet-body');
  body.innerHTML = `${t.bd ? `<div class="d-hero" style="background-image:url('${IMG}w1280${t.bd}')"></div>` : '<div class="grab"></div>'}<button class="x" data-close aria-label="Zamknij">✕</button>
  <div class="d-head${t.bd ? ' over' : ''}"><div class="poster big" ${t.p ? `style="background-image:url('${IMG}w342${t.p}')"` : ''}></div>
    <div><h2>${esc(t.t)}</h2>${t.ot ? `<div class="d-ot">${esc(t.ot)}</div>` : ''}
    <div class="d-meta">${[t.id[0] === 't' ? 'Serial' + (t.seasons ? `, ${t.seasons} sez.` : '') : 'Film', t.y, t.len ? t.len + ' min' : null].filter(Boolean).join(' · ')}<br>
    ${(t.g || []).map(genreName).filter(Boolean).join(', ')}<br>${(t.c || []).map(c => COUNTRY[c] || c).join(', ')}<br>${heaviness(t) < -.15 ? '☀︎ lekki' : heaviness(t) > .25 ? '◐ poważny' : '◑ wyważony'}${feats(t).filter(f => f[0] === 'h').slice(0, 3).map(f => ' · ' + THEME_NAMES[f.slice(1)]).join('')}</div></div></div>
  <div class="d-scores">
    ${mine ? `<div class="d-sc me"><span>Twoja ocena</span><b>${mine.r}</b></div>` : p != null ? `<div class="d-sc me"><span>Dla Ciebie</span><b>${fmt(p)}</b>${(rg => rg ? `<small>zakres ${rg[0]}–${rg[1]}</small>` : '')(predRange(t, p))}</div>` : ''}
    ${t.fr ? `<div class="d-sc"><span>Filmweb</span><b>${fmt(t.fr)}</b><small>${kfmt(t.fn || 0)}</small></div>` : ''}
    ${t.ir ? `<div class="d-sc"><span>IMDb</span><b>${fmt(t.ir)}</b><small>${kfmt(t.iv || 0)}</small></div>` : ''}
    ${t.rt != null ? `<div class="d-sc"><span>Rotten T.</span><b>${t.rt}%</b></div>` : ''}
    ${t.mc != null ? `<div class="d-sc"><span>Metacritic</span><b>${t.mc}</b></div>` : ''}
    ${t.tv ? `<div class="d-sc"><span>TMDB</span><b>${fmt(t.tr)}</b><small>${kfmt(t.tv)}</small></div>` : ''}
  </div>
  ${S._surpId === id && !mine ? `<div class="note" style="margin:8px 0 0">🎲 Niespodzianka spoza Twoich zwykłych wyborów – inny region, gatunek albo epoka niż zwykle, ale model daje mu dobrą prognozę. <button class="linkbtn" data-surprise>Losuj inną ›</button></div>` : ''}
  ${mine ? '<div id="nearSlot"></div>' : ''}
  ${(t.ctop || t.cra) ? `<div class="d-sec"><h3>Krytycy</h3><p>${t.cra ? `Średnia krytyków Filmwebu: <b>${fmt(t.cra)}</b> (${t.crn})<br>` : ''}${(t.ctop || []).map(([i, v]) => S.critics[i] ? `${esc(S.critics[i].name)} <b>${v}</b>` : '').filter(Boolean).join(' · ')}${t.ctop ? `<br><small style="color:var(--tx2)">Twoi krytycy – oceniają najbardziej podobnie do Ciebie</small>` : ''}</p></div>` : ''}
  ${!mine && p != null && p < 6.8 ? (() => { const w = whyNot(t, !!S.reasons.get(t.id)); return w.length ? `<div class="d-sec"><h3>Dlaczego niżej dla Ciebie</h3><ul class="reasons neg">${w.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''; })() : ''}
  ${!mine && p != null ? whyHTML(t, p) : ''}
  ${!mine && p != null ? ordHTML(t, p) : ''}
  ${!mine && S._dna?.v?.prob.has(t.id) ? (() => { const D = S._dna.v, pr = D.prob.get(t.id), rk = D.risk.get(t.id); return `<div class="d-sec"><h3>Szanse według Twoich ocen</h3><p>Szansa na Twoje 9–10: <b>${Math.round(pr * 100)}%</b> (średnio ${Math.round(D.base * 100)}%)<br>Ryzyko rozczarowania (6 lub niżej): <b class="${rk > .22 ? 'bad' : ''}">${Math.round(rk * 100)}%</b> (średnio ${Math.round(D.riskBase * 100)}%)${pr >= .2 ? `<br><small style="color:var(--tx2)">Najbliżej: ${esc(D.near(t).join(', '))}</small>` : ''}</p></div>`; })() : ''}
  ${reasons.length && !(p != null && S.reasons.get(t.id)) ? `<div class="d-sec"><h3>${p != null && p < 6.8 ? 'Co przemawia za' : 'Dlaczego dla Ciebie'}</h3><ul class="reasons">${reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
  ${!mine ? '<div id="nearSlot"></div>' : ''}
  <div class="d-sec"><h3>Opis</h3><p id="ov">…</p></div>
  ${t.d?.length ? `<div class="d-sec"><h3>${t.id[0] === 't' ? 'Twórcy' : 'Reżyseria'}</h3><p>${esc(t.d.join(', '))}</p></div>` : ''}
  ${retroHTML(t)}
  ${t.a?.length ? `<div class="d-sec"><h3>Obsada</h3><p>${esc(t.a.join(', '))}</p></div>` : ''}
  ${awards.length || t.awt ? `<div class="d-sec"><h3>Nagrody</h3><p>${esc(awards.join(' · '))}${t.awl?.length ? `<br><small style="color:var(--tx2)">${esc(t.awl.join(' · '))}</small>` : ''}${t.awt ? `<br><small style="color:var(--tx2)">${esc(t.awt)}</small>` : ''}</p></div>` : ''}
  <div class="d-sec"><h3>Gdzie obejrzeć w Polsce</h3>${(() => { const n = newOnServices(t, 45); return n ? `<div class="note" style="margin:0 0 8px">✦ ${esc(n.l)} – ${dpl(n.d)}</div>` : ''; })()}${pv.length ? `<div class="prov-row">${pv.map(([pid, c]) => { const pi = provInfo(pid) || [pid]; return `<a class="prov" href="${tmdbUrl}/watch?locale=PL" target="_blank" rel="noopener">${pi[1] ? `<img src="${IMG}w92${pi[1]}">` : ''}<span>${esc(pi[0])}<br><em>${kind[c]}</em></span></a>`; }).join('')}</div>` : '<p style="color:var(--tx2)">Brak w serwisach VOD w Polsce.</p>'}</div>
  <div class="d-sec"><h3>${mine ? 'Zmień ocenę' : 'Obejrzałem – moja ocena'}</h3>
    <div class="stars">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<button data-rate="${n}" class="${mine?.r === n ? 'on' : ''}">${n}</button>`).join('')}</div>
    ${missHTML(id)}
    ${mine ? `<div class="surp"><span>Lepiej czy gorzej, niż się spodziewałeś?</span><div class="seg">${[['-1', 'Gorzej'], ['0', 'Tak jak myślałem'], ['1', 'Lepiej']].map(([v, l]) => `<button data-surp="${v}" class="${String((S.local.surp || {})[id]) === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>` : ''}
    ${aspectsHTML(id)}
    ${histLine(id)}${safariNote()}
    <div class="note" style="margin:6px 0 0">Ocena trafia do modelu od razu. Na Filmweb wystaw ją osobno – aplikacja nie może zapisywać na Twoim koncie.</div></div>
  <div class="btn-row">
    <button class="btn${S.want.has(id) ? ' on' : ''}" data-want>${S.want.has(id) ? '✓ Chcę zobaczyć' : '+ Chcę zobaczyć'}</button>
    <button class="btn" data-hide>${S.local.hidden[id] ? 'Przywróć' : 'Nie dla mnie'}</button>
  </div>
  <div class="d-sec links">
    <a href="${t.fw ? `https://www.filmweb.pl/${t.id[0] === 't' ? 'serial' : 'film'}/x-${t.y || 0}-${t.fw}` : `https://www.filmweb.pl/search#/?query=${encodeURIComponent(t.ot || t.t)}`}" target="_blank" rel="noopener">Filmweb</a>
    ${t.imdb ? `<a href="https://www.imdb.com/title/${t.imdb}/" target="_blank" rel="noopener">IMDb</a>` : ''}
    <a href="${tmdbUrl}" target="_blank" rel="noopener">TMDB</a>
    <a role="button" data-share="${id}" style="cursor:pointer">↗︎ Udostępnij</a>
    <a href="https://www.youtube.com/results?search_query=${encodeURIComponent((t.ot || t.t) + ' ' + (t.y || '') + ' zwiastun')}" target="_blank" rel="noopener">Zwiastun</a>
  </div>`;
  body.dataset.id = id;
  $('#sheet').hidden = false;
  body.scrollTop = 0;
  setTimeout(() => { const ns = $('#nearSlot'); if (ns && body.dataset.id === id) ns.outerHTML = nearHTML(t); }, 80);
  try {
    const ov = await getJSON(`data/ov/${+t.id.slice(1) % 32}.json`);
    $('#ov').textContent = ov[t.id] || 'Brak opisu.';
  } catch (e) { $('#ov').textContent = 'Brak opisu.'; }
}
function closeSheet() { $('#sheet').hidden = true; S.sheetStack = []; }
function sheetBack() {   // powrót do poprzedniego widoku arkusza (np. z tytułu do DNA, kolekcji, festiwali)
  const st = S.sheetStack || [], prev = st.pop(); if (!prev) return false;
  const body = $('#sheet .sheet-body'); body.innerHTML = prev.html; body.dataset.id = prev.id || ''; $('#sheet').hidden = false;
  requestAnimationFrame(() => { body.scrollTop = prev.y; });
  return true;
}

/* ------------------------------------------------------------------ panel filtrów */
/* Top twórcy z Twoich ocen 8–10: reżyserzy (d), scenarzyści (w), aktorzy (a) */
function topPeople(k) {
  const c = {};
  for (const [id, r] of S.myRatings) { const t = S.byId.get(id); if (!t) continue;
    for (const n of new Set(k === 'a' ? (t.a || []).slice(0, 5) : (t[k] || []))) { const o = c[n] = c[n] || { n, hi: 0, all: 0, s: 0 }; o.all++; o.s += r.r; if (r.r >= 8) o.hi++; } }
  const top = Object.values(c).filter(o => o.hi >= 2).sort((a, b) => b.hi - a.hi || b.s / b.all - a.s / a.all).slice(0, 10);
  const idx = new Map(top.map(o => (o.left = 0, [o.n, o])));
  for (const t of S.cat) { if (S.myRatings.has(t.id) || (S.hidden && S.hidden.has && S.hidden.has(t.id))) continue; for (const n of (k === 'a' ? (t.a || []).slice(0, 5) : (t[k] || []))) { const o = idx.get(n); if (o) o.left++; } }
  return top;
}
function peopleFilterHTML(f) {
  const G = [['d', 'Reżyserzy'], ['w', 'Scenarzyści'], ['a', 'Aktorzy']].map(([k, l]) => [k, l, topPeople(k)]).filter(g => g[2].length);
  if (!G.length) return '';
  const sel = f.people || [];
  return `<div class="f-group"><h3>Twoi twórcy – najczęściej w ocenach 8–10 (dowolny z zaznaczonych)</h3>
    ${G.map(([k, l, a]) => `<div class="note" style="margin:6px 0 6px">${l}</div><div class="f-chips">${a.map(o => `<button class="chip${sel.includes(k + ':' + o.n) ? ' on' : ''}" data-arr="people:${esc(k + ':' + o.n)}">${esc(o.n)} · ${o.hi}× <small style="opacity:.6">(${o.left} do obejrzenia)</small></button>`).join('')}</div>`).join('')}
    <div class="note" style="margin:6px 0 0">„7×” = tyle razy twórca pojawił się w tytułach ocenionych przez Ciebie na 8–10; w nawiasie – ile jego tytułów z katalogu jeszcze nie oceniłeś.</div></div>`;
}
function openFilters() {
  const f = S.f, years = new Date().getFullYear();
  const genres = Object.entries(S.meta.genres || {}).sort((a, b) => a[1].localeCompare(b[1], 'pl'));
  const provs = Object.entries(S.meta.providers || {}).filter(([id]) => S.cat.some(t => t.pv && 'sfa'.includes(t.pv[id] || 'x'))).sort((a, b) => a[1][2] - b[1][2]).slice(0, 24);
  const rng = (key, min, max, step, label, unit = '') =>
    `<div class="f-group"><h3>${label}</h3><div class="range"><input type="range" data-f="${key}" min="${min}" max="${max}" step="${step}" value="${f[key]}"><output>${f[key] ? (unit === '%' ? f[key] + '%' : fmt(f[key], step < 1 ? 1 : 0)) : 'dowolnie'}</output></div></div>`;
  const body = $('#sheet .sheet-body');
  body.dataset.id = '';
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button><h2 style="margin:0 0 6px;font:700 28px var(--sfd)">Filtry</h2>
  <div class="f-group"><h3>Sortuj</h3><div class="row2"><select data-f="${S.tab === 'browse' ? 'bsort' : 'sort'}">
    ${[...(S.tab === 'browse' ? [['top', 'Najwyżej oceniane (oceny + liczba głosów)']] : []), ['match', 'Dopasowanie do mnie'], ['fw', 'Ocena Filmweb'], ['imdb', 'Ocena IMDb'], ['rt', 'Rotten Tomatoes'], ['mc', 'Metacritic'], ['cra', 'Krytycy Filmwebu'], ['new', 'Najnowsze'], ['pop', 'Popularne teraz'], ['votes', 'Liczba głosów']]
      .map(([v, l]) => `<option value="${v}"${(S.tab === 'browse' ? (S.local.bsort || 'match') : f.sort) === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div></div>
  <div class="f-group"><h3>Rodzaj</h3><div class="f-chips">${[['all', 'Wszystko'], ['movie', 'Filmy'], ['tv', 'Seriale']].map(([v, l]) => `<button class="chip${f.type === v ? ' on' : ''}" data-set="type:${v}">${l}</button>`).join('')}
    <button class="chip${f.mini ? ' on' : ''}" data-toggle="mini">Miniserial</button></div></div>
  <div class="note" style="margin:0 0 4px">Wszystkie filtry działają razem. W każdej grupie możesz zaznaczyć kilka opcji.</div>
  <div class="f-group"><h3>Lista</h3><div class="f-chips"><button class="chip${f.wantOnly ? ' on' : ''}" data-toggle="wantOnly">★ Tylko „Chcę obejrzeć” (${S.want.size})</button></div></div>
  ${peopleFilterHTML(f)}
  <div class="f-group"><h3>Nastrój</h3><div class="f-chips">${[['light', '☀︎ Lekko'], ['mid', '◑ Pośrodku'], ['heavy', '◐ Ciężko']].map(([v, l]) => `<button class="chip${f.moods.includes(v) ? ' on' : ''}" data-arr="moods:${v}">${l}</button>`).join('')}</div></div>
  <div class="f-group"><h3>Okres</h3><div class="f-chips">${Object.entries(PERIODS).filter(([v]) => v !== 'any').map(([v, [l]]) => `<button class="chip${f.periods.includes(v) ? ' on' : ''}" data-arr="periods:${v}">${l}</button>`).join('')}</div></div>
  <div class="f-group"><h3>Czas trwania</h3><div class="f-chips">${Object.entries(LENB).filter(([v]) => v !== 'any').map(([v, l]) => `<button class="chip${f.lens.includes(v) ? ' on' : ''}" data-arr="lens:${v}">${l}</button>`).join('')}</div>
    <div class="note" style="margin:6px 0 0">Filmy: krótko ≤ 100 min, średnio 100–130, długo > 130 · Seriale (odcinek): ≤ 30, 30–55, > 55 min</div></div>
  <div class="f-group"><h3>Tematy (dowolny z zaznaczonych)</h3><div class="f-chips">${THEMES.map(([k, l]) => `<button class="chip${(f.themes || []).includes(k) ? ' on' : ''}" data-arr="themes:${k}">${esc(l)}</button>`).join('')}</div></div>
  <div class="f-group"><h3>Głosy krytyków</h3>
    ${(S.critics || []).length ? `<div class="f-chips" style="margin-bottom:8px"><button class="chip${f.critRec ? ' on' : ''}" data-toggle="critRec">✎ Polecane przez moich krytyków</button></div>
    <div class="note" style="margin:0 0 8px">Albo wybierz krytyków – pokażę filmy, które ocenił na 7+ choć jeden z zaznaczonych:</div>
    <div class="f-chips">${S.critics.map((c, i) => `<button class="chip${f.crit.includes(String(i)) ? ' on' : ''}" data-arr="crit:${i}">${esc(c.name)} · ${Math.round(c.agree * 100)}%</button>`).join('')}</div>`
    : `<div class="note" style="margin:0">Dopasowuję krytyków do Twoich ocen – lista pojawi się po kolejnych aktualizacjach danych.</div>`}
    <div style="margin-top:10px">${'' }</div></div>
  ${rng('minCra', 0, 9, .1, 'Min. ocena krytyków Filmwebu')}
  <div class="f-group"><h3>Dopasowanie</h3><div class="f-chips"><button class="chip${f.sure ? ' on' : ''}" data-toggle="sure">★ Tylko pewniaki – maksymalnie dopasowane</button></div></div>
  <div class="f-group"><h3>Gdzie obejrzeć (abonament / za darmo)</h3><div class="f-chips">
    ${S.local.subs.length ? `<button class="chip${f.onlySubs ? ' on' : ''}" data-toggle="onlySubs">★ Moje serwisy</button>` : ''}
    ${provs.map(([id, p]) => `<button class="chip${f.provs.includes(id) ? ' on' : ''}" data-arr="provs:${id}">${p[1] ? `<img src="${IMG}w45${p[1]}">` : ''}${esc(p[0])}</button>`).join('')}</div></div>
  <div class="f-group"><h3>Festiwale i nagrody</h3>
    <div class="f-chips" style="margin-bottom:8px">${[['win', '🏆 Wygrane'], ['nom', 'Nominowane'], ['any', 'Wygrane lub nominowane']].map(([v, l]) => `<button class="chip${(f.awardMode || 'win') === v ? ' on' : ''}" data-awmode="${v}">${l}</button>`).join('')}</div>
    <div class="note" style="margin:0 0 8px">Wybierz festiwale (kilka = dowolny z nich). „Nominowane” = była nominacja, ale bez wygranej.</div>
    <div class="f-chips">${FESTIVALS.flat().map(k => { const m = (f.awSel || {})[k]; return `<button class="chip${m ? ' on' : ''}" data-aw="${k}">${esc(AWARDS[k])}</button>`; }).join('')}</div></div>
  <div class="f-group"><h3>Lata produkcji</h3><div class="row2">
    <select data-f="yFrom">${yearOpts(f.yFrom, years, true)}</select><select data-f="yTo">${yearOpts(f.yTo, years, false)}</select></div></div>
  <div class="f-group"><h3>Gatunki (wszystkie zaznaczone)</h3><div class="f-chips">${genres.map(([id, n]) => `<button class="chip${f.genres.includes(id) ? ' on' : ''}" data-arr="genres:${id}">${esc(n)}</button>`).join('')}</div></div>
  ${rng('minFw', 0, 9, .1, 'Min. ocena Filmweb')}${rng('minImdb', 0, 9, .1, 'Min. ocena IMDb')}
  ${rng('minRt', 0, 100, 5, 'Min. Rotten Tomatoes', '%')}${rng('minMc', 0, 100, 5, 'Min. Metacritic')}
  ${rng('rtMax', 0, 240, 10, 'Maks. długość (min)')}
  <div class="f-group"><h3>Kraj</h3><div class="f-chips">${[['', 'Dowolny'], ['PL', 'Tylko polskie'], ['notUS', 'Bez amerykańskich']].map(([v, l]) => `<button class="chip${f.country === v ? ' on' : ''}" data-set="country:${v}">${l}</button>`).join('')}</div></div>
  <div class="f-group"><h3>Region produkcji</h3><div class="f-chips">${Object.entries(REGION_NAMES).map(([k, l]) => `<button class="chip${(f.regions || []).includes(k) ? ' on' : ''}" data-arr="regions:${k}">${esc(l)}</button>`).join('')}</div></div>
  <div class="f-group"><h3>Popularność</h3><div class="f-chips">${[[0, 'Dowolna'], [10000, '10 tys.+ głosów'], [100000, '100 tys.+'], [500000, 'Hity 500 tys.+']].map(([v, l]) => `<button class="chip${f.minVotes === v ? ' on' : ''}" data-set="minVotes:${v}">${l}</button>`).join('')}</div></div>
  <div class="f-group"><div class="f-chips"><button class="chip${f.hideSeen ? ' on' : ''}" data-toggle="hideSeen">Ukryj obejrzane i odrzucone</button></div></div>
  <div class="sticky-actions"><button class="btn" data-reset>Wyczyść</button><button class="btn gold" data-close>Pokaż</button></div>`;
  $('#sheet').hidden = false;
}
function yearOpts(sel, now, from) {
  const ys = [...new Set([1920, 1950, 1960, 1970, 1980, 1990, 2000, 2005, 2010, 2015, 2018, 2020, 2021, 2022, 2023, 2024, 2025, now - 1, now, 2030])].sort((a, b) => a - b);
  return [...new Set(ys)].sort((a, b) => a - b).map(y => `<option value="${y}"${y === sel ? ' selected' : ''}>${from ? (y === 1920 ? 'od początku' : 'od ' + y) : (y === 2030 ? 'do dziś' : 'do ' + y)}</option>`).join('');
}

/* ------------------------------------------------------------------ szybkie dopasowanie */
function quickCandidates() {
  // połowa: tytuły popularne (pewnie je znasz) o największej niepewności modelu;
  // połowa (5.): tytuły „na granicy” – model nie wie, czy dałbyś 8 czy 10 (szansa na 9–10 ok. 25–60%)
  const pool = S.cat.filter(t => !S.myRatings.has(t.id) && !S.local.hidden[t.id] && !(S.local.quickSkip || {})[t.id] && (t.iv || t.tv * 20 || 0) > 40000);
  const sc = t => Math.log10(1 + (t.iv || t.tv * 20)) * ((S.unc && S.unc.get(t.id)) || 1) * (1 + .15 * Math.random());
  const D = S._dna && S._dna.v, P = D ? D.prob : null;
  const edge = P ? pool.filter(t => P.has(t.id)).map(t => [Math.log10(1 + (t.iv || t.tv * 20)) * (1 - Math.abs(P.get(t.id) - .42) * 2.2) * (1 + .15 * Math.random()), t]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 5).map(x => x[1]) : [];
  const used = new Set(edge.map(t => t.id));
  const unc = pool.filter(t => !used.has(t.id)).map(t => [sc(t), t]).sort((a, b) => b[0] - a[0]).slice(0, 10 - edge.length).map(x => x[1]);
  const out = []; for (let i = 0; i < 10; i++) { if (edge[i]) out.push(edge[i]); if (unc[i]) out.push(unc[i]); }
  return out.slice(0, 10);
}
/* 29. Udostępnianie: karta tytułu (natywne menu iPhone'a) z linkiem otwierającym szczegóły w aplikacji */
function shareTitle(id) {
  const t = S.byId.get(id); if (!t) return;
  const mine = S.myRatings.get(id), p = S.preds.get(id);
  const url = location.origin + location.pathname + '#t=' + id;
  const text = `${t.t}${t.y ? ` (${t.y})` : ''} – ${[typ(t) === 't' ? 'serial' : 'film', (t.g || []).slice(0, 2).map(genreName).join(', ')].filter(Boolean).join(', ')}. ${mine ? `Moja ocena: ${mine.r}/10.` : p != null ? `Dla mnie ${fmt(p)}/10 wg Kinoteki.` : ''}${t.fr ? ` Filmweb ${fmt(t.fr)}.` : ''}`;
  if (navigator.share) navigator.share({ title: t.t, text, url }).catch(() => {});
  else (navigator.clipboard?.writeText(text + ' ' + url) || Promise.reject()).then(() => { busyPill('✓ Skopiowano link'); setTimeout(() => busyPill(), 2500); }).catch(() => prompt('Skopiuj:', text + ' ' + url));
}
/* 11. Zaskocz mnie: tytuł spoza Twojej bańki (region, gatunek, epoka, które rzadko oglądasz), ale z dobrą prognozą */
function surpriseMe() {
  const R = [...S.myRatings.keys()].map(id => S.byId.get(id)).filter(Boolean), N = R.length || 1;
  const cnt = fn => { const c = {}; R.forEach(t => fn(t).forEach(k => c[k] = (c[k] || 0) + 1)); return c; };
  const cr = cnt(t => [regionOf(t) || 'other']), cg = cnt(t => (t.g || []).map(String)), ce = cnt(t => [eraOf(t)]);
  const nov = t => { const r = (cr[regionOf(t) || 'other'] || 0) / N, g = Math.min(...(t.g && t.g.length ? t.g : [0]).map(x => (cg[String(x)] || 0) / N)), e = (ce[eraOf(t)] || 0) / N; return (1 - Math.min(1, r * 3)) * .45 + (1 - Math.min(1, g * 4)) * .35 + (1 - Math.min(1, e * 2)) * .2; };
  const seen = S.local.surpSeen = S.local.surpSeen || {};
  const pool = S.cat.filter(t => !S.myRatings.has(t.id) && !S.local.hidden[t.id] && !seen[t.id] && recOK(t) && !tasteBlocked(t) && (S.preds.get(t.id) ?? 0) >= 7 && (t.p || t.bd))
    .map(t => [nov(t) * 2 + (S.preds.get(t.id) - 7) + yearBonus(t) * .8, t]).sort((a, b) => b[0] - a[0]).slice(0, 25);
  if (!pool.length) { busyPill('Brak nowych niespodzianek – spróbuj jutro.'); setTimeout(() => busyPill(), 3000); return; }
  const t = pool[Math.floor(Math.random() * pool.length)][1]; seen[t.id] = today(); saveLocal();
  S._surpId = t.id; openDetail(t.id);
}
/* 25. Oceń serią: popularne tytuły, które prawdopodobnie widziałeś – szybkie 1–10 albo „nie widziałem”, przesuwanie palcem */
document.addEventListener('touchstart', e => { if (S.quick && S.quick.mode === 'seen' && e.target.closest('#sheet .sheet-body')) S._qx = [e.touches[0].clientX, e.touches[0].clientY]; }, { passive: true });
document.addEventListener('touchend', e => { const s = S._qx; S._qx = null; if (!s || !S.quick || S.quick.mode !== 'seen' || $('#sheet').hidden || S.quick.i >= S.quick.list.length) return; const dx = e.changedTouches[0].clientX - s[0], dy = e.changedTouches[0].clientY - s[1]; if (dx < -70 && Math.abs(dy) < 60) quickAnswer('skip'); }, { passive: true });
function seenCandidates() {
  const R = [...S.myRatings.keys()].map(id => S.byId.get(id)).filter(Boolean), N = R.length || 1, cr = {};
  R.forEach(t => { const k = regionOf(t) || 'other'; cr[k] = (cr[k] || 0) + 1; });
  const skip = S.local.quickSkip || {};
  return S.cat.filter(t => !S.myRatings.has(t.id) && !S.local.hidden[t.id] && !skip[t.id] && !S.want.has(t.id) && (t.iv || (t.tv || 0) * 20 || 0) > 60000 && !isTalk(t) && !isStandup(t))
    .map(t => [Math.log10(1 + (t.iv || t.tv * 20)) * (.5 + (cr[regionOf(t) || 'other'] || 0) / N) * (t.y >= 1990 ? 1 : .7) * (1 + .1 * Math.random()), t]).sort((a, b) => b[0] - a[0]).slice(0, 20).map(x => x[1]);
}
function openQuick() {
  S.quick = { list: quickCandidates(), i: 0, done: 0, mode: 'fit' };
  renderQuick();
}
function renderQuick() {
  const q = S.quick, body = $('#sheet .sheet-body');
  body.dataset.id = '';
  if (!q || q.i >= q.list.length) {
    body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button><h2 style="font:700 28px var(--sfd)">Gotowe</h2>
      <p class="note">Dziękuję – ${q ? q.done : 0} odpowiedzi trafiło do modelu. Rekomendacje zostały przeliczone.</p>
      <div class="btn-row"><button class="btn gold" ${q && q.mode === 'seen' ? 'data-qseen' : 'data-quick'}>Jeszcze ${q && q.mode === 'seen' ? 20 : 10}</button><button class="btn" data-close>Zamknij</button></div>`;
    $('#sheet').hidden = false;
    return;
  }
  const t = q.list[q.i];
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button>
    <div class="note" style="margin:0 0 10px">${q.mode === 'seen' ? 'Oceń serią' : 'Szybkie dopasowanie'} · ${q.i + 1} z ${q.list.length}${q.mode === 'seen' ? ' · przesuń w lewo = nie widziałem' : ''}</div>
    <div class="d-head"><div class="poster big" ${t.p ? `style="background-image:url('${IMG}w342${t.p}')"` : ''}></div>
    <div><h2>${esc(t.t)}</h2>${t.ot ? `<div class="d-ot">${esc(t.ot)}</div>` : ''}<div class="d-meta">${[typ(t) === 't' ? 'Serial' : 'Film', t.y].filter(Boolean).join(' · ')}<br>${(t.g || []).map(genreName).join(', ')}<br>${esc((t.d || []).join(', '))}</div></div></div>
    <div class="d-sec"><h3>Widziałem – moja ocena</h3><div class="stars">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<button data-qrate="${n}">${n}</button>`).join('')}</div></div>
    <div class="btn-row"><button class="btn" data-qact="want">Chcę zobaczyć</button><button class="btn" data-qact="no">Nie interesuje mnie</button></div>
    <div class="btn-row" style="margin-top:8px"><button class="btn" data-qact="skip">Nie znam / pomiń</button></div>`;
  $('#sheet').hidden = false;
}
function quickAnswer(kind, val) {
  const q = S.quick, t = q.list[q.i];
  if (kind === 'rate') { S.local.ratings[t.id] = { r: val, date: today() }; q.done++; }
  if (kind === 'want') { S.local.want[t.id] = true; q.done++; }
  if (kind === 'no') { S.local.hidden[t.id] = 1; q.done++; }
  if (kind === 'skip') { S.local.quickSkip = S.local.quickSkip || {}; S.local.quickSkip[t.id] = 1; }
  q.i++;
  saveLocal();
  if (kind === 'rate') { persistLocal(); syncSoon(); }
  if (q.i >= q.list.length) { mergeRatings(); rebuildSoon(); }
  renderQuick();
}

/* ------------------------------------------------------------------ odrzucenia z powodem */
const REASONS = [['heavy', 'Za ciężki na mój gust'], ['light', 'Za lekki / za błahy'], ['theme', 'Nie ten temat'], ['creator', 'Nie lubię twórcy lub aktora'],
  ['genre', 'Nie lubię tego gatunku'], ['seen', 'Już widziałem – ocenię'], ['later', 'Nie teraz (tylko ukryj)']];
function openReasons(id) {
  const t = S.byId.get(id), body = $('#sheet .sheet-body');
  body.dataset.id = id;
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button>
    <h2 style="font:700 24px var(--sfd);margin:0 0 4px">Dlaczego nie?</h2><div class="note">${esc(t.t)} – Twoja odpowiedź mówi modelowi, czego dokładnie unikać.</div>
    <div class="list">${REASONS.map(([k, l]) => `<button class="card" data-reason="${k}" style="padding:15px 16px">${l}</button>`).join('')}</div>
    <div class="section-h">Albo nie pokazuj więcej takich</div>
    <div class="note">Ustawia regułę w „Mój gust” i ukrywa ten tytuł.</div>
    <div class="f-chips">${rejectRules(t).map(([k, lv, l]) => `<button class="chip" data-rrule="${k}|${lv}">${esc(l)}</button>`).join('')}</div>`;
  $('#sheet').hidden = false;
}
function rejectRules(t) {
  const out = [];
  const asia = (t.c || []).slice(0, 2).some(c => REGION[c] === 'asia');
  if ((t.g || []).includes(16) && asia) out.push(['s:animAsia', 'never', 'Bez azjatyckich animacji']);
  if ((t.g || []).includes(16)) out.push(['s:anim', 'dislike', 'Nie lubię animacji']);
  if (t.y && t.y < 1980) out.push(['s:classic', 'top', 'Klasyka tylko wybitna'], ['s:classic', 'never', 'Bez klasyki']);
  else if (t.y && t.y < 2000) out.push([`s:y${String(t.y).slice(2, 3)}0`, 'top', `Lata ${String(t.y).slice(2, 3)}0. tylko wybitne`]);
  const c = (t.c || [])[0];
  if (c) { out.push(['c:' + c, 'dislike', `Nie lubię: ${tasteLabel('c:' + c)}`]); const r = REGION[c]; if (r && r !== 'eu' && r !== 'pl') out.push(['r:' + r, 'top', `${REGION_NAMES[r]} – tylko wybitne`]); }
  for (const g of (t.g || []).slice(0, 3)) if (genreName(g)) out.push(['g:' + g, 'dislike', `Nie lubię: ${genreName(g).toLowerCase()}`]);
  for (const sp of ['romcom', 'superhero', 'fantasy', 'kids']) if (SPECIAL[sp][1](t)) out.push(['s:' + sp, 'never', `Bez: ${SPECIAL[sp][0].toLowerCase()}`]);
  return out.filter(x => x[0] !== 's:y00' && x[0] !== 's:y70' && x[0] !== 's:y60');
}
function rejectWith(id, reason) {
  if (reason === 'seen') { openDetail(id); return; }
  S.local.hidden[id] = 1;
  S.local.rejects = S.local.rejects || {};
  S.local.rejects[id] = reason;
  saveLocal(); closeSheet(); buildModel(); render();
}
/* priorytety z powodów odrzuceń: konkretne cechy dostają ujemne „pseudo-oceny” */
function rejectPriors(out) {
  const rj = S.local.rejects || {};
  for (const [id, why] of Object.entries(rj)) {
    const t = S.byId.get(id); if (!t) continue;
    const ty = typ(t), fs = feats(t);
    const push = (f, v, n) => { const k = ty + '|' + f, cur = out.get(k) || [0, 0]; out.set(k, [cur[0] + v * n, cur[1] + n]); };
    if (why === 'theme') fs.filter(f => f[0] === 'h').forEach(f => push(f, -.5, 1));
    if (why === 'creator') { (t.d || []).forEach(d => push('d' + d, -.9, 1.5)); (t.a || []).slice(0, 2).forEach(a => push('a' + a, -.5, 1)); }
    if (why === 'genre') (t.g || []).forEach(g => push('g' + g, -.5, 1));
  }
}

/* ------------------------------------------------------------------ pojedynki: który lepszy? */
function duelPair() {
  const R = [...S.myRatings.entries()].map(([id, r]) => ({ t: S.byId.get(id), r: r.r, id })).filter(x => x.t && (x.t.p || x.t.bd));
  const done = new Set((S.local.duels || []).map(d => [d[0], d[1]].sort().join('|')));
  for (let k = 0; k < 200; k++) {
    const a = R[Math.floor(Math.random() * R.length)], b = R[Math.floor(Math.random() * R.length)];
    if (!a || !b || a.id === b.id || typ(a.t) !== typ(b.t) || Math.abs(a.r - b.r) > 1) continue;
    if (done.has([a.id, b.id].sort().join('|'))) continue;
    return [a, b];
  }
  return null;
}
function openDuel() {
  S.duel = S.duel || { n: 0 };
  const pair = duelPair(), body = $('#sheet .sheet-body');
  body.dataset.id = '';
  if (!pair || S.duel.n >= 10) {
    body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button><h2 style="font:700 28px var(--sfd)">Dzięki!</h2>
      <p class="note">${S.duel.n} pojedynków zapisanych. Model rozróżnia teraz lepiej tytuły, które oceniłeś tak samo.</p><div class="btn-row"><button class="btn gold" data-duelskip>Jeszcze 10</button><button class="btn" data-close>Zamknij</button></div>`;
    if (S.duel.n) { buildModel(); render(); }
    S.duel = null; $('#sheet').hidden = false; return;
  }
  S.duel.pair = pair;
  const side = (x, k) => `<button class="duel" data-duel="${k}"><div class="poster" style="background-image:url('${IMG}w342${x.t.p}')"></div><div class="t1">${esc(x.t.t)}</div><div class="t2">${x.t.y || ''} · Twoja ocena ${x.r}</div></button>`;
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button>
    <div class="eyebrow">Pojedynek ${S.duel.n + 1} z 10</div><h2 style="font:700 26px var(--sfd);margin:4px 0 14px">Który był lepszy?</h2>
    <div class="duels">${side(pair[0], 'a')}${side(pair[1], 'b')}</div>
    <div class="btn-row" style="margin-top:14px"><button class="btn" data-duel="tie">Tak samo dobre</button><button class="btn" data-duelskip>Pomiń</button></div>`;
  $('#sheet').hidden = false;
}
function duelAnswer(k) {
  const [a, b] = S.duel.pair;
  S.local.duels = S.local.duels || [];
  if (k === 'a') S.local.duels.push([a.id, b.id]); else if (k === 'b') S.local.duels.push([b.id, a.id]); else S.local.duels.push([a.id, b.id, 'tie']);
  S.duel.n++; saveLocal(); openDuel();
}
/* korekty ocen z pojedynków: zwycięzca +, przegrany − (maks. ±0,75) */
function duelAdjust() {
  const adj = {};
  for (const [w, l, tie] of S.local.duels || []) { if (tie) continue; adj[w] = (adj[w] || 0) + .25; adj[l] = (adj[l] || 0) - .25; }
  for (const k in adj) adj[k] = Math.max(-.75, Math.min(.75, adj[k]));
  return adj;
}

/* ------------------------------------------------------------------ przypomnienia o ocenie */
function reminders() {
  const op = S.local.opened || {}, skip = S.local.remindSkip || {}, now = Date.now();
  return Object.entries(op).filter(([id, d]) => !S.myRatings.has(id) && !skip[id] && !S.local.hidden[id] && S.byId.get(id) &&
    now - Date.parse(d) > 18 * 3600e3 && now - Date.parse(d) < 10 * 86400e3).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 3).map(([id]) => S.byId.get(id));
}
function toFilmweb() {   // oceny wystawione w aplikacji, których jeszcze nie ma na Filmwebie
  const fwIds = new Set((S.me.ratings || []).map(r => r.id));
  return Object.entries(S.local.ratings).filter(([id]) => !fwIds.has(id) && !(S.local.fwDone || {})[id] && S.byId.get(id)).map(([id, r]) => ({ t: S.byId.get(id), r: r.r }));
}

/* ------------------------------------------------------------------ deklaracje gustu */
const DECL_GENRES = ['18', '35', '80', '53', '36', '10752', '878', '9648', '10749', '99', '16', '27', '14', '28', '12', '10765', '10759', '10768'];
function declHTML() {
  const T = Object.entries(S.local.taste || {}).filter(([, v]) => v);
  const lvName = Object.fromEntries(TASTE_LV);
  return `<div class="section-h">Mój gust – Twoje reguły</div>
  <div class="note">${T.length} reguł. ${S.ruleK ? `Siła dobrana na Twoich ocenach: ×${fmt(S.ruleK, 2)}${S.ruleGain > .005 ? ` – poprawiają trafność o <b>${Math.round(S.ruleGain * 100)}%</b>` : ''}.` : ''}</div>
  <div class="f-chips">${T.map(([k, v]) => `<span class="chip ${['never', 'dislike', 'top'].includes(v) ? 'decl neg' : 'decl on'}">${esc(tasteLabel(k))} · ${esc(lvName[v])}</span>`).join('')}</div>
  <button class="btn" data-taste-open style="margin-top:12px">Zmień mój gust</button>`;
}
function declHTML_old() {
  const d = S.local.decl || {}, part = S.declPart || 'm';
  const chip = (key, label) => {
    const v = d[part + '|' + key] || 0;
    return `<button class="chip decl${v > 0 ? ' on' : v < 0 ? ' neg' : ''}" data-decl="${part}|${key}">${v > 0 ? '♥ ' : v < 0 ? '✕ ' : ''}${esc(label)}</button>`;
  };
  const genres = DECL_GENRES.filter(g => (S.meta.genres || {})[g]).map(g => chip('g' + g, genreName(g)));
  return `<div class="section-h">Mój gust – deklaracje</div>
  <div class="note">Stuknij raz = lubię (♥), drugi raz = nie lubię (✕), trzeci = obojętne. Model traktuje to jako punkt wyjścia i sam weryfikuje na Twoich ocenach.</div>
  <div class="f-chips" style="margin-bottom:10px"><button class="chip${part === 'm' ? ' on' : ''}" data-declpart="m">Filmy</button><button class="chip${part === 't' ? ' on' : ''}" data-declpart="t">Seriale</button></div>
  <div class="f-group"><h3>Region</h3><div class="f-chips">${Object.entries(REGION_NAMES).filter(([k]) => k !== 'other').map(([k, l]) => chip('r' + k, l)).join('')}</div></div>
  <div class="f-group"><h3>Tematy</h3><div class="f-chips">${THEMES.map(([k, l]) => chip('h' + k, l)).join('')}</div></div>
  <div class="f-group"><h3>Gatunki</h3><div class="f-chips">${genres.join('')}</div></div>`;
}

/* ------------------------------------------------------------------ edytor „Mój gust” */
function openTaste() {
  const T = S.local.taste || {}, body = $('#sheet .sheet-body');
  body.dataset.id = '';
  const row = (k) => `<div class="trow"><span>${esc(tasteLabel(k))}</span><div class="tseg">${TASTE_LV.map(([lv, l]) => `<button class="${(T[k] || '') === lv ? 'on' : ''} lv-${lv || 'zero'}" data-taste="${k}|${lv}" title="${l}">${{ never: '⊘', top: '★', dislike: '−', '': '·', like: '+', love: '♥' }[lv]}</button>`).join('')}</div></div>`;
  const genres = Object.keys(S.meta.genres || {}).filter(g => ![16, 10751, 10762, 10764, 10767, 10763, 99].includes(+g)).sort((a, b) => genreName(a).localeCompare(genreName(b), 'pl'));
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button>
  <h2 style="margin:0 0 6px;font:700 28px var(--sfd)">Mój gust</h2>
  <div class="note">⊘ nie pokazuj · ★ tylko wybitne (Filmweb/IMDb ≥ ${fmt(TOP_Q)}) · − nie lubię · · obojętne · + lubię · ♥ uwielbiam.<br>Reguły od razu ukrywają lub podbijają tytuły, a ich siłę model sprawdza na Twoich ocenach.</div>
  <div class="f-group"><h3>Najważniejsze</h3>${Object.keys(SPECIAL).map(k => row('s:' + k)).join('')}</div>
  <div class="f-group"><h3>Regiony</h3>${Object.keys(REGION_NAMES).filter(k => k !== 'other').map(k => row('r:' + k)).join('')}</div>
  <div class="f-group"><h3>Kraje</h3>${TASTE_COUNTRIES.map(c => row('c:' + c)).join('')}</div>
  <div class="f-group"><h3>Tematy</h3>${THEMES.map(([k]) => row('h:' + k)).join('')}</div>
  <div class="f-group"><h3>Gatunki</h3>${genres.map(g => row('g:' + g)).join('')}</div>`;
  $('#sheet').hidden = false;
}
function setTaste(k, lv) {
  const T = S.local.taste = S.local.taste || {};
  if (lv) T[k] = lv; else delete T[k];
  for (const t of S.cat) t._rh = null;
  saveLocal(); clearTimeout(S._tt); S._tt = setTimeout(() => { buildModel(); if ($('#sheet').hidden) render(); }, 700);
}

/* ------------------------------------------------------------------ kopia zapasowa */
const BAK_KEY = 'kinoteka.v1.bak';
async function backupDaily() {   // raz dziennie zachowuje poprzedni stan (w bazie przeglądarki, nie w ciasnym localStorage)
  try {
    let b = await idbGet('bak');
    if (!b) { try { b = JSON.parse(localStorage.getItem(BAK_KEY) || 'null'); } catch (e) { b = null; } }
    try { localStorage.removeItem(BAK_KEY); } catch (e) { /* brak */ }
    b = b || {};
    if (b.day !== today()) { b = { day: today(), prev: b.data || null, prevDay: b.day || null, data: JSON.stringify(S.local) }; await idbSet('bak', b); }
    S._bak = b;
  } catch (e) { /* brak miejsca */ }
}
function exportBackup() {
  const data = JSON.stringify({ app: 'kinoteka', v: 1, date: new Date().toISOString(), local: S.local }, null, 1);
  const name = `kinoteka-kopia-${today()}.json`;
  const file = new File([data], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: 'Kinoteka – kopia' }).catch(() => {}); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
}
/* Łączy dwie wersje danych (np. Safari + ikona na ekranie głównym) – nic nie ginie */
/* Listy (pojedynki, zdarzenia) mają elementy-tablice/obiekty: Set ich nie odróżnia, więc scalanie je podwajało.
   Usuwa duplikaty po treści i przycina do rozsądnych rozmiarów. */
const uniqList = a => { const seen = new Set(), out = []; for (const x of a || []) { const k = typeof x === 'object' ? JSON.stringify(x) : String(x); if (!seen.has(k)) { seen.add(k); out.push(x); } } return out; };
function dedupeLocal(L) {
  if (!L) return L;
  for (const [k, v] of Object.entries(L)) if (Array.isArray(v)) L[k] = uniqList(v);
  if (Array.isArray(L.duels)) { const m = new Map(); for (const d of L.duels) m.set([d[0], d[1]].sort().join('|'), d); L.duels = [...m.values()].slice(-3000); }
  if (Array.isArray(L.wantEv)) L.wantEv = L.wantEv.slice(-2000);
  return L;
}
function mergeLocal(cur, L) {
  const out = JSON.parse(JSON.stringify(cur));
  const R = out.ratings = out.ratings || {};
  for (const [id, r] of Object.entries(L.ratings || {})) if (!R[id] || (r.date || '') > (R[id].date || '')) R[id] = r;
  const H = out.rhist = out.rhist || {};
  for (const [id, h] of Object.entries(L.rhist || {})) {
    const seen = new Set((H[id] || []).map(x => x.join('|')));
    H[id] = [...(H[id] || []), ...h.filter(x => !seen.has(x.join('|')))].sort((a, b) => (a[1] || '').localeCompare(b[1] || ''));
  }
  for (const [k, v] of Object.entries(L)) {
    if (k === 'ratings' || k === 'rhist' || k === 'filters' || k === 'tune') continue;
    if (Array.isArray(v)) out[k] = uniqList([...(out[k] || []), ...v]);
    else if (v && typeof v === 'object') out[k] = Object.assign({}, v, out[k] || {});
    else if (out[k] == null) out[k] = v;
  }
  return dedupeLocal(out);
}
const IN_SAFARI = /iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator.standalone || matchMedia('(display-mode: standalone)').matches);
const safariNote = () => IN_SAFARI ? `<div class="warn">Otwarte w Safari – oceny zapisane tutaj <b>nie trafią</b> do Kinoteki z ikony na ekranie głównym (iPhone trzyma ich dane osobno). Oceniaj w aplikacji z ikony albo przenieś dane: Moje → Kopia.</div>` : '';
/* Zakładka do Safari: uruchomiona na filmweb.pl (zalogowany) pobiera WSZYSTKIE Twoje oceny do pliku */
const FW_BOOKMARKLET = "javascript:(async()=>{const U=" + (2570815) + ",B='/api/v1',out=[];const d=document.createElement('div');d.style.cssText='position:fixed;z-index:2147483647;top:12px;left:12px;right:12px;padding:16px;background:#111;color:#fff;font:15px -apple-system,sans-serif;border-radius:14px;box-shadow:0 8px 30px #0008';document.body.appendChild(d);const L=m=>d.firstChild?d.firstChild.textContent=m:d.append(m);if(!/filmweb\\.pl$/.test(location.hostname)){L('Otwórz filmweb.pl (zalogowany) i uruchom zakładkę jeszcze raz.');return}L('Kinoteka: pobieram listę ocen…');const J=async u=>{const r=await fetch(B+u,{credentials:'include',headers:{'x-locale':'pl_PL'}});if(!r.ok)throw r.status;return r.json()};for(const typ of['film','serial']){const ids=new Map();let tot=0;const P=[p=>'/users/'+U+'/votes/'+typ+(p>1?'?page='+p:''),p=>'/logged/votes/'+typ+'?page='+p,p=>'/logged/vote/'+typ+'?page='+p,p=>'/users/'+U+'/votes/'+typ+'?page='+p+'&size=100'];for(const pat of P){try{for(let p=1;p<80;p++){const j=await J(pat(p));const a=Array.isArray(j)?j:(j.votes||j.content||[]);tot=j.totalCount||tot;let n=0;for(const v of a){const id=(v.id&&v.id.id)||v.entity||v.entityId||(Array.isArray(v)?v[0]:null);if(id&&!ids.has(id)){ids.set(id,v.timestamp||v.date||(Array.isArray(v)?v[1]:null));n++}}L(typ+': znaleziono '+ids.size+(tot?' z '+tot:''));if(!n)break}}catch(e){}if(tot&&ids.size>=tot)break}const list=[...ids];let i=0,k=0;await Promise.all(Array.from({length:6},async()=>{while(i<list.length){const[id,ts]=list[i++];try{const v=await J('/users/'+U+'/votes/'+typ+'/'+id);if(v.rate)out.push({typ,fw:String(id),r:v.rate,ts:ts||v.timestamp||null,fav:!!(v.favorite||v.favourite)})}catch(e){}L(typ+': oceny '+(++k)+'/'+list.length)}}))}const nf=out.filter(x=>x.typ=='film').length,ns=out.length-nf,txt=JSON.stringify({kind:'filmweb-votes',user:U,date:new Date().toISOString(),votes:out});const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'application/json'}));a.download='filmweb-oceny.json';a.textContent='Zapisz plik ('+nf+' filmów, '+ns+' seriali)';a.style.cssText='display:block;margin-top:12px;padding:12px;background:#0a84ff;color:#fff;border-radius:10px;text-align:center;font-weight:600;text-decoration:none';d.firstChild.textContent='Gotowe: '+out.length+' ocen.';d.appendChild(a);try{await navigator.clipboard.writeText(txt)}catch(e){}})();";
function fwImportHTML() {
  const n = (S.local.fwImport || []).length, used = S._fwUsed || 0;
  return `<div class="section-h">Pełny import ocen z Filmwebu</div>
  <div class="note">Bez logowania Filmweb oddaje tylko ~100 najnowszych ocen, a masz ich znacznie więcej. Ta zakładka pobierze wszystkie – na Twoim koncie, bez podawania mi hasła.</div>
  <ol class="steps">
    <li><button class="btn gold" data-fwbm style="min-width:0;padding:8px 12px">Skopiuj kod zakładki</button></li>
    <li>W Safari dodaj dowolną stronę do Zakładek (□↑ → Dodaj zakładkę), nazwij ją „Kinoteka import”.</li>
    <li>Zakładki → Edytuj → ta zakładka → w polu adresu usuń wszystko i wklej skopiowany kod.</li>
    <li>Otwórz <b>filmweb.pl</b> w Safari, zaloguj się, potem stuknij pasek adresu → Zakładki → „Kinoteka import”.</li>
    <li>Po chwili pojawi się „Zapisz plik” – zapisz w Plikach, potem tutaj: „Wczytaj kopię z pliku” i wybierz <b>filmweb-oceny.json</b>. Najlepiej wyślij mi go też w czacie – wtedy dopasuję wszystkie tytuły, także spoza katalogu.</li>
  </ol>
  ${n ? `<div class="note">Zaimportowano ${n} ocen z Filmwebu · w nauce: ${used}.</div>` : ''}`;
}
function applyFwImport() {   // oceny z pliku zakładki → oceny w modelu (dopasowanie po identyfikatorze Filmwebu)
  const V = S.local.fwImport; S._fwUsed = 0; if (!V || !V.length) return;
  if (!S._fwIdx) { S._fwIdx = new Map(); for (const t of S.cat) if (t.fw) S._fwIdx.set(typ(t) + t.fw, t.id); }
  const have = new Set((S.me.ratings || []).map(r => (r.tv ? 't' : 'm') + r.fw));
  for (const v of V) {
    const k = (v.typ === 'serial' ? 't' : 'm') + v.fw, id = S._fwIdx.get(k);
    if (!id || have.has(k) || S.myRatings.has(id)) continue;
    S.myRatings.set(id, { r: v.r, date: v.ts ? new Date(v.ts).toISOString().slice(0, 10) : '2015-01-01', src: 'fw' }); S._fwUsed++;
  }
}
function importBackup(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const j = JSON.parse(rd.result);
      if (j.kind === 'filmweb-votes') {
        const old = new Set((S.local.fwImport || []).map(v => v.typ + v.fw));
        S.local.fwImport = [...(S.local.fwImport || []).filter(v => !j.votes.some(w => w.typ === v.typ && w.fw === v.fw)), ...j.votes];
        saveLocal(); mergeRatings(); buildModel(); render();
        alert(`Wczytano ${j.votes.length} ocen z Filmwebu (nowych: ${j.votes.filter(v => !old.has(v.typ + v.fw)).length}). Do nauki weszło ${S._fwUsed}.${j.votes.length - S._fwUsed > 0 ? ` Pozostałych nie ma jeszcze w katalogu albo już je znam – wyślij mi ten plik w czacie, a dopasuję wszystkie.` : ''}`);
        return;
      }
      const L = j.local || j;
      if (!L || typeof L !== 'object' || !('ratings' in L)) throw new Error('format');
      const cur = S.local, newR = Object.keys(L.ratings || {}).filter(id => !cur.ratings[id] || (L.ratings[id].date || '') > (cur.ratings[id].date || '')).length;
      if (!confirm(`Połączyć kopię z ${String(j.date || '').slice(0, 10) || 'pliku'} z danymi w aplikacji?\n\nNowe lub nowsze oceny: ${newR}. Nic z obecnych danych nie zostanie usunięte.`)) return;
      Object.assign(S.local, mergeLocal(cur, L)); persistLocal(); setTimeout(() => location.reload(), 400);
    } catch (e) { alert('To nie jest plik kopii Kinoteki.'); }
  };
  rd.readAsText(file);
}
function restoreYesterday() {
  try {
    const b = S._bak || {};
    if (!b.prev) { alert('Brak wcześniejszej kopii.'); return; }
    if (!confirm(`Przywrócić stan z ${b.prevDay}?`)) return;
    const pv = JSON.parse(b.prev); for (const k of Object.keys(S.local)) delete S.local[k]; Object.assign(S.local, pv); persistLocal(); setTimeout(() => location.reload(), 400);
  } catch (e) { /* brak */ }
}

/* ------------------------------------------------------------------ zdarzenia */
function busyPill(txt) {
  let p = document.getElementById('busyPill');
  if (!txt) { if (p) p.remove(); return; }
  if (!p) { p = document.createElement('div'); p.id = 'busyPill'; p.className = 'boot-pill'; document.body.appendChild(p); }
  p.textContent = txt;
}
/* 8./9. kolejka zadań na „bezczynność”: liczy, gdy przez chwilę nie dotykasz ekranu albo gdy aplikacja schodzi w tło */
S._lastAct = 0; S._idleQ = new Map();
for (const ev of ['touchstart', 'pointerdown', 'scroll', 'keydown', 'wheel']) addEventListener(ev, () => { S._lastAct = performance.now(); }, { passive: true, capture: true });
function runIdleQ() { const q = [...S._idleQ.entries()]; S._idleQ.clear(); clearTimeout(S._idleT); for (const [, f] of q) { try { f(); } catch (e) { console.warn(e); } } }
function whenIdle(name, fn, quiet = 2000) {
  S._idleQ.set(name, fn); clearTimeout(S._idleT);
  const tick = () => { const w = quiet - (performance.now() - S._lastAct); if (w > 30) S._idleT = setTimeout(tick, w); else runIdleQ(); };
  S._idleT = setTimeout(tick, Math.max(120, quiet - (performance.now() - S._lastAct)));
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && S._idleQ.size) runIdleQ(); });
function rebuildSoon() {   // po ocenie: model przeliczy się w tle, a lista odświeży bez skakania
  whenIdle('model', () => { buildModel(); if ($('#sheet').hidden && ['rec', 'browse', 'mine'].includes(S.tab)) { const y = window.scrollY; render(); window.scrollTo(0, y); } }, 2500);
}
function setRating(id, r) {
  const prev = S.myRatings.get(id);
  if (prev && !(S.local.rhist || {})[id]) histPush(id, prev.r, prev.date, prev.src);
  histPush(id, r, today(), 'app');
  S.local.ratings[id] = { r, date: today() };
  delete S.local.hidden[id]; delete S.local.want[id];
  persistLocal(); saveLocal(); mergeRatings(); rebuildSoon();
}

document.addEventListener('click', e => {
  if (S._swiped && Date.now() - S._swiped < 450 && !e.target.closest('.cact')) return;
  if (e.target.closest('.logo-sub')) { const c = syncCfg(); busyPill(!c ? 'Synchronizacja wyłączona – Moje → Kopia zapasowa' : c.err ? '⚠︎ Synchronizacja: błąd ' + c.err + ' – stuknij „Synchronizuj teraz” w Moje → Kopia' : '✓ Zsynchronizowane ' + (c.last ? new Date(c.last).toLocaleString('pl-PL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')); setTimeout(() => busyPill(), 3500); if (c && c.err) syncNow(true); return; }
  const el = e.target.closest('[data-ca],[data-critmore],[data-liket],[data-likeall],[data-avq],[data-wantall],[data-dna],[data-sl-open],[data-slreset],[data-pick],[data-pickset],[data-coll],[data-fest],[data-year],[data-sync],[data-badge],#bellBtn,[data-msr],[data-msreset],[data-stat],[data-asp],[data-like-open],[data-like-from],[data-likeadd],[data-likex],[data-fwbm],[data-prof],[data-taste],[data-taste-open],[data-rrule],[data-crit],[data-bak],.row-link,[data-surp],[data-aw],[data-reason],[data-duel],[data-duelskip],[data-remind],[data-remindx],[data-fwdone],[data-reset-quick],[data-quick],[data-qseen],[data-surprise],[data-share],[data-wrapshare],[data-qrate],[data-qact],[data-decl],[data-declpart],[data-id],[data-tab],[data-chip],[data-more],[data-mine],[data-sub],[data-rate],[data-want],[data-hide],[data-set],[data-arr],[data-toggle],[data-reset],[data-close],.sheet-bg,#filterBtn');
  if (!el) return;
  if (el.classList.contains('sheet-bg') || el.dataset.close != null) { if (sheetBack()) return; closeSheet(); render(); return; }
  if (el.dataset.slOpen != null) { openSliders(); return; }
  if (el.dataset.slreset != null) { S.local.sl = {}; saveLocal(); openSliders(); render(); return; }
  if (el.dataset.pick) {
    const a = el.dataset.pick;
    if (a === 'start' || a === 'back') { S.pickList = null; S.pickI = 0; openPick(); }
    else if (a === 'go') { S.pickList = null; S.pickI = 0; openPick('result'); }
    else if (a === 'next') { S.pickI = (S.pickI || 0) + 1; openPick('result'); }
    return;
  }
  if (el.dataset.pickset) { const [k, v] = el.dataset.pickset.split(':'); S.pickA[k] = v; openPick(); return; }
  if (el.dataset.ca) { cardAction(el); return; }
  if (el.dataset.critmore != null) { S.critLimit = (S.critLimit || 30) + 30; render(); return; }
  if (el.dataset.liket != null) { S.likeT = el.dataset.liket; S.likeAll = false; renderLike(); return; }
  if (el.dataset.likeall != null) { S.likeAll = true; renderLike(); return; }
  if (el.dataset.avq) { const cur = (S.local.ms || {}).av; S.local.ms = Object.assign({}, MS_DEF, S.local.ms || {}, { av: cur === el.dataset.avq ? '' : el.dataset.avq }); saveLocal(); render(); return; }
  if (el.dataset.wantall != null) { S.tab = 'mine'; S.mineTab = 'want'; S.limit = 40; window.scrollTo(0, 0); render(); return; }
  if (el.dataset.dna) { openDna(el.dataset.dna); return; }
  if (el.dataset.coll) { openColl(el.dataset.coll); return; }
  if (el.dataset.fest != null) { openFest(); return; }
  if (el.dataset.year) { S.yearSel = el.dataset.year; render(); return; }
  if (el.id === 'bellBtn') { openBell(); return; }
  if (el.dataset.badge != null) { Notification.requestPermission().then(() => { updateBell(); openBell(); }); return; }
  if (el.dataset.sync) {
    const a = el.dataset.sync;
    if (a === 'on') { const v = ($('#syncTok')?.value || '').trim(); if (!/^(ghp_|github_pat_)\w{20,}/.test(v)) { alert('To nie wygląda na klucz GitHub (zaczyna się od ghp_).'); return; } syncSave({ token: v }); el.textContent = 'Łączę…'; syncNow(false).then(() => render()); }
    if (a === 'now') { el.textContent = 'Synchronizuję…'; syncNow(false).then(() => render()); }
    if (a === 'off') { if (confirm('Wyłączyć synchronizację na tym urządzeniu? Dane zostają na urządzeniu i w schowku GitHub.')) { syncSave(null); render(); } }
    return;
  }
  if (el.dataset.msr) { const M = S.local.ms = Object.assign({}, MS_DEF, S.local.ms || {}), r = +el.dataset.msr; M.rates = M.rates.includes(r) ? M.rates.filter(x => x !== r) : [...M.rates, r]; M.rate = 'all'; S.limit = 40; saveLocal(); render(); return; }
  if (el.dataset.msreset != null) { const M = S.local.ms || {}; S.local.ms = Object.assign({}, MS_DEF, { sort: M.sort || 'date', wsort: M.wsort || 'match' }); S.limit = 40; saveLocal(); render(); return; }
  if (el.dataset.stat) { S.statType = el.dataset.stat; render(); return; }
  if (el.dataset.asp) {
    const id = $('#sheet .sheet-body').dataset.id, A = S.local.aspects = S.local.aspects || {}, cur = new Set(A[id] || []);
    cur.has(el.dataset.asp) ? cur.delete(el.dataset.asp) : cur.add(el.dataset.asp);
    if (cur.size) A[id] = [...cur]; else delete A[id];
    saveLocal(); el.classList.toggle('on'); clearTimeout(S._aspT); S._aspT = setTimeout(() => { buildModel(); }, 600); return;
  }
  if (el.dataset.likeOpen != null) { S.likeQ = ''; openLike(); return; }
  if (el.dataset.likeFrom) { S.like = []; S.likeQ = ''; openLike(el.dataset.likeFrom); return; }
  if (el.dataset.likeadd) { S.likeQ = ''; openLike(el.dataset.likeadd); return; }
  if (el.dataset.likex) { S.like = (S.like || []).filter(x => x !== el.dataset.likex); renderLike(); return; }
  if (el.dataset.fwbm != null) {
    const done = () => { el.textContent = '✓ Skopiowano'; };
    (navigator.clipboard?.writeText(FW_BOOKMARKLET) || Promise.reject()).then(done).catch(() => { prompt('Skopiuj ten kod:', FW_BOOKMARKLET); });
    return;
  }
  if (el.dataset.prof) { S.profPart = el.dataset.prof; render(); window.scrollTo(0, 0); return; }
  if (el.dataset.quick != null) { openQuick(); return; }
  if (el.dataset.qseen != null) { S.quick = { list: seenCandidates(), i: 0, done: 0, mode: 'seen' }; renderQuick(); return; }
  if (el.dataset.surprise != null) { surpriseMe(); return; }
  if (el.dataset.wrapshare != null) { const txt = S._wrapTxt || ''; if (navigator.share) navigator.share({ text: txt }).catch(() => {}); else (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => { busyPill('✓ Skopiowano'); setTimeout(() => busyPill(), 2500); }).catch(() => prompt('Skopiuj:', txt)); return; }
  if (el.dataset.share != null) { shareTitle(el.dataset.share); return; }
  if (el.dataset.tasteOpen != null) { openTaste(); return; }
  if (el.dataset.taste) { const [k, lv] = el.dataset.taste.split('|'); setTaste(k, lv); const y = $('#sheet .sheet-body').scrollTop; openTaste(); $('#sheet .sheet-body').scrollTop = y; return; }
  if (el.dataset.rrule) { const [k, lv] = el.dataset.rrule.split('|'), id = $('#sheet .sheet-body').dataset.id; S.local.taste = S.local.taste || {}; S.local.taste[k] = lv; for (const t of S.cat) t._rh = null; S.local.hidden[id] = 1; saveLocal(); closeSheet(); buildModel(); render(); return; }
  if (el.dataset.crit != null) { const i = +el.dataset.crit; S.critSel = i < 0 || S.critSel === i ? null : i; render(); window.scrollTo(0, 0); return; }
  if (el.dataset.bak === 'export') { exportBackup(); return; }
  if (el.dataset.bak === 'restore') { restoreYesterday(); return; }
  if (el.classList.contains('row-link') && el.dataset.id) { openDetail(el.dataset.id); return; }
  if (el.dataset.surp != null) { const id = $('#sheet .sheet-body').dataset.id; S.local.surp = S.local.surp || {}; const v = +el.dataset.surp; if (S.local.surp[id] === v) delete S.local.surp[id]; else S.local.surp[id] = v; saveLocal(); buildModel(); openDetail(id); return; }
  if (el.dataset.awmode) { S.f.awardMode = el.dataset.awmode; const m = S.f.awSel = S.f.awSel || {}; for (const k in m) m[k] = S.f.awardMode; saveLocal(); openFilters(); return; }
  if (el.dataset.aw) { const m = S.f.awSel = S.f.awSel || {}, k = el.dataset.aw; if (m[k]) delete m[k]; else m[k] = S.f.awardMode || 'win'; saveLocal(); openFilters(); return; }
  if (el.dataset.reason) { rejectWith($('#sheet .sheet-body').dataset.id, el.dataset.reason); return; }
  if (el.dataset.duel) { duelAnswer(el.dataset.duel); return; }
  if (el.dataset.duelskip != null) { S.duel = null; openDuel(); return; }
  if (el.dataset.remind) { openDetail(el.dataset.remind); return; }
  if (el.dataset.remindx) { S.local.remindSkip = S.local.remindSkip || {}; S.local.remindSkip[el.dataset.remindx] = 1; saveLocal(); render(); return; }
  if (el.dataset.fwdone) { S.local.fwDone = S.local.fwDone || {}; S.local.fwDone[el.dataset.fwdone] = 1; saveLocal(); render(); return; }
  if (el.dataset.qrate) { quickAnswer('rate', +el.dataset.qrate); return; }
  if (el.dataset.qact) { quickAnswer(el.dataset.qact); return; }
  if (el.dataset.declpart) { S.declPart = el.dataset.declpart; render(); return; }
  if (el.dataset.decl) {
    const d = S.local.decl = S.local.decl || {}, k = el.dataset.decl, v = d[k] || 0;
    const nv = v === 0 ? 1 : v === 1 ? -1 : 0;
    if (nv) d[k] = nv; else delete d[k];
    saveLocal(); clearTimeout(S._dt); S._dt = setTimeout(() => { buildModel(); render(); }, 900); render(); return;
  }
  if (el.id === 'filterBtn') { openFilters(); return; }
  if (el.dataset.tab) { S.tab = el.dataset.tab; S.limit = 40; window.scrollTo(0, 0); render(); return; }
  if (el.dataset.more != null) { S.limit += 60; render(); return; }
  if (el.dataset.mine) { S.mineTab = el.dataset.mine; S.limit = 40; render(); return; }
  if (el.dataset.sub) { const s = S.local.subs, i = s.indexOf(el.dataset.sub); i >= 0 ? s.splice(i, 1) : s.push(el.dataset.sub); saveLocal(); render(); return; }
  if (el.dataset.chip === '__more') { S.chipsAll = !S.chipsAll; renderChips(); return; }
  if (el.dataset.chip === '__shelves') { S.moreShelves = !S.moreShelves; render(); return; }
  if (el.dataset.chip) {
    const [k, v] = el.dataset.chip.split(':'), f = S.f;
    if (k === 'type') f.type = v;
    if (['moods', 'periods', 'lens', 'themes'].includes(k)) { const a = f[k], i = a.indexOf(v); i >= 0 ? a.splice(i, 1) : a.push(v); }
    if (k === 'sure') f.sure = !f.sure;
    if (k === 'newSvc') f.newSvc = !f.newSvc;
    if (k === 'critRec') f.critRec = !f.critRec;
    if (k === 'subs') f.onlySubs = !f.onlySubs;
    if (k === 'aw') { const i = f.awards.indexOf(v); i >= 0 ? f.awards.splice(i, 1) : f.awards.push(v); }
    if (k === 'pl') f.country = f.country === 'PL' ? '' : 'PL';
    if (k === 'eu') { f.regions = f.regions || []; const i = f.regions.indexOf('eu'); i >= 0 ? f.regions.splice(i, 1) : f.regions.push('eu'); }
    if (k === 'new') { const y = new Date().getFullYear() - 3; f.yFrom = f.yFrom >= y ? 1920 : y; }
    S.limit = 40; saveLocal(); render(); return;
  }
  const sid = $('#sheet .sheet-body').dataset.id;
  if (el.dataset.rate) { const v = +el.dataset.rate; el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); const b = $('#sheet .sheet-body'), y = b.scrollTop; setRating(sid, v); openDetail(sid); b.scrollTop = y; busyPill('✓ Zapisano ' + v); setTimeout(() => busyPill(), 1500); return; }
  if (el.dataset.want != null) { S.local.want[sid] = !S.want.has(sid); saveLocal(); mergeRatings(); buildModel(); openDetail(sid); return; }
  if (el.dataset.hide != null) { if (S.local.hidden[sid]) { delete S.local.hidden[sid]; delete (S.local.rejects || {})[sid]; saveLocal(); closeSheet(); buildModel(); render(); } else openReasons(sid); return; }
  if (el.dataset.openFilters != null) { openFilters(); return; }
  if (el.dataset.set) { const i = el.dataset.set.indexOf(':'), k = el.dataset.set.slice(0, i), v = el.dataset.set.slice(i + 1); S.f[k] = k === 'minVotes' ? +v : v; saveLocal(); openFilters(); return; }
  if (el.dataset.arr) { const i0 = el.dataset.arr.indexOf(':'), k = el.dataset.arr.slice(0, i0), v = el.dataset.arr.slice(i0 + 1); S.f[k] = S.f[k] || []; const a = S.f[k], i = a.indexOf(v); i >= 0 ? a.splice(i, 1) : a.push(v); saveLocal(); openFilters(); return; }
  if (el.dataset.toggle) { S.f[el.dataset.toggle] = !S.f[el.dataset.toggle]; saveLocal(); openFilters(); return; }
  if (el.dataset.reset != null) { S.f = DEFAULT_F(); saveLocal(); openFilters(); return; }
  if (el.dataset.resetQuick != null) { S.f = DEFAULT_F(); saveLocal(); render(); return; }
  if (el.dataset.id && (el.classList.contains('card') || el.classList.contains('tile') || el.classList.contains('hero'))) { logSrc(el); openDetail(el.dataset.id); }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.sl) { S.local.sl = { ...(S.local.sl || {}), [el.dataset.sl]: +el.value }; saveLocal(); openSliders(); render(); return; }
  if (el.dataset.ms) { S.local.ms = Object.assign({}, MS_DEF, S.local.ms || {}, { [el.dataset.ms]: el.value }); S.limit = 40; saveLocal(); render(); return; }
  if (el.dataset.bakFile != null && el.files[0]) importBackup(el.files[0]);
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.id === 'mq') { S.local.ms = Object.assign({}, MS_DEF, S.local.ms || {}, { q: el.value }); S.limit = 40; clearTimeout(S._mq); S._mq = setTimeout(() => { saveLocal(); render(); const i = $('#mq'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 300); return; }
  if (el.id === 'likeq') { S.likeQ = el.value; clearTimeout(S._lq); S._lq = setTimeout(() => { renderLike(); const i = $('#likeq'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); return; }
  if (el.id === 'q') { S.q = el.value.trim(); S.limit = 40; clearTimeout(S._qt); S._qt = setTimeout(render, 180); return; }
  if (el.dataset.f === 'bsort') { S.local.bsort = el.value; saveLocal(); render(); return; }
  if (el.dataset.f) {
    S.f[el.dataset.f] = el.tagName === 'SELECT' && el.dataset.f === 'sort' ? el.value : +el.value;
    const out = el.parentElement.querySelector('output');
    if (out) out.textContent = +el.value ? (el.dataset.f === 'minRt' ? el.value + '%' : fmt(+el.value, el.step < 1 ? 1 : 0)) : 'dowolnie';
    saveLocal();
  }
});

if ('serviceWorker' in navigator) {
  const hadSW = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
  let reloaded = false;   // nowa wersja przejęła stronę → odśwież raz
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSW && !reloaded) { reloaded = true; location.reload(); } });
}
load();

/* Aplikacja z ekranu głównego wznawia się z tła bez przeładowania – po dłuższej przerwie wczytaj ją na nowo (nowe oceny, nowa wersja) */
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 20 * 60 * 1000 && $('#sheet').hidden) { location.reload(); return; }
  if (typeof syncNow === 'function' && S.cat.length) syncNow(true);
});

/* ================================================================== 1. NIE WIEM, CO OBEJRZEĆ */
const PICK_Q = [
  ['time', 'Ile masz czasu?', [['short', 'Do 1,5 h'], ['mid', 'Do 2,5 h'], ['tv', 'Serial'], ['any', 'Obojętnie']]],
  ['mood', 'Na co masz ochotę?', [['light', '☀︎ Lekko'], ['mid', '◑ Pośrodku'], ['heavy', '◐ Na poważnie'], ['any', 'Obojętnie']]],
  ['who', 'Z kim oglądasz?', [['solo', 'Sam'], ['two', 'We dwoje'], ['group', 'Ze znajomymi']]],
  ['where', 'Gdzie?', [['subs', 'Moje serwisy'], ['any', 'Gdziekolwiek']]],
];
function pickCandidates(a) {
  const subs = myServices(), out = [];
  for (const t of S.cat) {
    const p = S.preds.get(t.id); if (p == null || S.myRatings.has(t.id) || S.local.hidden[t.id] || tasteBlocked(t) || !recOK(t)) continue;
    const tv = typ(t) === 't';
    if (a.time === 'tv' ? !tv : (a.time !== 'any' && tv)) continue;
    if (a.time === 'short' && !(t.len && t.len <= 95)) continue;
    if (a.time === 'mid' && !(t.len && t.len <= 150)) continue;
    const hv = heaviness(t);
    if (a.mood === 'light' && hv > -.15) continue;
    if (a.mood === 'heavy' && hv < .25) continue;
    if (a.mood === 'mid' && (hv < -.4 || hv > .5)) continue;
    if (a.where === 'subs' && !subs.some(s => (t.pv || {})[s] && 'sfa'.includes(t.pv[s]))) continue;
    const votes = Math.log10(1 + (t.iv || (t.tv || 0) * 20));
    let sc = p - .45 * (S.unc?.get(t.id) || 0) - famPenalty(t) + yearBonus(t);
    if (a.who === 'two') sc += .12 * (votes - 4.5) - (hv > .6 ? .3 : 0);
    if (a.who === 'group') sc += .3 * (votes - 4.5) - (hv > .3 ? .6 : 0) + (quality(t) - 7) * .2;
    if (S.want.has(t.id)) sc += .25;
    out.push([sc, t]);
  }
  out.sort((x, y) => y[0] - x[0]);
  // lekka losowość w czołówce – co dzień inny pierwszy wybór
  const head = out.slice(0, 6), seed = +today().replace(/-/g, '') + JSON.stringify(a).length;
  head.sort((x, y) => ((seed * (x[1].id.length + x[0] * 7)) % 3) - ((seed * (y[1].id.length + y[0] * 7)) % 3) || y[0] - x[0]);
  return [...head, ...out.slice(6, 40)].map(x => x[1]);
}
function openPick(step) {
  const A = S.pickA = S.pickA || { time: 'any', mood: 'any', who: 'solo', where: 'subs' };
  const body = $('#sheet .sheet-body'); body.dataset.id = '';
  if (step === 'result') {
    S.pickList = S.pickList || pickCandidates(A); const t = S.pickList[S.pickI || 0];
    if (!t) { body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button><h2 class="sh-t">Nic nie pasuje</h2><div class="note">Poluzuj warunki – np. „Gdziekolwiek” albo „Obojętnie”.</div><button class="btn gold" data-pick="back">Zmień odpowiedzi</button>`; $('#sheet').hidden = false; return; }
    const why = explain(t, 2), pv = Object.entries(t.pv || {}).filter(([, c]) => 'sfa'.includes(c)).map(([id]) => (provInfo(id) || [id])[0]).slice(0, 3);
    body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button>
      <div class="eyebrow">Wybór na dziś · ${(S.pickI || 0) + 1} z ${S.pickList.length}</div>
      <button class="hero" data-id="${t.id}" style="margin-top:8px;${t.bd || t.p ? `background-image:url('${IMG}w780${t.bd || t.p}')` : ''}">
        <div class="h-top"><h2>${esc(t.t)}</h2></div>
        <div class="h-bot"><div class="h-meta"><span class="match"><b>${fmt(S.preds.get(t.id))}</b> dla Ciebie</span><span>${esc([typ(t) === 't' ? 'Serial' : 'Film', t.y, t.len ? t.len + ' min' : ''].filter(Boolean).join(' · '))}</span></div></div></button>
      ${why.length ? `<ul class="reasons" style="margin-top:12px">${why.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      <div class="note">${pv.length ? 'Obejrzysz na: ' + esc(pv.join(', ')) : 'Brak w abonamentach – sprawdź wypożyczenie w karcie filmu.'}</div>
      <div class="btn-row"><button class="btn gold" data-id="${t.id}">Biorę – pokaż szczegóły</button></div>
      <div class="btn-row" style="margin-top:8px"><button class="btn" data-pick="next">Inny ›</button><button class="btn" data-pick="back">Zmień odpowiedzi</button></div>`;
    $('#sheet').hidden = false; return;
  }
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button>
    <h2 class="sh-t">Nie wiem, co obejrzeć</h2><div class="note">Cztery stuknięcia – i jeden pewny wybór.</div>
    ${PICK_Q.map(([k, q, opts]) => `<div class="f-group"><h3>${q}</h3><div class="seg">${opts.map(([v, l]) => `<button class="${A[k] === v ? 'on' : ''}" data-pickset="${k}:${v}">${l}</button>`).join('')}</div></div>`).join('')}
    <div class="btn-row" style="margin-top:14px"><button class="btn gold" data-pick="go">Wybierz za mnie</button></div>`;
  $('#sheet').hidden = false;
}

/* ================================================================== 4. GUST W CZASIE */
let HALF = 4, GB = 0;   // po ilu latach ocena traci ~63% przewagi świeżości (dobierane automatycznie)
function tuneHalf(real) {
  const dated = real.filter(s => s.date && s.date > '2001').sort((a, b) => a.date.localeCompare(b.date));
  if (dated.length < 80) return 4;
  const cut = Math.floor(dated.length * .8), test = dated.slice(cut);
  let best = [4, 1e9];
  for (const h of [1, 2, 4, 8]) {   // 1 = mocny nacisk na ostatnie 12 miesięcy (dryf gustu)
    const trn = dated.slice(0, cut).map(s => ({ ...s, w: s.w / recencyW(s.date, HALF) * recencyW(s.date, h) }));
    const m = train(trn); let e = 0; for (const s of test) e += Math.abs(m.predict(s.t).p - s.r);
    e /= test.length; if (e < best[1] - .005) best = [h, e];
  }
  return best[0];
}
function tasteTimeHTML() {
  const R = [...S.myRatings.entries()].map(([id, r]) => ({ t: S.byId.get(id), r: r.r, y: (r.date || '').slice(0, 4) })).filter(x => x.t && x.y > '2001').sort((a, b) => a.y.localeCompare(b.y));
  if (R.length < 40) return '';
  const groups = []; let cur = [];
  const years = [...new Set(R.map(x => x.y))];
  for (const y of years) { cur.push(...R.filter(x => x.y === y)); if (cur.length >= 30) { groups.push(cur); cur = []; } }
  if (cur.length) { if (cur.length < 15 && groups.length) groups[groups.length - 1].push(...cur); else groups.push(cur); }
  const mean = a => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length), pct = a => Math.round(a * 100) + '%';
  const row = g => {
    const y0 = g[0].y, y1 = g[g.length - 1].y, gc = {};
    g.forEach(x => (x.t.g || []).forEach(k => gc[k] = (gc[k] || 0) + 1));
    const topG = Object.entries(gc).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => genreName(k)).join(', ');
    return `<tr><td><b>${y0 === y1 ? y0 : y0 + '–' + y1.slice(2)}</b></td><td>${g.length}</td><td>${fmt(mean(g.map(x => x.r)))}</td><td>${pct(mean(g.map(x => ['eu', 'uk', 'pl'].includes(regionOf(x.t)) ? 1 : 0)))}</td><td>${pct(mean(g.map(x => heaviness(x.t) > .25 ? 1 : 0)))}</td><td>${pct(mean(g.map(x => typ(x.t) === 't' ? 1 : 0)))}</td><td><small>${esc(topG)}</small></td></tr>`;
  };
  const w = Math.round(recencyW(new Date(Date.now() - 4 * 3.15e10).toISOString().slice(0, 10), HALF) / recencyW(today(), HALF) * 100);
  return `<div class="section-h">Jak zmieniał się Twój gust</div>
    <div class="note">Według roku wystawienia oceny. Model sam dobrał, jak szybko starsze oceny tracą wagę: ocena sprzed 4 lat liczy się dziś w ok. <b>${w}%</b> (sprawdzone na Twoich najnowszych ocenach).</div>
    <div class="tscroll"><table class="mini tt"><tr class="th"><td>okres</td><td>ocen</td><td>śr.</td><td>Europa</td><td>poważne</td><td>seriale</td><td>gatunki</td></tr>${groups.map(row).join('')}</table></div>`;
}

/* ================================================================== 5. DLACZEGO NIE? */
function whyNot(t, noContrib) {
  const out = [], g = S.reasons.get(t.id);
  for (const [k, lv] of ruleHits(t)) {
    const [p, v] = [k[0], k.slice(2)];
    const nm = p === 'c' ? (COUNTRY[v] || v) : p === 'r' ? (REGION_NAMES[v] || v) : p === 'g' ? genreName(v) : p === 'h' ? THEME_NAMES[v] : (SPECIAL[v] ? SPECIAL[v][0].toLowerCase() : v);
    if (lv === 'dislike') out.push(`Twoja reguła: nie przepadasz za – ${nm}`);
    if (lv === 'top' && quality(t) < TOP_Q) out.push(`Twoja reguła: ${nm} tylko wybitne – ten ma ${fmt(quality(t))}`);
  }
  if (g && !noContrib) g.contrib.filter(([f, a, ct, c]) => a < -.15 && c >= 2 && 'gdhrwacy'.includes(f[0])).sort((x, y) => x[1] - y[1]).slice(0, 3)
    .forEach(([f, a]) => { const l = featLabel(f); if (l) out.push(`Zwykle oceniasz niżej niż widzowie: ${l} (${fmt(a, 1)} pkt)`); });
  const q = quality(t); if (q && q < 6.6) out.push(`Widzowie oceniają go przeciętnie (${fmt(q)})`);
  const cs = critSignal(t); if (cs != null && cs < -.4) out.push('Twoi krytycy ocenili go nisko');
  if (t.cf != null && t.cfs > 1 && t.cf < -.4) out.push('Widzowie o podobnym guście oceniają go nisko');
  const F = familiarity(); if (t.y && ((F.dec[Math.floor(t.y / 10)] || 0) / F.n) < .04) out.push(`Rzadko oglądasz kino z lat ${String(Math.floor(t.y / 10) * 10).slice(2)}. – potrzeba mocniejszych dowodów`);
  if ((t.iv || (t.tv || 0) * 20) < 15000) out.push('Mało znany tytuł – prognoza mniej pewna');
  return out.slice(0, 5);
}

/* ================================================================== 6. RETROSPEKTYWY TWÓRCÓW */
function byDirector(name) { return S.cat.filter(t => (t.d || []).includes(name)); }
function nearHTML(t) {
  const c = [];
  for (const x of S.cat) {
    if (x.id === t.id || S.myRatings.has(x.id) || S.local.hidden[x.id] || tasteBlocked(x) || !recOK(x)) continue;
    const sim = simTo(t, x); if (sim < .15) continue;
    c.push([sim + ((S.preds.get(x.id) ?? 6.5) - 7) * .012 + yearBonus(x) * .01, sim, x]);
  }
  c.sort((a, b) => b[0] - a[0]);
  const mx = c[0]?.[1] || 1, res = c.slice(0, 10).map(([, sim, x]) => (x._like = Math.round(sim / mx * 100), x));
  if (!res.length) return '';
  return `<div class="d-sec"><h3>10 najbliższych – do obejrzenia</h3><p style="color:var(--tx2);margin:0 0 6px">Najbardziej podobne do „${esc(t.t)}”, których jeszcze nie widziałeś</p>
    <table class="mini">${res.map(x => `<tr class="row-link" data-id="${x.id}"><td>${esc(x.t)} <small style="color:var(--tx2)">${x.y || ''} · ${x._like}% podobne</small></td><td>dla Ciebie <b>${fmt(S.preds.get(x.id))}</b></td></tr>`).join('')}</table>
    <div class="btn-row" style="margin-top:8px"><button class="btn" data-like-from="${t.id}">≈ Pokaż więcej (40)</button></div></div>`;
}
function retroHTML(t) {
  const d = (t.d || [])[0]; if (!d) return '';
  const all = byDirector(d).filter(x => x.id !== t.id); if (!all.length) return '';
  const seen = all.filter(x => S.myRatings.has(x.id)), unseen = all.filter(x => !S.myRatings.has(x.id)).sort((a, b) => (S.preds.get(b.id) || 0) - (S.preds.get(a.id) || 0));
  const avg = seen.length ? seen.reduce((a, x) => a + S.myRatings.get(x.id).r, 0) / seen.length : null;
  return `<div class="d-sec"><h3>Więcej od: ${esc(d)}</h3><p style="color:var(--tx2);margin:0 0 6px">Widziałeś ${seen.length + (S.myRatings.has(t.id) ? 1 : 0)} z ${all.length + 1} tytułów w katalogu${avg ? ` · Twoja średnia ${fmt(avg)}` : ''}</p>
    <table class="mini">${[...unseen.slice(0, 6).map(x => `<tr class="row-link" data-id="${x.id}"><td>${esc(x.t)} <small style="color:var(--tx2)">${x.y || ''}</small></td><td>dla Ciebie <b>${fmt(S.preds.get(x.id))}</b></td></tr>`),
      ...seen.sort((a, b) => S.myRatings.get(b.id).r - S.myRatings.get(a.id).r).slice(0, 4).map(x => `<tr class="row-link" data-id="${x.id}"><td>${esc(x.t)} <small style="color:var(--tx2)">${x.y || ''}</small></td><td>Ty <b>${S.myRatings.get(x.id).r}</b></td></tr>`)].join('')}</table></div>`;
}
function retroShelf(items) {
  const dc = {};
  for (const [id, r] of S.myRatings) { const t = S.byId.get(id); for (const d of (t?.d || []).slice(0, 1)) (dc[d] = dc[d] || []).push(r.r); }
  const fav = Object.entries(dc).filter(([, a]) => a.length >= 2 && a.reduce((x, y) => x + y, 0) / a.length >= Math.max(7.5, (S.mu || 7) + .4)).map(([d]) => d);
  const set = new Set(fav);
  const res = items.filter(t => (t.d || []).some(d => set.has(d)) && (S.preds.get(t.id) || 0) >= 7);
  return { names: fav.slice(0, 4), items: res };
}

/* ================================================================== 7. KOLEKCJE */
const kwHas = (t, rx) => (t.k || []).some(k => rx.test((S.meta.keywords || {})[k] || ''));
const isH = (t, h) => feats(t).includes('h' + h);
const COLLECTIONS = [
  ['coldwar', 'Zimna wojna w kinie europejskim', t => kwHas(t, /cold war|soviet union|east germany|stasi|kgb|iron curtain|communis/i) && ['eu', 'uk', 'pl', 'east'].includes(regionOf(t))],
  ['spy', 'Szpiedzy i wywiad', t => isH(t, 'spy')],
  ['court', 'Dramaty sądowe', t => isH(t, 'law') && (t.g || []).includes(18)],
  ['truth', 'Prawdziwe historie', t => isH(t, 'truth')],
  ['war', 'Wojna oczami ludzi', t => isH(t, 'war') && !(t.g || []).includes(28)],
  ['terror', 'Terroryzm i polityka', t => isH(t, 'terror') || (isH(t, 'politics') && heaviness(t) > .2)],
  ['pl', 'Najlepsze polskie', t => (t.c || [])[0] === 'PL' && quality(t) >= 7],
  ['nordic', 'Kino skandynawskie', t => ['DK', 'SE', 'NO', 'FI', 'IS'].includes((t.c || [])[0])],
  ['it', 'Kino włoskie', t => (t.c || [])[0] === 'IT'],
  ['fr', 'Kino francuskie', t => (t.c || [])[0] === 'FR'],
  ['cz', 'Czechy i Słowacja', t => ['CZ', 'SK'].includes((t.c || [])[0])],
  ['uk', 'Brytyjskie seriale', t => typ(t) === 't' && ['GB', 'IE'].includes((t.c || [])[0])],
  ['family', 'Rodzina pod lupą', t => isH(t, 'family') && (t.g || []).includes(18) && heaviness(t) > 0],
  ['money', 'Pieniądze i władza', t => isH(t, 'money')],
  ['media', 'Dziennikarstwo i media', t => isH(t, 'media') || kwHas(t, /journalis|newspaper|reporter/i)],
  ['psyche', 'Portrety psychologiczne', t => isH(t, 'psyche') && (t.g || []).includes(18)],
  ['mini', 'Seriale na jeden sezon', t => typ(t) === 't' && (t.seasons || 0) === 1],
  ['short', 'Krótko i mocno (do 100 min)', t => typ(t) === 'm' && t.len && t.len <= 100 && heaviness(t) > .25],
  ['classic', 'Klasyka, którą warto nadrobić', t => t.y && t.y < 1985 && quality(t) >= 8],
  ['doc', 'Dokumenty, które wciągają', t => (t.g || []).includes(99) && quality(t) >= 7.5],
];
/* 12. Kolekcje z Twoich ocen 8+: połączenia kraj × gatunek i temat × region, w których najczęściej dajesz 8–10 */
function autoCollections() {
  if (S._acoll && S._acoll.n === S.myRatings.size) return S._acoll.list;
  const hi = [...S.myRatings.entries()].filter(([, r]) => r.r >= 8).map(([id]) => S.byId.get(id)).filter(Boolean);
  const all = [...S.myRatings.entries()].map(([id, r]) => [S.byId.get(id), r.r]).filter(x => x[0]);
  const c = {};
  const add = (k, name, fn) => { (c[k] = c[k] || { name, fn, n: 0 }).n++; };
  const GN = g => (genreName(g) || '').toLowerCase();
  for (const t of hi) {
    const ct = (t.c || [])[0], g = (t.g || []).find(x => x !== 18) ?? (t.g || [])[0];
    if (ct && g != null) add(`c${ct}g${g}`, `${COUNTRY[ct] || ct}: ${GN(g)}`, x => (x.c || [])[0] === ct && (x.g || []).includes(g));
    const rg = regionOf(t);
    for (const h of feats(t).filter(f => f[0] === 'h')) add(`h${h}r${rg}`, `${THEME_NAMES[h.slice(1)] || h.slice(1)} · ${REGION_NAMES[rg] || rg}`, x => feats(x).includes(h) && regionOf(x) === rg);
  }
  const list = Object.entries(c).filter(([, o]) => o.n >= 3).map(([k, o]) => {
    const mine = all.filter(([t]) => o.fn(t)), avg = mine.reduce((a, x) => a + x[1], 0) / mine.length;
    return { k, o, score: o.n / mine.length + (avg - 7) * .2, avg };
  }).filter(x => x.avg >= 7.3).sort((a, b) => b.score - a.score).slice(0, 6)
    .map(x => ['auto_' + x.k, `Twoje 8+: ${x.o.name.charAt(0).toUpperCase() + x.o.name.slice(1)}`, x.o.fn]);
  S._acoll = { n: S.myRatings.size, list };
  return list;
}
function collections() {
  if (S._coll && S._coll.n === S.preds.size + S.myRatings.size) return S._coll.list;
  const out = [];
  for (const [id, name, fn] of [...COLLECTIONS, ...autoCollections()]) {
    let all = []; try { all = S.cat.filter(fn); } catch (e) { continue; }
    const seen = all.filter(t => S.myRatings.has(t.id));
    const recs = all.filter(t => !S.myRatings.has(t.id) && !S.local.hidden[t.id] && !tasteBlocked(t) && (S.preds.get(t.id) || 0) >= 7)
      .sort((a, b) => S.preds.get(b.id) - S.preds.get(a.id));
    if (recs.length < 5) continue;
    const top = recs.slice(0, 10), score = top.reduce((a, t) => a + S.preds.get(t.id), 0) / top.length + (seen.length ? .15 * (seen.reduce((a, t) => a + S.myRatings.get(t.id).r, 0) / seen.length - (S.mu || 7)) : 0);
    out.push({ id, name, recs, seen, score });
  }
  out.sort((a, b) => b.score - a.score);
  S._coll = { n: S.preds.size + S.myRatings.size, list: out };
  return out;
}
function collCards() {
  const C = collections().slice(0, 10); if (!C.length) return '';
  return `<div class="section-h">Kolekcje dla Ciebie</div><div class="shelf colls">${C.map(c => { const t = c.recs[0]; return `<button class="coll" data-coll="${c.id}" ${t.bd || t.p ? `style="background-image:linear-gradient(transparent 30%,rgba(0,0,0,.8)),url('${IMG}w500${t.bd || t.p}')"` : ''}><b>${esc(c.name)}</b><span>${c.recs.length} dla Ciebie${c.seen.length ? ` · widziałeś ${c.seen.length}` : ''}</span></button>`; }).join('')}</div>`;
}
function openColl(id) {
  const c = collections().find(x => x.id === id); if (!c) return;
  const body = $('#sheet .sheet-body'); body.dataset.id = '';
  const avg = c.seen.length ? c.seen.reduce((a, t) => a + S.myRatings.get(t.id).r, 0) / c.seen.length : null;
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button><h2 class="sh-t">${esc(c.name)}</h2>
    <div class="note">${nTyt(c.recs.length)} z dopasowaniem 7+${c.seen.length ? ` · z tej kolekcji widziałeś ${c.seen.length}, Twoja średnia ${fmt(avg)}` : ''}</div>${list(c.recs.slice(0, 40), 'rec')}`;
  $('#sheet').hidden = false;
}

/* ================================================================== 8. PRZEWODNIK FESTIWALOWY */
const FEST = [
  ['Cannes', ['palme', 'cannes'], 'palme', 'maj'], ['Wenecja', ['lion', 'venice'], 'lion', 'sierpień–wrzesień'], ['Berlinale', ['bear', 'berlin'], 'bear', 'luty'],
  ['Oscary', ['oscar_bp', 'oscar_intl'], 'oscar_bp', 'nominacje w styczniu, gala w marcu'], ['Europejskie Nagrody Filmowe', ['efa'], 'efa', 'grudzień'],
  ['Gdynia', ['gdynia'], 'gdynia', 'wrzesień'], ['Sundance', ['sundance'], 'sundance', 'styczeń'], ['Karlowe Wary', ['kv'], 'kv', 'lipiec'], ['San Sebastián', ['sansebastian'], 'sansebastian', 'wrzesień'],
];
function openFest() {
  const y0 = new Date().getFullYear() - 1, body = $('#sheet .sheet-body'); body.dataset.id = '';
  const sec = ([name, codes, main, when]) => {
    const rows = S.cat.filter(t => t.y >= y0 && codes.some(c => (t.aw || []).includes(c) || (t.an || []).includes(c)))
      .sort((a, b) => ((b.aw || []).includes(main) - (a.aw || []).includes(main)) || ((S.preds.get(b.id) || 0) - (S.preds.get(a.id) || 0)));
    if (!rows.length) return `<div class="section-h">${name}<small>${when}</small></div><div class="note">Brak filmów z ostatnich edycji w katalogu – dojdą przy kolejnych aktualizacjach.</div>`;
    return `<div class="section-h">${name}<small>${when}</small></div><table class="mini">${rows.slice(0, 12).map(t => {
      const win = codes.filter(c => (t.aw || []).includes(c)), on = myServices().some(s => (t.pv || {})[s] && 'sfa'.includes(t.pv[s]));
      const mine = S.myRatings.get(t.id);
      return `<tr class="row-link" data-id="${t.id}"><td>${esc(t.t)} <small style="color:var(--tx2)">${t.y}</small><br><small style="color:${win.length ? '#b8860b' : 'var(--tx2)'}">${win.length ? '🏆 ' + win.map(c => AWARDS[c]).join(', ') : 'w konkursie / nominacja'}${on ? ' · ▶︎ na Twoich serwisach' : ''}</small></td><td>${mine ? `Ty <b>${mine.r}</b>` : `<b>${fmt(S.preds.get(t.id))}</b>`}</td></tr>`;
    }).join('')}</table>`;
  };
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button><h2 class="sh-t">Przewodnik festiwalowy</h2>
    <div class="note">Filmy z ostatnich edycji (od ${y0}) – laureaci na górze, potem wg dopasowania do Ciebie. Gdy pojawią się nowe nagrody i nominacje, aplikacja dołączy je sama.</div>
    ${FEST.map(sec).join('')}`;
  $('#sheet').hidden = false;
}

/* ================================================================== 11. POWIADOMIENIA */
function notifEvents() {
  const ev = [], cut14 = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10), cut21 = new Date(Date.now() - 21 * 864e5).toISOString().slice(0, 10), now = today();
  const subs = myServices(), svcName = p => ((provInfo(p) || [])[0] || 'serwis');
  for (const t of S.cat) {
    const mine = S.myRatings.get(t.id), want = S.want.has(t.id);
    if (typ(t) === 't' && t.ns && t.ns >= cut21 && t.ns <= now && ((mine && mine.r >= 7) || want)) ev.push({ k: `ns|${t.id}|${t.ns}`, d: t.ns, id: t.id, ic: '📺', txt: `Nowy sezon: ${t.t}`, sub: mine ? `oceniłeś go na ${mine.r}` : 'z listy „Chcę zobaczyć”' });
    if (want && !mine && t.rd && t.rd >= cut21 && t.rd <= now && typ(t) === 'm') ev.push({ k: `prem|${t.id}|${t.rd}`, d: t.rd, id: t.id, ic: '🎬', txt: `Premiera: ${t.t}`, sub: 'z listy „Chcę zobaczyć”' + ((t.pv && Object.keys(t.pv).length) ? ' · jest już w serwisach' : '') });
    if (want && !mine) {
      const on = subs.filter(s => (t.pv || {})[s] && 'sfa'.includes(t.pv[s]));
      const W = S.local.wantSvc = S.local.wantSvc || {}, was = W[t.id], E = S.local.wantEv = S.local.wantEv || [];
      const add = e => { if (!E.some(x => x.k === e.k)) E.push(e); };
      if (was && on.some(s => !was.includes(s))) add({ k: `want|${t.id}|${on.join(',')}`, d: now, id: t.id, ic: '▶︎', txt: `${t.t} – już do obejrzenia`, sub: 'z Twojej listy · na ' + on.filter(s => !was.includes(s)).map(svcName).join(', ') });
      if (was && was.some(s => !on.includes(s))) add({ k: `gone|${t.id}|${was.join(',')}|${now}`, d: now, id: t.id, ic: '⏏︎', txt: `${t.t} – zniknął z serwisu`, sub: 'z Twojej listy · nie ma już na ' + was.filter(s => !on.includes(s)).map(svcName).join(', ') + (on.length ? ` (zostaje na ${on.map(svcName).join(', ')})` : '') });
      if (!was) { const n = newOnServices(t, 30); if (n && on.length) add({ k: `want|${t.id}|${on.join(',')}`, d: n.d, id: t.id, ic: '▶︎', txt: `${t.t} – już do obejrzenia`, sub: 'z Twojej listy · ' + n.l }); }
      W[t.id] = on;
    }
    if (!mine && !S.local.hidden[t.id] && (S.preds.get(t.id) || 0) >= 8.3 && !tasteBlocked(t)) {
      const n = newOnServices(t, 14); if (n) ev.push({ k: `new|${t.id}|${n.d}`, d: n.d, id: t.id, ic: '✦', txt: `${t.t} – ${fmt(S.preds.get(t.id))} dla Ciebie`, sub: n.l });
    }
  }
  const cut60 = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  S.local.wantEv = (S.local.wantEv || []).filter(e => e.d >= cut60 && S.want.has(e.id) && !S.myRatings.has(e.id));
  ev.push(...S.local.wantEv);
  saveLocal();
  return ev.sort((a, b) => b.d.localeCompare(a.d)).slice(0, 40);
}
function updateBell() {
  const ev = S.notif = notifEvents(), seen = S.local.notifSeen || {}, n = ev.filter(e => !seen[e.k]).length;
  const c = $('#bellCount'); if (c) { c.hidden = !n; c.textContent = n; }
  try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch (e) { /* brak */ }
}
function openBell() {
  const ev = S.notif || [], seen = S.local.notifSeen = S.local.notifSeen || {};
  const body = $('#sheet .sheet-body'); body.dataset.id = '';
  const perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button><h2 class="sh-t">Powiadomienia</h2>
    ${ev.length ? `<div class="list">${ev.map(e => `<button class="card notif${seen[e.k] ? '' : ' unread'}" data-id="${e.id}"><div class="nic">${e.ic}</div><div class="info"><div class="ttl">${esc(e.txt)}</div><div class="sub">${esc(e.sub)} · ${dpl(e.d)}</div></div></button>`).join('')}</div>`
      : `<div class="note">Na razie nic nowego. Dam znać o: nowych sezonach seriali, które oceniłeś na 7+, tytułach z „Chcę zobaczyć”, które trafiły na Twoje serwisy albo z nich zniknęły, i nowościach z dopasowaniem 8,3+.</div>`}
    ${perm === 'default' && 'setAppBadge' in navigator ? `<div class="btn-row" style="margin-top:12px"><button class="btn" data-badge>Pokazuj liczbę na ikonie aplikacji</button></div>` : ''}
    <div class="note" style="margin-top:10px">Sprawdzam przy każdym otwarciu aplikacji (dane odświeżają się 3 razy dziennie).</div>`;
  ev.forEach(e => seen[e.k] = today());
  saveLocal(); $('#sheet').hidden = false; setTimeout(updateBell, 300);
}

/* ================================================================== 15. SYNCHRONIZACJA (prywatny Gist na Twoim koncie GitHub) */
const SYNC_KEY = 'kinoteka.sync', SYNC_FILE = 'kinoteka.json', SYNC_DESC = 'Kinoteka – synchronizacja (prywatne)';
const SYNC_SKIP = ['predlog', 'maeHist', '_ts', 'filters', 'tune', 'fwSnap', 'opened', 'notifSeen', 'wantSvc', 'seeds', 'ms'];
function syncCfg() { try { return JSON.parse(localStorage.getItem(SYNC_KEY) || 'null'); } catch (e) { return null; } }
function syncSave(c) { try { c ? localStorage.setItem(SYNC_KEY, JSON.stringify(c)) : localStorage.removeItem(SYNC_KEY); } catch (e) { /* brak */ } }
async function gh(path, opt = {}) {
  const c = syncCfg();
  let r, err;
  for (let i = 0; i < 3; i++) {   // iPhone potrafi zgubić połączenie („Load failed”) – ponów
    try { r = await fetch('https://api.github.com' + path, { ...opt, cache: 'no-store', headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', ...(opt.body ? { 'Content-Type': 'application/json' } : {}) } }); break; }
    catch (e) { err = e; await new Promise(res => setTimeout(res, 800 * (i + 1))); }
  }
  if (!r) throw new Error(navigator.onLine === false ? 'brak internetu' : 'sieć (' + (err && err.message || 'Load failed') + ')');
  if (!r.ok) throw new Error(r.status);
  return r.status === 204 ? null : r.json();
}
function syncPayload() { const o = {}; for (const [k, v] of Object.entries(S.local)) if (!SYNC_SKIP.includes(k)) o[k] = v; return o; }
let syncBusy = false, syncT;
async function syncNow(silent) {
  const c = syncCfg(); if (!c || !c.token || syncBusy) return;
  syncBusy = true; syncDot('busy');
  try {
    if (!c.gist) {
      const list = await gh('/gists?per_page=100'); const g = list.find(x => x.description === SYNC_DESC && x.files[SYNC_FILE]);
      c.gist = g ? g.id : (await gh('/gists', { method: 'POST', body: JSON.stringify({ description: SYNC_DESC, public: false, files: { [SYNC_FILE]: { content: JSON.stringify(syncPayload()) } } }) })).id;
      syncSave(c);
    }
    const g = await gh('/gists/' + c.gist), f = g.files[SYNC_FILE];
    let remote = {}; try { remote = JSON.parse(f.truncated ? await (await fetch(f.raw_url)).text() : f.content || '{}'); } catch (e) { remote = {}; }
    const before = JSON.stringify([S.local.ratings, S.local.want, S.local.hidden, S.local.taste]);
    Object.assign(S.local, mergeLocal(S.local, remote));
    const after = JSON.stringify([S.local.ratings, S.local.want, S.local.hidden, S.local.taste]);
    const out = JSON.stringify(syncPayload()), files = {};
    if (out !== JSON.stringify(remote)) files[SYNC_FILE] = { content: out };
    // 20. cotygodniowa kopia w tym samym prywatnym schowku (trzymam 4 ostatnie)
    if (!c.bak || (Date.now() - Date.parse(c.bak)) / 864e5 >= 7) {
      const name = 'kopia-' + today() + '.json'; files[name] = { content: out };
      const old = Object.keys(g.files || {}).filter(n => /^kopia-\d{4}-\d{2}-\d{2}\.json$/.test(n) && n !== name).sort();
      for (const n of old.slice(0, Math.max(0, old.length - 3))) files[n] = null;
      c.bakPending = today();
    }
    if (Object.keys(files).length) await gh('/gists/' + c.gist, { method: 'PATCH', body: JSON.stringify({ files }) });
    if (c.bakPending) { c.bak = c.bakPending; delete c.bakPending; }
    c.last = new Date().toISOString(); c.err = null; syncSave(c);
    persistLocal();
    if (before !== after) { for (const t of S.cat) t._rh = null; mergeRatings(); rebuildSoon(); render(); }
  } catch (e) {
    c.err = String(e.message || e); syncSave(c);
    if (!silent) alert(c.err === '401' ? 'Token nie działa – wklej nowy.' : 'Synchronizacja nie powiodła się (' + c.err + '). Spróbuję ponownie później.');
  } finally { syncBusy = false; syncDot(); }
}
/* 16. kropka przy „Fryderyk’s Choice”: zielona = zsynchronizowane, pomarańczowa = w toku, czerwona = błąd, szara = wyłączona */
function syncDot(state) {
  const c = syncCfg(); state = state || (!c ? 'off' : c.err ? 'err' : 'ok');
  document.body.dataset.sync = state;
}
function syncSoon() { if (!syncCfg()) return; clearTimeout(syncT); syncT = setTimeout(() => { syncT = null; syncNow(true); }, 1500); }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && syncT) { clearTimeout(syncT); syncT = null; syncNow(true); } else if (document.visibilityState === 'visible' && syncCfg()?.err) syncNow(true); });
window.addEventListener('online', () => { if (syncCfg()?.err) syncNow(true); });
function syncHTML() {
  const c = syncCfg();
  return `<div class="section-h">Synchronizacja między urządzeniami</div>
  ${c ? `<div class="note">✓ Włączona${c.last ? ` · ostatnio ${new Date(c.last).toLocaleString('pl-PL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}${c.err ? ` · <span class="bad">błąd ${esc(c.err)}</span>` : ''}. Oceny, listy, odrzucenia i reguły gustu są zapisywane w prywatnym schowku (Gist) na Twoim koncie GitHub i łączone na każdym urządzeniu, gdzie wkleisz ten sam klucz.</div>
    <div class="btn-row"><button class="btn gold" data-sync="now">Synchronizuj teraz</button><button class="btn" data-sync="off">Wyłącz na tym urządzeniu</button></div>`
  : `<div class="note">Dzięki temu oceny z aplikacji na iPhonie, w Safari i na komputerze będą zawsze takie same. Dane trafiają do prywatnego schowka na Twoim koncie GitHub – nikt poza Tobą go nie widzi.</div>
    <ol class="steps"><li>Otwórz <a href="https://github.com/settings/tokens/new?scopes=gist&description=Kinoteka%20sync" target="_blank" rel="noopener">GitHub → nowy klucz</a> (zaloguj się jako fbojdo). Zaznaczone jest tylko „gist”. Ustaw „Expiration”: No expiration i kliknij „Generate token”.</li>
    <li>Skopiuj klucz (zaczyna się od ghp_) i wklej poniżej. Zrób to raz na każdym urządzeniu i w Safari.</li></ol>
    <input id="syncTok" class="search" type="password" placeholder="Wklej klucz ghp_…" autocomplete="off">
    <div class="btn-row" style="margin-top:8px"><button class="btn gold" data-sync="on">Włącz synchronizację</button></div>`}`;
}

/* ================================================================== 18. TWÓJ ROK W KINIE */
/* 19. Podsumowanie roku w stylu „Wrapped”: karty z najważniejszymi liczbami i możliwością udostępnienia */
function wrappedHTML(R, Y) {
  if (R.length < 5) return '';
  const mean = a => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const cnt = fn => { const c = {}; R.forEach(x => fn(x).forEach(k => k && (c[k] = c[k] || []).push(x.r))); return Object.entries(c).filter(([, v]) => v.length >= 2).sort((a, b) => b[1].length - a[1].length || mean(b[1]) - mean(a[1])); };
  const act = cnt(x => (x.t.a || []).slice(0, 3))[0], th = cnt(x => feats(x.t).filter(f => f[0] === 'h').map(f => f.slice(1)))[0];
  const no1 = R.slice().sort((a, b) => b.r - a.r || (b.r - (quality(b.t) || b.r)) - (a.r - (quality(a.t) || a.r)))[0];
  const eps = R.filter(x => typ(x.t) === 't').reduce((a, x) => a + Math.min(80, (x.t.len || 45) * 8), 0), hrs = Math.round((R.filter(x => typ(x.t) === 'm').reduce((a, x) => a + (x.t.len || 110), 0) + eps) / 60);
  const above = R.filter(x => quality(x.t) && x.r > quality(x.t) + .5).length, below = R.filter(x => quality(x.t) && x.r < quality(x.t) - .5).length;
  const days = [...new Set(R.map(x => x.d))].sort(); let best = 1, cur = 1;
  for (let i = 1; i < days.length; i++) { cur = (Date.parse(days[i]) - Date.parse(days[i - 1])) / 864e5 === 1 ? cur + 1 : 1; best = Math.max(best, cur); }
  const reg = cnt(x => [regionOf(x.t)])[0], P = profileData(), arch = P ? archetype(P) : null;
  const card = (ic, big, small, bg) => `<div class="wr-card" style="background:${bg}"><i>${ic}</i><b>${big}</b><span>${small}</span></div>`;
  const cards = [
    no1 && card('👑', esc(no1.t.t), `Twój numer 1 roku · ocena ${no1.r}`, 'linear-gradient(135deg,#ff375f,#bf5af2)'),
    card('⏱', `ok. ${hrs} h`, 'przed ekranem (filmy + szacunek dla seriali)', 'linear-gradient(135deg,#0a84ff,#5e5ce6)'),
    act && card('🎭', esc(act[0]), `aktor roku · ${nTyt(act[1].length)}, śr. ${fmt(mean(act[1]))}`, 'linear-gradient(135deg,#ff9f0a,#ff375f)'),
    th && card('🧭', esc(THEME_NAMES[th[0]] || th[0]), `temat roku · ${nTyt(th[1].length)}`, 'linear-gradient(135deg,#30d158,#0a84ff)'),
    reg && card('🌍', esc(REGION_NAMES[reg[0]] || reg[0]), `najczęściej · ${Math.round(reg[1].length / R.length * 100)}% seansów`, 'linear-gradient(135deg,#64d2ff,#30d158)'),
    card('⚖︎', `${above} ↑ · ${below} ↓`, 'tyle razy oceniłeś wyraźnie wyżej / niżej niż portale', 'linear-gradient(135deg,#5e5ce6,#bf5af2)'),
    best >= 2 && card('🔥', `${best} dni`, 'najdłuższa seria dzień po dniu', 'linear-gradient(135deg,#ff453a,#ff9f0a)'),
    arch && arch[0] && card('✦', esc(arch[0][0]), 'Twój typ widza', 'linear-gradient(135deg,#1c1c1e,#48484a)'),
  ].filter(Boolean);
  S._wrapTxt = `Mój ${Y} w kinie (Kinoteka): ${R.length} tytułów, ok. ${hrs} h.${no1 ? ` Nr 1: ${no1.t.t} (${no1.r}/10).` : ''}${act ? ` Aktor roku: ${act[0]}.` : ''}${th ? ` Temat roku: ${THEME_NAMES[th[0]] || th[0]}.` : ''}`;
  return `<div class="wr-row">${cards.join('')}</div><div style="margin:6px 0 0"><button class="linkbtn" data-wrapshare>↗︎ Udostępnij podsumowanie</button></div>`;
}
function yearHTML() {
  const all = [...S.myRatings.entries()].map(([id, r]) => ({ t: S.byId.get(id), r: r.r, d: r.date || '' })).filter(x => x.t && x.d > '2001');
  const years = [...new Set(all.map(x => x.d.slice(0, 4)))].sort().reverse();
  if (!years.length) return '<div class="empty">Brak ocen z datami.</div>';
  const Y = S.yearSel && years.includes(S.yearSel) ? S.yearSel : (years[1] && all.filter(x => x.d.startsWith(years[0])).length < 10 ? years[1] : years[0]);
  const R = all.filter(x => x.d.startsWith(Y)), P = all.filter(x => x.d.startsWith(String(+Y - 1)));
  const mean = a => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const films = R.filter(x => typ(x.t) === 'm'), series = R.length - films.length;
  const hours = Math.round(films.reduce((a, x) => a + (x.t.len || 0), 0) / 60);
  const best = R.slice().sort((a, b) => b.r - a.r || (quality(b.t) || 0) - (quality(a.t) || 0)).slice(0, 5);
  const top = (fn) => { const c = {}; R.forEach(x => fn(x).forEach(k => k && (c[k] = c[k] || []).push(x.r))); return Object.entries(c).sort((a, b) => b[1].length - a[1].length || mean(b[1]) - mean(a[1]))[0]; };
  const dir = top(x => (x.t.d || []).slice(0, 1)), gen = top(x => (x.t.g || []).map(String)), ctr = top(x => (x.t.c || []).slice(0, 1));
  const cr = R.filter(x => quality(x.t)).map(x => ({ ...x, diff: x.r - quality(x.t) })).sort((a, b) => b.diff - a.diff);
  const months = Array.from({ length: 12 }, (_, i) => R.filter(x => +x.d.slice(5, 7) === i + 1).length), mx = Math.max(1, ...months);
  const oldest = R.filter(x => x.t.y).sort((a, b) => a.t.y - b.t.y)[0];
  const tile = (v, l) => `<div class="st-tile"><b>${v}</b><span>${l}</span></div>`;
  const delta = P.length ? ` (${R.length >= P.length ? '+' : '−'}${Math.abs(R.length - P.length)} vs ${+Y - 1})` : '';
  return `<div class="f-chips" style="margin:0 0 12px">${years.slice(0, 8).map(y => `<button class="chip${y === Y ? ' on' : ''}" data-year="${y}">${y}</button>`).join('')}</div>
  <div class="yr-hero"><span>Twój ${Y} w kinie</span><b>${R.length}</b><em>ocenionych tytułów${delta}</em></div>
  <div class="st-tiles">${tile(films.length, 'filmów')}${tile(series, 'seriali')}${tile(hours + ' h', 'filmów na ekranie')}${tile(fmt(mean(R.map(x => x.r)), 2), 'średnia ocena' + (P.length ? ` (${fmt(mean(P.map(x => x.r)))} rok wcześniej)` : ''))}${tile(Math.round(R.filter(x => x.r >= 9).length / Math.max(1, R.length) * 100) + '%', 'ocen 9–10')}${tile(oldest ? oldest.t.y : '–', 'najstarszy film')}</div>
  ${wrappedHTML(R, Y)}
  <div class="section-h">Twoja piątka roku</div>${list(best.map(x => x.t), 'mine')}
  <div class="section-h">Najczęściej</div><table class="mini">
    ${dir ? `<tr><td>Reżyser</td><td><b>${esc(dir[0])}</b></td><td>${dir[1].length}× · śr. ${fmt(mean(dir[1]))}</td></tr>` : ''}
    ${gen ? `<tr><td>Gatunek</td><td><b>${esc(genreName(gen[0]))}</b></td><td>${gen[1].length}× · śr. ${fmt(mean(gen[1]))}</td></tr>` : ''}
    ${ctr ? `<tr><td>Kraj</td><td><b>${esc(COUNTRY[ctr[0]] || ctr[0])}</b></td><td>${ctr[1].length}× · śr. ${fmt(mean(ctr[1]))}</td></tr>` : ''}</table>
  ${cr.length ? `<div class="section-h">Zaskoczenie i rozczarowanie roku</div><table class="mini">
    <tr class="row-link" data-id="${cr[0].t.id}"><td>▲ ${esc(cr[0].t.t)}</td><td>portale ${fmt(quality(cr[0].t))}</td><td class="good">Ty ${cr[0].r}</td></tr>
    <tr class="row-link" data-id="${cr.at(-1).t.id}"><td>▼ ${esc(cr.at(-1).t.t)}</td><td>portale ${fmt(quality(cr.at(-1).t))}</td><td class="bad">Ty ${cr.at(-1).r}</td></tr></table>` : ''}
  <div class="section-h">Miesiąc po miesiącu</div>
  <div class="sdist">${months.map((n, i) => `<div title="${n}"><span class="dn">${n || ''}</span><i style="height:${n ? Math.max(3, n / mx * 100) : 0}%"></i><b>${'SLMKMCLSWPLG'[i]}</b></div>`).join('')}</div>
  <div class="note" style="margin-top:8px">Według daty wystawienia oceny (Filmweb + aplikacja). Godziny liczone tylko dla filmów.</div>`;
}

/* ================================================================== NOWE CECHY MODELU */
const KWN = k => ((S.meta.keywords || {})[k] || '');
const RX_SLOW = /meditative|contemplative|slow burn|introspective|reflective|melanchol|somber|wistful|detached|thoughtful|minimalis|quiet|gentle|serene|intimate|philosophical/i;
const RX_FAST = /intense|exciting|frantic|suspenseful|thrill|chase|tense|aggressive|energetic|exhilarat|action hero|shootout|race against time/i;
const RX_CHAMBER = /chamber piece|single location|based on play|conversation|dialogue|dinner party|one night|real time/i;
const SEQ_KW = new Set([9663, 9714, 9675, 161184, 15285]);   // sequel, remake, prequel, reboot, spin-off
function critVocab() {   // 8. słownik Twoich krytyków: motywy filmów, które cenią ponad swoją średnią
  if (S._cv) return S._cv;
  const sum = {}, cnt = {};
  for (const t of S.cat) { const d = critSignal(t); if (d == null) continue; for (const k of t.k || []) { sum[k] = (sum[k] || 0) + d; cnt[k] = (cnt[k] || 0) + 1; } }
  const cv = {}; for (const k in sum) if (cnt[k] >= 3) cv[k] = sum[k] / (cnt[k] + 5);
  return (S._cv = cv);
}
function colFirst() {
  if (S._colFirst) return S._colFirst;
  const f = {}; for (const t of S.cat) if (t.col && t.y) f[t.col] = Math.min(f[t.col] || 9999, t.y);
  return (S._colFirst = f);
}
function prevPart(t) {   // 6. jak oceniałeś wcześniejsze części tej serii (ponad ocenę widzów)
  if (!t.col || !t.y) return null;
  const d = [];
  for (const [id, r] of S.myRatings) { const x = S.byId.get(id); if (x && x.id !== t.id && x.col === t.col && x.y < t.y && quality(x)) d.push(r.r - quality(x)); }
  return d.length ? d.reduce((a, b) => a + b, 0) / d.length : null;
}
const isSequel = t => (t.k || []).some(k => SEQ_KW.has(k)) || (t.col && t.y && colFirst()[t.col] < t.y);
function tempo(t) { let s = 0, f = 0, c = 0; for (const k of t.k || []) { const n = KWN(k); if (RX_SLOW.test(n)) s++; if (RX_FAST.test(n)) f++; if (RX_CHAMBER.test(n)) c++; } return [Math.tanh(f - s), Math.min(1, c)]; }
function extraDense(t) {
  const cv = critVocab(); let vs = 0, vn = 0; for (const k of t.k || []) if (cv[k] != null) { vs += cv[k]; vn++; }
  const [tp, ch] = tempo(t), pp = prevPart(t), pc = t.pc;
  return [
    t.fsd != null ? (t.fsd - 1.75) / .35 : 0,          // 5. polaryzacja ocen
    t.f9 != null ? (t.f9 - .18) / .1 : 0,             // 5. udział ocen 9–10
    isSequel(t) ? 1 : 0,                               // 6. sequel / remake / kolejna część
    pp != null ? pp : 0,                               // 6. Twoje oceny poprzednich części
    pc ? (pc[0] - .35) / .15 : 0, pc ? (pc[1] - .35) / .15 : 0, pc ? pc[2] / .1 : 0,   // 4. plakat: jasność, nasycenie, ciepło
    tp, ch,                                            // 3. tempo i kameralność
    vn ? vs / Math.sqrt(vn) : 0,                       // 8. słownik Twoich krytyków
    ...contentDense(t), ...twinDense(t), ...tvDense(t),
  ];
}
/* 3. treść: wektory znaczeń opisów (pipeline) – [knn ocen podobnych treściowo, bliżej 9–10 niż ≤6, jest?] + 8 osi treści */
function contentDense(t) {
  const A = S.audit || {}, M = A.em ?? S.emMode ?? 'all';
  if (A.noEm || M === 'none') return Array(11).fill(0);
  const e = t.em, v = M === 'all' ? t.ev || [] : [];
  if (M === 'knn') return [e ? e[0] : 0, 0, e ? 1 : 0, ...Array(8).fill(0)];
  return [e ? e[0] : 0, e ? (e[1] - e[2]) * 5 : 0, e ? 1 : 0, ...Array.from({ length: 8 }, (_, i) => (v[i] || 0) / 100)];
}
/* 2. bliźniacy: widzowie (MovieLens) najbardziej zgodni z Tobą – ich ocena tytułu i pewność */
function twinDense(t) { if (t.tw == null || S.audit?.noTw) return [0, 0]; const c = Math.min(1, (t.twn || 0) / 15); return [t.tw * c, c]; }
/* 8. seriale: forma sezonów (IMDb/TMDB per sezon), liczba sezonów, zakończony */
function tvDense(t) {
  if (typ(t) !== 't' || S.audit?.noTv) return [0, 0, 0, 0];
  const ss = (t.ss || []).filter(x => x > 0), n = t.seasons || ss.length || 1;
  const trend = ss.length >= 2 ? Math.max(-2, Math.min(2, (ss.at(-1) - ss[0]) / 1.5)) : 0;
  const best = ss.length ? (Math.max(...ss) - 7.8) / .8 : 0;
  return [trend, best, /^(Ended|Canceled)$/.test(t.status || '') ? 1 : 0, Math.log2(n) / 2 - .5];
}
/* 2. Skala z epoki: ocena wyrażona tak, jak oceniasz dziś (średnia i rozrzut z okresu oceny → obecne) */
function eraNormalize(out) {
  const g = {}; for (const s of out) { const y = s.date && s.date > '2001' ? s.date.slice(0, 4) : 'old'; (g[y] = g[y] || []).push(s); }
  const st = a => { const m = a.reduce((x, s) => x + s.r, 0) / a.length; return [m, Math.sqrt(a.reduce((x, s) => x + (s.r - m) ** 2, 0) / a.length) || 1]; };
  const [M, SD] = st(out), years = Object.keys(g).filter(y => y !== 'old').sort();
  const recent = years.slice(-3).flatMap(y => g[y]), [Mr, SDr] = recent.length >= 25 ? st(recent) : [M, SD];
  return out.map(s => {
    const y = s.date && s.date > '2001' ? s.date.slice(0, 4) : 'old', a = g[y], n = a.length, [m, sd] = st(a);
    const mm = (n * m + 15 * M) / (n + 15), ss = (n * sd + 15 * SD) / (n + 15);
    return { ...s, r: Math.max(1, Math.min(10, Mr + SDr * (s.r - mm) / ss)) };
  });
}
/* 1. Gradient boosting: płytkie drzewa uczą się połączeń cech (np. „dramat + Europa + krótki”) na resztach regresji */
function gbdtFit(X, y, W, rounds = 50, lr = .08, depth = 3, minW = 5) {
  const n = X.length, d = X[0].length, F = new Float64Array(n), trees = [];
  const TH = []; for (let j = 0; j < d; j++) { const v = X.map(x => x[j]).sort((a, b) => a - b), t = new Set(); for (let q = 1; q < 8; q++) t.add(v[Math.floor(q * n / 8)]); TH.push([...t]); }
  const build = (idx, dep) => {
    let sw = 0, sr = 0; for (const i of idx) { sw += W[i]; sr += W[i] * (y[i] - F[i]); }
    const leaf = { v: sr / (sw + 3) };
    if (dep === 0 || sw < 2 * minW) return leaf;
    let best = null;
    for (let j = 0; j < d; j++) for (const th of TH[j]) {
      let lw = 0, lr_ = 0; for (const i of idx) if (X[i][j] <= th) { lw += W[i]; lr_ += W[i] * (y[i] - F[i]); }
      const rw = sw - lw, rr = sr - lr_; if (lw < minW || rw < minW) continue;
      const gain = lr_ * lr_ / lw + rr * rr / rw - sr * sr / sw;
      if (!best || gain > best[0]) best = [gain, j, th];
    }
    if (!best || best[0] <= 1e-6) return leaf;
    const [, j, th] = best, L = idx.filter(i => X[i][j] <= th), Rr = idx.filter(i => X[i][j] > th);
    return { j, th, l: build(L, dep - 1), r: build(Rr, dep - 1) };
  };
  const pred = (tr, x) => { while (tr.v === undefined) tr = x[tr.j] <= tr.th ? tr.l : tr.r; return tr.v; };
  const all = [...Array(n).keys()];
  for (let r = 0; r < rounds; r++) { const tr = build(all, depth); trees.push(tr); for (let i = 0; i < n; i++) F[i] += lr * pred(tr, X[i]); }
  return x => { let s = 0; for (const tr of trees) s += pred(tr, x); return lr * s; };
}
/* 10. Suwaki – Twoja bieżąca kontrola nad rankingiem */
const SLIDERS = [['era', 'Epoka', 'klasyka', 'nowości'], ['pop', 'Popularność', 'nisze', 'hity'], ['mood', 'Nastrój', 'lżejsze', 'poważniejsze'], ['risk', 'Ryzyko', 'bezpieczne', 'odważne']];
function sliderAdj(t, SL) {
  let a = 0;
  if (SL.era) a += .3 * SL.era * Math.max(-2, Math.min(1.5, t.y ? (t.y - 2000) / 20 : 0));
  if (SL.pop) a += .25 * SL.pop * Math.max(-2, Math.min(2, Math.log10(1 + (t.iv || (t.tv || 0) * 20)) - 4.5));
  if (SL.mood) a += .35 * SL.mood * heaviness(t);
  return a;
}
function slSummary() {
  const SL = S.local.sl || {}, on = SLIDERS.filter(([k]) => SL[k]).map(([k, , l, r]) => SL[k] > 0 ? r : l);
  return on.length ? 'Teraz: więcej – ' + on.join(', ') : 'Epoka, popularność, nastrój, ryzyko – przesuwasz ranking od razu';
}
function openSliders() {
  const SL = S.local.sl || {}, body = $('#sheet .sheet-body'); body.dataset.id = '';
  const tn = S.local.tune || {};
  body.innerHTML = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button><h2 class="sh-t">Dostosuj propozycje</h2>
    <div class="note">Przesuwasz kolejność rekomendacji – prognoza „dla Ciebie” się nie zmienia, zmienia się to, co trafia na górę.</div>
    ${SLIDERS.map(([k, l, a, b]) => `<div class="f-group"><h3>${l}</h3><div class="slrow"><span>${a}</span><input type="range" min="-2" max="2" step="1" value="${SL[k] || 0}" data-sl="${k}"><span>${b}</span></div></div>`).join('')}
    <button class="linkbtn" data-slreset>Przywróć neutralne</button>
    <div class="section-h">Jak działa teraz model</div>
    <div class="note">Dobrane na Twoich ocenach: ${tn.gb ? `drzewa decyzyjne (siła ${tn.gb})` : 'model liniowy (drzewa nie poprawiły trafności)'} · ${tn.norm ? 'oceny przeliczane na Twoją obecną skalę' : 'oceny w surowej skali'} · starsze oceny tracą wagę po ok. ${tn.half || 4} latach.${tn.mae2 ? ` Średni błąd w walidacji: ±${fmt(tn.mae2, 2)}.` : ''}</div>`;
  $('#sheet').hidden = false;
}

/* ================================================================== DNA ARCYDZIEŁ – co wynika z Twoich ocen 9–10
   Warstwy: 1) skala i zgoda z widzami, 2) wyróżniki cech (lift z wygładzaniem i test z),
   3) profil liczbowy (efekt Cohena: 9–10 vs reszta i vs 8), 4) rodziny arcydzieł (k-medoidy na podobieństwie),
   5) synergie cech, 6) model „szansy na 9–10” – regresja logistyczna, walidacja 5-krotna (AUC),
   cechy liczone bez przecieku (leave-one-out / tylko z części uczącej).                                  */
const DNA_TOP = 9, DNA_M = 4;
const dnaQ = t => { const q = [t.fr, t.ir].filter(Boolean); return q.length ? q.reduce((a, b) => a + b, 0) / q.length : null; };
const DENSE_NAMES = ['ocena IMDb', 'ocena Filmwebu', 'krytycy ponad widzów', 'popularność', 'rok produkcji', 'serial', 'długość', 'nagrody', 'widzowie o podobnym guście (MovieLens)', 'pewność MovieLens',
  'Rotten Tomatoes ponad IMDb', 'Metacritic ponad IMDb', 'ciężar tematu', 'Twoi krytycy z Filmwebu', 'średnia Twoich krytyków', 'polaryzacja ocen widzów', 'udział ocen 9–10 na Filmwebie', 'kolejna część serii',
  'Twoje oceny poprzednich części', 'jasność plakatu', 'nasycenie plakatu', 'ciepło plakatu', 'tempo', 'kameralność', 'słownik Twoich krytyków', 'treść: oceny podobnych opisów', 'treść: bliżej Twoich 9–10 niż ≤6', 'treść znana', 'oś treści 1', 'oś treści 2', 'oś treści 3', 'oś treści 4', 'oś treści 5', 'oś treści 6', 'oś treści 7', 'oś treści 8', 'Twoi bliźniacy (MovieLens)', 'pewność bliźniaków', 'serial: forma kolejnych sezonów', 'serial: najlepszy sezon', 'serial zakończony', 'liczba sezonów', 'wyróżniki Twoich arcydzieł', 'podobieństwo do Twoich 9–10'];
function dnaLabel(f) {
  const k = f[0], v = f.slice(1);
  if (k === 'p') return fwGenre(v) ? fwGenre(v).toLowerCase() : null;
  if (k === 'g') return (genreName(v) || '').toLowerCase() || null;
  if (k === 'h') return THEME_NAMES[v] || v;
  if (k === 'r') return REGION_NAMES[v] || v;
  if (k === 'c') return COUNTRY[v] || v;
  if (k === 'd') return v + ' (reż.)';
  if (k === 'w') return v + ' (scen.)';
  if (k === 'a') return v;
  if (k === 'k') return KWN(v) ? '„' + KWN(v) + '”' : null;
  if (k === 'l') return 'język ' + v;
  if (k === 'y') return v + '–' + (+v + 9);
  return null;
}
function dnaCounts(R, yk = 'top') { const n = new Map(); for (const s of R) for (const f of feats(s.t)) { const x = n.get(f) || [0, 0]; x[0]++; if (s[yk]) x[1]++; n.set(f, x); } return n; }
function dnaLsc(t, C, base, self, yk = 'top') {   // suma wygładzonych log-liftów cech tytułu (self → bez własnego wkładu)
  let s = 0, c = 0;
  for (const f of feats(t)) {
    const x = C.get(f); if (!x) continue;
    const nf = x[0] - (self ? 1 : 0), kf = x[1] - (self && self[yk] ? 1 : 0); if (nf < 2) continue;
    s += Math.log((kf + base * DNA_M) / (nf + DNA_M) / base) * Math.min(1, nf / 6); c++;
  }
  return c ? s / Math.sqrt(c) : 0;
}
function dnaKnn(t, TOPS, LOWS, selfId) {
  const top5 = arr => { const v = []; for (const a of arr) if (a.id !== selfId) v.push(simTo(a, t)); v.sort((x, y) => y - x); const k = v.slice(0, 5); return k.length ? k.reduce((x, y) => x + y, 0) / k.length : 0; };
  return top5(TOPS) - top5(LOWS);
}
function logitFit(X, y, lam = 1, it = 250) {
  const d = X[0].length, n = X.length, mu = Array(d).fill(0), sd = Array(d).fill(0);
  for (const x of X) for (let j = 0; j < d; j++) mu[j] += x[j] / n;
  for (const x of X) for (let j = 0; j < d; j++) sd[j] += (x[j] - mu[j]) ** 2 / n;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  const cl = v => v > 3 ? 3 : v < -3 ? -3 : v, Z = X.map(x => x.map((v, j) => cl((v - mu[j]) / sd[j])));
  const w = Array(d).fill(0); const pb = y.reduce((a, b) => a + b, 0) / n; let b = Math.log(pb / (1 - pb));
  for (let k = 0; k < it; k++) {
    const g = Array(d).fill(0); let gb = 0;
    for (let i = 0; i < n; i++) { const e = 1 / (1 + Math.exp(-(dot(w, Z[i]) + b))) - y[i]; gb += e; for (let j = 0; j < d; j++) g[j] += e * Z[i][j]; }
    for (let j = 0; j < d; j++) w[j] -= .5 * (g[j] / n + lam * w[j] / n);
    b -= .5 * gb / n;
  }
  const lg = x => b + x.reduce((s, v, j) => s + w[j] * cl((v - mu[j]) / sd[j]), 0);
  return { w, b, mu, sd, lg, p: x => 1 / (1 + Math.exp(-lg(x))) };
}
function auc(sc, y) {
  const idx = sc.map((s, i) => i).sort((a, b) => sc[a] - sc[b]); let rk = 0, np = 0;
  idx.forEach((i, r) => { if (y[i]) { rk += r + 1; np++; } });
  const nn = y.length - np; return np && nn ? (rk - np * (np + 1) / 2) / (np * nn) : .5;
}

function dnaData() {
  if (S._dna && S._dna.model === S.model && S._dna.n === S.myRatings.size) return S._dna.v;
  const v = dnaCompute(); S._dna = { model: S.model, n: S.myRatings.size, v }; return v;
}
function dnaCompute() {
  const R = [];
  for (const [id, r] of S.myRatings) { const t = S.byId.get(id); if (t) R.push({ t, id, r: r.r, date: r.date, top: r.r >= DNA_TOP }); }
  const T = R.filter(s => s.top); if (T.length < 8 || R.length < 40) return null;
  const base = T.length / R.length, rest = R.filter(s => !s.top);
  const out = { R, T, base, n10: T.filter(s => s.r === 10).length };

  /* 1. skala i zgoda z widzami */
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  out.qTop = avg(T.map(s => dnaQ(s.t)).filter(Boolean)); out.qRest = avg(rest.map(s => dnaQ(s.t)).filter(Boolean));
  out.disc = T.filter(s => dnaQ(s.t) && dnaQ(s.t) < 7.2).sort((a, b) => dnaQ(a.t) - dnaQ(b.t));
  out.canon = T.filter(s => dnaQ(s.t) >= 8).length;
  out.own = T.filter(s => dnaQ(s.t)).sort((a, b) => (b.r - dnaQ(b.t)) - (a.r - dnaQ(a.t))).slice(0, 6);
  const byT = k => { const a = R.filter(s => typ(s.t) === k); return [a.length, a.filter(s => s.top).length]; };
  out.films = byT('m'); out.series = byT('t');
  const yr = {}; for (const s of R) { const y = (s.date || '').slice(0, 4); if (y > '2001') { (yr[y] = yr[y] || [0, 0])[0]++; if (s.top) yr[y][1]++; } }
  out.years = Object.entries(yr).filter(([, x]) => x[0] >= 15).sort();

  /* 2. wyróżniki i pułapki */
  const C = dnaCounts(R), feat = [];
  for (const [f, [nf, kf]] of C) {
    if (f[0] === 'l' || !dnaLabel(f)) continue;
    const p = (kf + base * DNA_M) / (nf + DNA_M), z = (kf - nf * base) / Math.sqrt(nf * base * (1 - base));
    feat.push({ f, nf, kf, p, lift: p / base, z });
  }
  const seen = new Set(), sig = x => R.filter(s => s.top && feats(s.t).includes(x.f)).map(s => s.id).join();
  const uniq = x => { const s = x.nf + ':' + sig(x); if (seen.has(s)) return false; seen.add(s); return true; };
  out.pos = feat.filter(x => 'gphrcy'.includes(x.f[0]) && x.kf >= 3 && x.z > 1 && x.lift > 1.3).sort((a, b) => b.z - a.z).filter(uniq).slice(0, 10);
  out.who = feat.filter(x => 'dw'.includes(x.f[0]) && x.kf >= 2 && x.z > 1 && x.lift > 1.3).sort((a, b) => b.kf - a.kf || b.z - a.z).filter(uniq).slice(0, 10);
  out.neg = feat.filter(x => x.nf >= 8 && 'gphrcdy'.includes(x.f[0]) && x.kf <= x.nf * base * .45).sort((a, b) => a.z - b.z).slice(0, 6);

  /* 5. synergie */
  const P = out.pos.slice(0, 12).concat(feat.filter(x => 'gphrcy'.includes(x.f[0]) && x.nf >= 10 && x.kf >= 3 && x.lift >= 1).sort((a, b) => b.lift - a.lift).slice(0, 12));
  const PU = [...new Map(P.map(x => [x.f, x])).values()], FS = R.map(s => new Set(feats(s.t)));
  out.syn = [];
  for (let i = 0; i < PU.length; i++) for (let j = i + 1; j < PU.length; j++) {
    const a = PU[i], b = PU[j]; if (a.f[0] === b.f[0] && 'ry'.includes(a.f[0])) continue;
    if ((a.f[0] === 'c' && b.f[0] === 'r') || (a.f[0] === 'r' && b.f[0] === 'c')) continue;
    let n = 0, k = 0; R.forEach((s, ix) => { if (FS[ix].has(a.f) && FS[ix].has(b.f)) { n++; if (s.top) k++; } });
    if (k < 3) continue;
    const p = (k + base * DNA_M) / (n + DNA_M);
    if (p > 1.2 * Math.max(a.p, b.p)) out.syn.push({ a, b, n, k, p });
  }
  out.syn.sort((x, y) => y.p - x.p); out.syn = out.syn.slice(0, 5);

  /* 3. profil liczbowy */
  const ATTR = [
    ['dłuższe', 'krótsze', t => t.len, v => Math.round(v) + ' min'],
    ['nowsze', 'starsze', t => t.y, v => String(Math.round(v))],
    ['popularniejsze', 'mniej znane', t => (t.iv || t.tv * 20) ? Math.log10(1 + (t.iv || t.tv * 20)) : null, v => kfmt(Math.round(10 ** v)) + ' głosów'],
    ['wyżej oceniane przez widzów', 'niżej oceniane przez widzów', dnaQ, v => fmt(v)],
    ['bardziej cenione przez krytyków niż widzów', 'bardziej cenione przez widzów niż krytyków', t => { const c = zq(t, 'rt') ?? zq(t, 'mc'), i = zq(t, 'ir'); return c != null && i != null ? c - i : null; }, v => (v > 0 ? '+' : '') + fmt(v, 1) + ' σ'],
    ['poważniejsze', 'lżejsze', heaviness, v => fmt(v, 2)],
    ['wolniejsze, refleksyjne', 'szybsze, dynamiczne', t => -tempo(t)[0], v => fmt(v, 2)],
    ['dzielące widzów', 'oceniane zgodnie', t => t.fsd, v => fmt(v, 2)],
    ['częściej z 9–10 od widzów Filmwebu', 'rzadziej z 9–10 od widzów Filmwebu', t => t.f9, v => Math.round(v * 100) + '%'],
    ['częściej nagradzane', 'rzadziej nagradzane', t => (t.aw || []).length ? 1 : 0, v => Math.round(v * 100) + '%'],
    ['z ciemniejszymi, chłodniejszymi plakatami', 'z jaśniejszymi plakatami', t => t.pc ? -t.pc[0] : null, v => fmt(-v, 2)],
  ];
  const stat = (A, fn) => { const a = A.map(s => fn(s.t)).filter(x => x != null && isFinite(x)); const m = avg(a); return a.length >= 4 ? [m, Math.sqrt(avg(a.map(x => (x - m) ** 2))), a.length] : null; };
  const eight = R.filter(s => s.r === 8);
  out.attr = ATTR.map(([up, dn, fn, fmtv]) => {
    const a = stat(T, fn), b = stat(rest, fn), c = stat(eight, fn); if (!a || !b) return null;
    const sp = Math.sqrt((a[1] ** 2 + b[1] ** 2) / 2) || 1, d = (a[0] - b[0]) / sp, d8 = c ? (a[0] - c[0]) / (Math.sqrt((a[1] ** 2 + c[1] ** 2) / 2) || 1) : 0;
    return { up, dn, d, d8, top: fmtv(a[0]), rest: fmtv(b[0]), eight: c ? fmtv(c[0]) : '–' };
  }).filter(Boolean);

  /* 4. rodziny arcydzieł (k-medoidy) */
  const n = T.length, Sm = T.map(a => T.map(b => a === b ? 1 : simTo(a.t, b.t)));
  const K = Math.max(2, Math.min(6, Math.round(n / 9)));
  const dens = Sm.map(r => r.reduce((x, y) => x + y, 0));
  let med = [dens.indexOf(Math.max(...dens))];
  while (med.length < K) { let bi = -1, bv = -1; for (let i = 0; i < n; i++) { if (med.includes(i)) continue; const v = (1 - Math.max(...med.map(m => Sm[i][m]))) * dens[i]; if (v > bv) { bv = v; bi = i; } } med.push(bi); }
  let asg = [];
  for (let it = 0; it < 12; it++) {
    asg = Sm.map(r => { let b = 0; med.forEach((m, k) => { if (r[m] > r[med[b]]) b = k; }); return b; });
    const nm = med.map((m, k) => { const mem = asg.map((a, i) => a === k ? i : -1).filter(i => i >= 0); let b = m, bv = -1; for (const i of mem) { const v = mem.reduce((s, j) => s + Sm[i][j], 0); if (v > bv) { bv = v; b = i; } } return b; });
    if (nm.join() === med.join()) break; med = nm;
  }
  const fAll = f => (C.get(f)?.[0] || 0) / R.length;
  out.fam = med.map((m, k) => {
    const mem = T.filter((s, i) => asg[i] === k).sort((a, b) => b.r - a.r || (dnaQ(b.t) || 0) - (dnaQ(a.t) || 0));
    const cnt = {}; for (const s of mem) for (const f of feats(s.t)) if ('gphrcdy'.includes(f[0])) cnt[f] = (cnt[f] || 0) + 1;
    const used = new Set(), lab = Object.entries(cnt).filter(([, c]) => c >= Math.max(2, mem.length * .4))
      .map(([f, c]) => [f, (c / mem.length) * Math.log((c / mem.length + .02) / (fAll(f) + .02)) * (f[0] === 'y' ? .5 : 1)]).sort((a, b) => b[1] - a[1])
      .filter(([f]) => { const g = 'ghp'.includes(f[0]) ? 'gh' : 'rc'.includes(f[0]) ? 'rc' : f[0]; if (used.has(g) && g !== 'gh') return false; used.add(g); return !!dnaLabel(f); }).slice(0, 3).map(([f]) => dnaLabel(f));
    const ya = avg(mem.map(s => s.t.y).filter(Boolean)), la = avg(mem.map(s => s.t.len).filter(Boolean)), hv = avg(mem.map(s => heaviness(s.t)));
    return { id: k, mem, name: lab.length ? lab.join(' · ') : 'Osobne strzały', sub: [ya ? 'średnio ' + Math.round(ya) : null, la ? Math.round(la) + ' min' : null, hv > .35 ? 'ciężkie' : hv < -.1 ? 'lżejsze' : 'pośrodku'].filter(Boolean).join(' · ') };
  }).filter(f => f.mem.length >= 2).sort((a, b) => b.mem.length - a.mem.length);
  out.solo = T.filter((s, i) => !out.fam.some(f => f.mem.includes(s)));

  /* 6. modele: szansa na 9–10 i ryzyko rozczarowania (6 lub niżej) – walidacja 5-krotna, kalibracja osobno dla filmów i seriali */
  for (const s of R) s.low = s.r <= 6;
  const TOPS = T.map(s => s.t);
  const MT = binModel(R, 'top', s => s.r <= 6), ML = binModel(R, 'low', s => s.r >= 8);
  out.auc = MT.auc; out.lam = MT.lam; out.prec = MT.prec; out.cal = MT.calInfo;
  out.riskAuc = ML.auc; out.riskPrec = ML.prec; out.riskBase = R.filter(s => s.low).length / R.length;
  out.weights = MT.w.map((w, j) => [DENSE_NAMES[j] || 'cecha ' + j, w]).filter(([n]) => n).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 8);
  out.riskWeights = ML.w.map((w, j) => [DENSE_NAMES[j] || 'cecha ' + j, w]).filter(([n]) => n).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 6);

  /* 1. wspólna prognoza: zwykły model + szansa na 9–10 + ryzyko, wagi z walidacji na Twoich ocenach */
  const p0 = basePredOOF(R), lg = p => Math.log(Math.max(.01, Math.min(.99, p)) / (1 - Math.max(.01, Math.min(.99, p))));
  const X = R.map((s, i) => [1, p0[i], lg(MT.oof[i]), lg(ML.oof[i])]), yv = R.map(s => s.r);
  const ols = (Xs, ys) => {   // regresja z lekką regularyzacją (bez wyvazu wolnego)
    const d = Xs[0].length, A = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => i === j && i ? 2 : 0)), b = Array(d).fill(0);
    Xs.forEach((x, k) => { for (let i = 0; i < d; i++) { b[i] += x[i] * ys[k]; for (let j = 0; j < d; j++) A[i][j] += x[i] * x[j]; } });
    for (let i = 0; i < d; i++) { let p = i; for (let r = i + 1; r < d; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
      for (let r = 0; r < d; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c < d; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; } }
    return b.map((v, i) => v / A[i][i]);
  };
  let e0 = 0, e1 = 0; const ord = R.map((_, i) => i).sort((a, b) => (a * 7919 % 101) - (b * 7919 % 101));
  for (let fo = 0; fo < 5; fo++) {
    const te = ord.filter((_, i) => i % 5 === fo), ts = new Set(te), tr = R.map((_, i) => i).filter(i => !ts.has(i));
    const W = ols(tr.map(i => X[i]), tr.map(i => yv[i]));
    for (const i of te) { e0 += Math.abs(p0[i] - yv[i]); e1 += Math.abs(Math.max(1, Math.min(10, X[i].reduce((s, v, j) => s + v * W[j], 0))) - yv[i]); }
  }
  out.mae0 = e0 / R.length; out.mae1 = e1 / R.length;
  out.blend = out.mae1 < out.mae0 - .01 ? ols(X, yv) : null;
  out.R = R; out.p0 = p0; out.oofTop = MT.oof; out.oofRisk = ML.oof; out.Xb = X;

  /* kandydaci i przeliczenie prognoz */
  out.prob = new Map(); out.risk = new Map();
  const P0 = S.pred0 || S.preds;
  const scorePool = S.cat.filter(t => !S.myRatings.has(t.id) && !S.local.hidden[t.id] && (P0.get(t.id) ?? 0) >= 6.3);
  for (const t of scorePool) {
    const p = MT.p(t), r = ML.p(t); out.prob.set(t.id, p); out.risk.set(t.id, r);
    if (out.blend) { const b = out.blend, base = P0.get(t.id), v = b[0] + b[1] * base + b[2] * lg(p) + b[3] * lg(r); t._blend = Math.max(1, Math.min(10, base + Math.max(-1.2, Math.min(1.2, v - base)))); }
    else t._blend = null;
  }
  const NOG = new Set([10766, 10762, 10763, 10764, 10767, 10770]);   // telenowele, dla dzieci, news, reality, talk-show, film TV
  const pool = scorePool.filter(t => !tasteBlocked(t) && recOK(t) && (P0.get(t.id) ?? 0) >= 7 && !(t.g || []).some(g => NOG.has(g)) && (dnaQ(t) ?? 7) >= 6.8 && (t.iv || t.tv * 20 || 0) >= 2000);
  const famOf = new Map();
  for (const t of pool) {
    let bf = null, bs = 0; for (const f of out.fam) { const s = f.mem.map(m => simTo(m.t, t)).sort((a, b) => b - a).slice(0, 3); const v = s.reduce((a, b) => a + b, 0) / s.length; if (v > bs) { bs = v; bf = f; } }
    famOf.set(t.id, [bf, bs]);
  }
  const why = t => {
    const [f, s] = famOf.get(t.id) || [], hits = [...out.who, ...out.pos].filter(x => feats(t).includes(x.f)).slice(0, 2).map(x => dnaLabel(x.f));
    const near = TOPS.map(a => [simTo(a, t), a]).sort((a, b) => b[0] - a[0]).slice(0, 2).map(([, a]) => `${a.t} (${S.myRatings.get(a.id).r})`);
    return [`Szansa na 9–10: ${Math.round(out.prob.get(t.id) * 100)}% · ryzyko rozczarowania ${Math.round(out.risk.get(t.id) * 100)}%`, f && s > .14 ? 'rodzina: ' + f.name : null, hits.length ? 'ma: ' + hits.join(', ') : 'blisko: ' + near.join(', ')].filter(Boolean).join(' · ');
  };
  out.cand = pool.map(t => [out.prob.get(t.id) * (1 - .25 * famPenalty(t)) - .25 * out.risk.get(t.id) + .02 * ((P0.get(t.id) || 7) - 7) + .12 * yearBonus(t), t]).sort((a, b) => b[0] - a[0]).slice(0, 120).map(([, t]) => (t._dnaWhy = why(t), t));
  /* rodziny: każda ma własny profil cech (co w niej występuje częściej niż w Twoich ocenach) + podobieństwo do jej tytułów;
     propozycje rozdzielane po kolei między rodziny, tak żeby każda dostała co najmniej 12 */
  const famPool = scorePool.filter(t => !tasteBlocked(t) && recOK(t) && (P0.get(t.id) ?? 0) >= 6.8 && !(t.g || []).some(g => NOG.has(g)) && (dnaQ(t) ?? 7) >= 6.6 && (t.iv || t.tv * 20 || 0) >= 1500);
  const ranked = out.fam.map(f => {
    const cnt = {}; for (const m of f.mem) for (const x of feats(m.t)) cnt[x] = (cnt[x] || 0) + 1;
    const prof = {}; for (const [x, c] of Object.entries(cnt)) if (c >= 2 && x[0] !== 'l') prof[x] = Math.log((c / f.mem.length + .05) / ((C.get(x)?.[0] || 0) / R.length + .05));
    f.prof = prof;
    return famPool.map(t => {
      const sims = f.mem.map(m => simTo(m.t, t)).sort((a, b) => b - a).slice(0, 3), aff = sims.reduce((a, b) => a + b, 0) / sims.length;
      let ps = 0, pc = 0; for (const x of feats(t)) if (prof[x] != null) { ps += prof[x]; pc++; }
      const pr = pc ? ps / Math.sqrt(pc + 2) : -.5;
      return [aff * 6 + pr * 1.2 + (out.prob.get(t.id) || 0) * 3 - (out.risk.get(t.id) || 0) * 2 + ((P0.get(t.id) || 7) - 7) * .35, t, aff];
    }).sort((a, b) => b[0] - a[0]);
  });
  const usedC = new Set(), ptr = out.fam.map(() => 0);
  out.fam.forEach(f => { f.recs = []; });
  for (let round = 0; round < 12; round++) out.fam.forEach((f, k) => {
    const L = ranked[k]; while (ptr[k] < L.length && usedC.has(L[ptr[k]][1].id)) ptr[k]++;
    if (ptr[k] < L.length) { const t = L[ptr[k]][1]; usedC.add(t.id); f.recs.push(t); if (!famOf.has(t.id) || famOf.get(t.id)[0] !== f) famOf.set(t.id, [f, L[ptr[k]][2]]); t._dnaWhy = why(t); }
  });
  out.cand.forEach(t => { t._dnaWhy = why(t); });
  out.near = t => TOPS.map(a => [simTo(a, t), a]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, a]) => `${a.t} (${S.myRatings.get(a.id).r})`);
  return out;
}

/* Model binarny (np. „9–10” albo „6 lub niżej”): cechy liczbowe + wyróżniki + podobieństwo, regresja logistyczna,
   walidacja 5-krotna, dobór regularyzacji i kalibracja Platta osobno dla filmów i seriali (3.) */
function binModel(R, yk, negF) {
  const y = R.map(s => s[yk] ? 1 : 0), n = R.length;
  const mk = tr => { const Ct = dnaCounts(tr, yk), bt = Math.max(.01, tr.filter(s => s[yk]).length / tr.length), PT = tr.filter(s => s[yk]).map(s => s.t), NT = tr.filter(negF).map(s => s.t);
    return (t, self) => [...dense(t), dnaLsc(t, Ct, bt, self, yk), dnaKnn(t, PT, NT, self ? t.id : null)]; };
  const order = R.map((_, i) => i).sort((a, b) => (a * 7919 % 101) - (b * 7919 % 101)), folds = [];
  for (let fo = 0; fo < 5; fo++) {
    const te = order.filter((_, i) => i % 5 === fo), ts = new Set(te), tr = R.filter((_, i) => !ts.has(i)), rowt = mk(tr);
    folds.push({ te, X: tr.map(s => rowt(s.t, s)), y: tr.map(s => s[yk] ? 1 : 0), Xt: te.map(i => rowt(R[i].t, null)) });
  }
  let best = null;
  for (const lam of [6, 20, 60]) {
    const lgs = Array(n).fill(0);
    for (const F of folds) { const Mf = logitFit(F.X, F.y, lam); F.te.forEach((i, k) => { lgs[i] = Mf.lg(F.Xt[k]); }); }
    const a = auc(lgs, y); if (!best || a > best.auc) best = { lam, auc: a, lgs };
  }
  const fitCal = idx => { let ca = 1, cb = 0; for (let k = 0; k < 400; k++) { let ga = 0, gb = 0; for (const i of idx) { const e = 1 / (1 + Math.exp(-(ca * best.lgs[i] + cb))) - y[i]; ga += e * best.lgs[i]; gb += e; } ca -= .3 * ga / idx.length; cb -= .3 * gb / idx.length; } return [ca, cb]; };
  const all = R.map((_, i) => i), calG = fitCal(all), cal = {}, calInfo = {};
  for (const ty of ['m', 't']) {
    const idx = all.filter(i => typ(R[i].t) === ty), np = idx.filter(i => y[i]).length;
    cal[ty] = idx.length >= 40 && np >= 5 ? fitCal(idx) : calG;
    calInfo[ty] = { n: idx.length, pos: np, own: cal[ty] !== calG };
  }
  const calP = (l, t) => { const [a, b] = cal[typ(t)] || calG; return 1 / (1 + Math.exp(-(a * l + b))); };
  const oof = best.lgs.map((l, i) => calP(l, R[i].t));
  const dec = oof.map((p, i) => [p, y[i]]).sort((a, b) => b[0] - a[0]).slice(0, Math.ceil(n / 10));
  const rowF = mk(R), M0 = logitFit(R.map(s => rowF(s.t, s)), y, best.lam);
  return { auc: best.auc, lam: best.lam, prec: dec.reduce((s, x) => s + x[1], 0) / dec.length, w: M0.w, oof, calInfo, p: t => calP(M0.lg(rowF(t, null)), t) };
}
/* Prognozy zwykłego modelu dla Twoich ocen, liczone bez nich samych (5 części) – potrzebne do uczciwego łączenia modeli */
function basePredOOF(R) {
  const key = S.model && S._oofKey === S.model ? S._oof : null; if (key) return R.map(s => key.get(s.id) ?? S.preds.get(s.id) ?? 7);
  const real = trainingSamples(), mu = S.mu || 7, weak = weakSamples(mu), out = new Map();
  const ord = real.map((_, i) => i).sort((a, b) => (a * 7919 % 101) - (b * 7919 % 101));
  for (let fo = 0; fo < 5; fo++) {
    const te = new Set(ord.filter((_, i) => i % 5 === fo)), m = train([...real.filter((_, i) => !te.has(i)), ...weak]);
    real.forEach((s, i) => { if (!te.has(i)) return; let p = m.predict(s.t).p; const q = quality(s.t); if (q) p = Math.min(p, q + 2.6); if (S.ruleK) p = adjP(s.t, p); out.set(s.id, p); });
  }
  S._oof = out; S._oofKey = S.model;
  return R.map(s => out.get(s.id) ?? S.preds.get(s.id) ?? 7);
}

function dnaBar(d) { const w = Math.min(100, Math.abs(d) / 1.2 * 100); return `<span class="dbar"><i class="${d < 0 ? 'neg' : ''}" style="width:${w}%"></i></span>`; }
function openDna(tab) {
  S.dnaTab = tab || S.dnaTab || 'cand';
  const D = dnaData(), body = $('#sheet .sheet-body'); body.dataset.id = '';
  const head = `<div class="grab"></div><button class="x" data-close aria-label="Zamknij">✕</button><h2 class="sh-t">DNA Twoich arcydzieł</h2>`;
  if (!D) { body.innerHTML = head + `<div class="note">Potrzebuję co najmniej 8 ocen 9–10 i 40 ocen w katalogu.</div>`; $('#sheet').hidden = false; return; }
  const pct = x => Math.round(x * 100) + '%', ch = s => `<button class="chip" data-id="${s.t.id}">${esc(s.t.t)} <small>${s.r}</small></button>`;
  const tabs = [['cand', 'Kandydaci'], ['fam', 'Rodziny'], ['feat', 'Wyróżniki'], ['num', 'Liczby'], ['how', 'Model']];
  let h = head + `<div class="dna-hero"><div><b>${D.T.length}</b><span>ocen 9–10</span></div><div><b>${pct(D.base)}</b><span>wszystkich ocen</span></div><div><b>${D.fam.length}</b><span>rodzin</span></div><div><b>${fmt(D.auc, 2)}</b><span>AUC modelu</span></div></div>
    <div class="seg seg5" style="margin:14px 0 6px">${tabs.map(([k, l]) => `<button data-dna="${k}" class="${S.dnaTab === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const tb = S.dnaTab;
  if (tb === 'cand') {
    h += `<div class="note">Tytuły, które według modelu wytrenowanego wyłącznie na Twoich 9–10 mają największą szansę dostać od Ciebie 9 albo 10. Model liczy osobno od zwykłej prognozy, więc to inna lista niż „Dla Ciebie”. Średnio ${pct(D.base)} Twoich ocen to 9–10 – u pierwszych na liście szansa sięga ${D.cand[0] ? pct(D.prob.get(D.cand[0].id)) : '–'}.</div>`
      + `<button class="quick" data-quick style="margin:4px 0 12px"><i>⚡︎</i><div><b>Doprecyzuj DNA</b><span>10 pytań o tytuły, przy których model waha się między 8 a 10</span></div></button>` + list(D.cand.slice(0, 30), 'dna');
  } else if (tb === 'fam') {
    h += `<div class="note">Twoje 9–10 pogrupowane według podobieństwa (gatunek, tematy, twórcy, kraj, epoka, ton). Każda rodzina to inny „rodzaj zachwytu” – pod nią tytuły, które do niej pasują, a których nie znasz.</div>`;
    for (const f of D.fam) h += `<div class="dna-fam"><div class="section-h" style="margin-top:22px">${esc(f.name)}<small>${nTyt(f.mem.length)}</small></div><div class="note" style="margin:0 0 8px">${esc(f.sub)}</div>
      <div class="f-chips wrap">${f.mem.slice(0, 10).map(ch).join('')}</div>${f.recs.length ? `<div class="d-sub">Dla tej rodziny · ${f.recs.length}</div>${list(f.recs, 'dna')}` : ''}</div>`;
    if (D.solo.length) h += `<div class="section-h" style="margin-top:22px">Osobne strzały<small>${D.solo.length}</small></div><div class="note" style="margin:0 0 8px">Zachwyty, które nie pasują do żadnej rodziny – tu model ma najmniej podpowiedzi.</div><div class="f-chips wrap">${D.solo.map(ch).join('')}</div>`;
  } else if (tb === 'feat') {
    h += `<div class="section-h">Co podnosi szansę na 9–10</div><div class="note">Cechy, które w Twoich 9–10 występują wyraźnie częściej niż w pozostałych ocenach (wygładzone, z testem istotności – pojedyncze przypadki nie liczą się).</div>
      <div class="dna-tbl">${D.pos.map(x => `<div><span>${esc(dnaLabel(x.f))}</span><em>${x.kf} z ${x.nf} Twoich ocen to 9–10 · ${pct(x.kf / x.nf)}</em><b>×${fmt(x.lift, 1)}</b></div>`).join('')}</div>`;
    if (D.who.length) h += `<div class="section-h">Twórcy Twoich arcydzieł</div><div class="note">Reżyserzy i scenarzyści, u których 9–10 zdarza się Ci najczęściej.</div>
      <div class="dna-tbl">${D.who.map(x => `<div><span>${esc(dnaLabel(x.f))}</span><em>${x.kf} z ${x.nf} · ${pct(x.kf / x.nf)}</em><b>×${fmt(x.lift, 1)}</b></div>`).join('')}</div>`;
    if (D.syn.length) h += `<div class="section-h">Synergie</div><div class="note">Połączenia, które razem działają mocniej niż każda cecha osobno.</div>
      <div class="dna-tbl">${D.syn.map(s => `<div><span>${esc(dnaLabel(s.a.f))} + ${esc(dnaLabel(s.b.f))}</span><em>osobno ${pct(s.a.kf / s.a.nf)} / ${pct(s.b.kf / s.b.nf)} → razem ${s.k} z ${s.n}</em><b>${pct(s.k / s.n)}</b></div>`).join('')}</div>`;
    if (D.neg.length) h += `<div class="section-h">Pułapki</div><div class="note">Oglądasz tego sporo, ale prawie nigdy nie dajesz 9–10 – takie tytuły bywają „dobre, ale nie wybitne”.</div>
      <div class="dna-tbl neg">${D.neg.map(x => `<div><span>${esc(dnaLabel(x.f))}</span><em>${x.kf} z ${x.nf} ocen</em><b>${pct(x.kf / x.nf)}</b></div>`).join('')}</div>`;
  } else if (tb === 'num') {
    const A = D.attr.filter(a => Math.abs(a.d) >= .15).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    h += `<div class="section-h">Twoje 9–10 na tle reszty</div><div class="note">Różnica w odchyleniach standardowych (efekt Cohena): pasek pokazuje siłę, kolor – kierunek.</div>
      <div class="dna-num">${A.map(a => `<div><b>${esc(a.d > 0 ? a.up : a.dn)}</b>${dnaBar(a.d)}<span>9–10: ${esc(a.top)} · reszta: ${esc(a.rest)}</span></div>`).join('') || '<div class="note">Brak wyraźnych różnic.</div>'}</div>`;
    const E = D.attr.filter(a => Math.abs(a.d8) >= .2).sort((a, b) => Math.abs(b.d8) - Math.abs(a.d8)).slice(0, 4);
    h += `<div class="section-h">Co odróżnia 10 od 8</div><div class="note">Najcieńsza granica: czym Twoje 9–10 różnią się od filmów, które oceniłeś na 8.</div>
      <div class="dna-num">${E.map(a => `<div><b>${esc(a.d8 > 0 ? a.up : a.dn)}</b>${dnaBar(a.d8)}<span>9–10: ${esc(a.top)} · ósemki: ${esc(a.eight)}</span></div>`).join('') || '<div class="note">9–10 i 8 wyglądają w liczbach podobnie – granicę wyznaczają twórcy i tematy (zakładka Wyróżniki).</div>'}</div>`;
    h += `<div class="section-h">Ty a widzowie</div><div class="note">Średnia ocena widzów (Filmweb/IMDb) dla Twoich 9–10: <b>${fmt(D.qTop)}</b>, dla pozostałych: <b>${fmt(D.qRest)}</b>. ${D.canon} z ${D.T.length} to uznany kanon (8+ u widzów).
      Filmy: ${D.films[1]} z ${D.films[0]} (${pct(D.films[1] / Math.max(1, D.films[0]))}) · seriale: ${D.series[1]} z ${D.series[0]} (${pct(D.series[1] / Math.max(1, D.series[0]))}).</div>`;
    if (D.own.length) h += `<div class="d-sub">Najbardziej „Twoje” – najwyżej ponad ocenę widzów</div><div class="f-chips wrap">${D.own.map(ch).join('')}</div>`;
    if (D.disc.length) h += `<div class="d-sub">Odkrycia – kochasz, widzowie poniżej 7,2</div><div class="f-chips wrap">${D.disc.map(ch).join('')}</div>`;
    if (D.years.length > 1) h += `<div class="d-sub">Udział 9–10 w kolejnych latach oceniania</div><div class="dna-tbl">${D.years.map(([y, x]) => `<div><span>${y}</span><em>${x[1]} z ${x[0]}</em><b>${pct(x[1] / x[0])}</b></div>`).join('')}</div>`;
  } else {
    h += `<div class="section-h">Jak to policzono</div><div class="note">Sześć warstw: zgoda z widzami → wyróżniki cech (lift z wygładzaniem i testem istotności) → profil liczbowy (efekt Cohena) → rodziny (k-medoidy na podobieństwie tytułów) → synergie par cech → model szansy na 9–10 (regresja logistyczna na ${DENSE_NAMES.length} sygnałach, w tym podobieństwie do Twoich arcydzieł i wyróżnikach liczonych bez przecieku).</div>
      <div class="section-h">Trafność</div><div class="note">Walidacja 5-krotna na Twoich ocenach: AUC <b>${fmt(D.auc, 2)}</b> (0,5 = losowo, 1 = idealnie). W 10% tytułów, które model ocenił najwyżej, <b>${pct(D.prec)}</b> to faktycznie Twoje 9–10 – średnio jest ich ${pct(D.base)}, czyli ${fmt(D.prec / D.base, 1)}× częściej. Szanse są skalibrowane na Twoich ocenach: gdy model pokazuje 30%, to mniej więcej co trzeci taki tytuł dostawał od Ciebie 9–10.${D.auc < .62 ? ' Sygnał jest na razie słaby – więcej ocen 9–10 i 1–6 go wzmocni.' : ''}</div>
      <div class="section-h">Ryzyko rozczarowania</div><div class="note">Drugi model, uczony na Twoich ocenach 6 i niższych (${Math.round(D.riskBase * 100)}% ocen). Trafność AUC <b>${fmt(D.riskAuc, 2)}</b>. Tytuły z ryzykiem powyżej 22% nie trafiają do „Pewniaków”.</div>
      <div class="section-h">Filmy i seriale osobno</div><div class="note">Szanse są kalibrowane osobno: filmy – ${D.cal.m.n} ocen, w tym ${D.cal.m.pos} na 9–10${D.cal.m.own ? '' : ' (za mało – wspólna kalibracja)'}; seriale – ${D.cal.t.n} ocen, w tym ${D.cal.t.pos} na 9–10${D.cal.t.own ? '' : ' (za mało – wspólna kalibracja)'}.</div>
      <div class="section-h">Wspólna prognoza „dla Ciebie”</div><div class="note">Zwykła prognoza, szansa na 9–10 i ryzyko łączone w jedną ocenę z wagami dobranymi na Twoich ocenach. Średni błąd: sam model <b>±${fmt(D.mae0, 2)}</b>, po połączeniu <b>±${fmt(D.mae1, 2)}</b> – ${D.blend ? '<b>połączenie włączone</b> (zmienia prognozę najwyżej o 1,2 pkt)' : 'połączenie nie poprawia trafności, więc jest wyłączone'}.</div>
      ${layersHTML()}
      <div class="section-h">Najsilniejsze sygnały arcydzieła</div><div class="dna-num">${D.weights.map(([n, w]) => `<div><b>${esc(n)}</b>${dnaBar(w * 1.5)}<span>${w > 0 ? 'zwiększa' : 'zmniejsza'} szansę na 9–10</span></div>`).join('')}</div>
      <div class="section-h">Najsilniejsze sygnały rozczarowania</div><div class="dna-num">${D.riskWeights.map(([n, w]) => `<div><b>${esc(n)}</b>${dnaBar(-w * 1.5)}<span>${w > 0 ? 'zwiększa' : 'zmniejsza'} ryzyko oceny 6 lub niżej</span></div>`).join('')}</div>`;
  }
  body.innerHTML = h; $('#sheet').hidden = false;
}
function dnaShelf() {
  const ok = S._dna && S._dna.model === S.model && S._dna.n === S.myRatings.size;
  if (!ok) return '<div id="dnaShelf"></div>';
  const D = S._dna.v; if (!D || !D.cand.length) return '<div id="dnaShelf"></div>';
  // kandydaci: najpierw 40 z najwyższą szansą na 9–10, z nich 12 najwyżej po uwzględnieniu świeżości
  let docs = 0; const c = byPred(D.cand.filter(t => recOK(t) && ((t.y || 0) >= 2000 || S.want.has(t.id)) && !S.myRatings.has(t.id) && !S.local.hidden[t.id]).slice(0, 40))
    .filter(t => !(t.g || []).includes(99) || ++docs <= 3);
  if (!c.length) return '<div id="dnaShelf"></div>';
  return `<div id="dnaShelf">${shelf('Kandydaci na Twoją 10', c.slice(0, 12), '<button class="linkbtn" data-dna="cand">analiza ›</button>')}</div>`;
}

/* ================================================================== 4. SZYBKIE AKCJE NA KARTACH */
function cardAction(btn) {
  const box = btn.closest('.cact'), id = box.dataset.cid, t = S.byId.get(id), act = btn.dataset.ca, wrap = box.closest('.cw');
  if (!t) return;
  const done = msg => { wrap.innerHTML = `<div class="cdone">${msg} <button class="linkbtn row-link" data-id="${t.id}">${esc(t.t)} ›</button></div>`; };
  if (act === 'rate') { box.innerHTML = `<span class="cq">Twoja ocena:</span>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<button data-ca="r${n}" class="rn">${n}</button>`).join('')}<button data-ca="back" class="rn">✕</button>`; return; }
  if (act === 'back') { box.outerHTML = cardActs(t, ''); return; }
  if (act[0] === 'r' && /^r\d+$/.test(act)) { const r = +act.slice(1); logSrc(box, id, true); setRating(id, r); done(`Oceniono na ${r} – model przeliczy się w tle.`); return; }
  if (act === 'later') {
    const on = !S.want.has(id); S.local.want[id] = on; if (!on) delete S.local.want[id];
    saveLocal(); mergeRatings();
    if (!on && box.closest('[data-src="want"]')) { done('Usunięto z listy.'); return; }
    btn.textContent = on ? '★ Na liście' : '+ Później'; return;
  }
  if (act === 'no') { box.innerHTML = `<span class="cq">Dlaczego?</span>${REASONS.filter(([k]) => k !== 'seen').map(([k, l]) => `<button data-ca="x${k}" class="rn wide">${l}</button>`).join('')}<button data-ca="back" class="rn">✕</button>`; return; }
  if (act[0] === 'x') { S.local.hidden[id] = 1; (S.local.rejects = S.local.rejects || {})[id] = act.slice(1); saveLocal(); done('Ukryto – model uwzględni powód.'); clearTimeout(S._rbT); S._rbT = setTimeout(() => { buildModel(); afterAction(); }, 1200); }
}
/* 12. gesty na kartach: przesuń w prawo → ocena, w lewo → „nie dla mnie” */
(() => {
  let sx = 0, sy = 0, cw = null;
  document.addEventListener('touchstart', e => { const w = e.target.closest('.cw'); cw = w; if (!w) return; const p = e.touches[0]; sx = p.clientX; sy = p.clientY; }, { passive: true });
  document.addEventListener('touchmove', e => { if (!cw) return; const p = e.touches[0], dx = p.clientX - sx, dy = p.clientY - sy; if (Math.abs(dy) > 30) { cw.style.transform = ''; cw = null; return; } if (Math.abs(dx) > 12) cw.style.transform = `translateX(${Math.max(-90, Math.min(90, dx * .6))}px)`; }, { passive: true });
  document.addEventListener('touchend', e => {
    if (!cw) return; const w = cw; cw = null; const p = e.changedTouches[0], dx = p.clientX - sx, dy = p.clientY - sy;
    w.style.transition = 'transform .2s'; w.style.transform = ''; setTimeout(() => { w.style.transition = ''; }, 220);
    if (Math.abs(dx) < 80 || Math.abs(dy) > 40) return;
    const b = w.querySelector(`.cact [data-ca="${dx > 0 ? 'rate' : 'no'}"]`); if (b) { cardAction(b); S._swiped = Date.now(); }
  }, { passive: true });
})();
function afterAction() { if ($('#sheet').hidden) { const y = window.scrollY; render(); window.scrollTo(0, y); } }

/* ================================================================== 8. TRAFNOŚĆ PÓŁEK – skąd wybierasz tytuły i jak je potem oceniasz */
const SRC_NAMES = { rec: 'Wszystkie rekomendacje', dna: 'DNA arcydzieł', want: 'Chcę zobaczyć', newsvc: 'Nowe na serwisach', crit: 'Moi krytycy', like: 'Więcej takich jak', hero: 'Na dziś dla Ciebie', coll: 'Kolekcje', pick: 'Nie wiem, co obejrzeć', browse: 'Katalog' };
function logSrc(el, id, rated) {
  id = id || el.dataset.id; if (!id || S.myRatings.has(id) && !rated) return;
  const src = el.classList && el.classList.contains('hero') ? 'hero' : (el.closest && el.closest('[data-src]')?.dataset.src) || (S.tab === 'browse' ? 'browse' : '');
  if (!src) return;
  const L = S.local.srcLog = S.local.srcLog || {};
  if (!L[id] || rated) L[id] = [src, today(), Math.round((S.preds.get(id) || 0) * 10) / 10];
  saveLocal();
}
function srcStats() {
  const L = S.local.srcLog || {}, g = {};
  for (const [id, [src, d, p]] of Object.entries(L)) {
    const r = S.myRatings.get(id); if (!r || (r.date && r.date < d)) continue;
    const x = g[src] = g[src] || { n: 0, sum: 0, top: 0, err: 0 }; x.n++; x.sum += r.r; if (r.r >= 9) x.top++; if (p) x.err += r.r - p;
  }
  return Object.entries(g).map(([k, x]) => ({ k, name: SRC_NAMES[k] || k, n: x.n, avg: x.sum / x.n, top: x.top / x.n, bias: x.err / x.n })).sort((a, b) => b.avg - a.avg);
}
function srcHTML() {
  const st = srcStats();
  return `<div class="section-h">Skąd biorą się Twoje najlepsze seanse</div><div class="note">Zapamiętuję, z której półki lub listy otworzyłeś tytuł, i sprawdzam, jak go potem oceniłeś. Półki z najlepszym wynikiem (min. 3 oceny) same przesuwają się wyżej na stronie głównej.</div>`
    + (st.length ? `<table class="mini">${st.map(x => `<tr><td>${esc(x.name)}<br><small style="color:var(--tx2)">${x.n} ${x.n === 1 ? 'ocena' : 'ocen'} · 9–10: ${Math.round(x.top * 100)}%</small></td><td>średnio <b>${fmt(x.avg)}</b></td><td class="${x.bias >= 0 ? 'good' : 'bad'}">${x.bias >= 0 ? '+' : ''}${fmt(x.bias, 1)} vs prognoza</td></tr>`).join('')}</table>` : `<div class="note">Na razie brak danych – pojawią się, gdy ocenisz tytuły otwarte z półek.</div>`);
}
function shelfOrder(html) {   // przestawia bloki półek według średniej oceny tytułów z nich wybranych
  const st = Object.fromEntries(srcStats().filter(x => x.n >= 3).map(x => [x.k, x.avg]));
  if (!Object.keys(st).length) return html;
  const parts = html.split(/(?=<div class="shelf-blk")/), head = parts.shift(), blocks = parts.map((p, i) => { const k = (p.match(/data-shelfk="([^"]*)"/) || [])[1]; const end = p.indexOf('</div></div>') + 12; return { k, html: p.slice(0, end), tail: p.slice(end), i }; });
  const tails = blocks.map(b => b.tail).join('');
  const mean = Object.values(st).reduce((a, b) => a + b, 0) / Object.values(st).length;
  blocks.sort((a, b) => ((st[b.k] ?? mean) - (st[a.k] ?? mean)) || a.i - b.i);
  return head + blocks.map(b => b.html).join('') + tails;
}
