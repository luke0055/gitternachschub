// GitterNachschub – Bestellvorschläge aus Xentral für IBS (Absatz, Lager, Einkaufspreise, offene Bestellungen)
// Node 22 ohne Zusatzpakete. Daten liegen in DATA_DIR: xentral.json (letzter Abgleich), cache.json, lieferanten.json,
// zustand.json (Auswahl, Mengen, Cockpits, Anfragen/Bestellungen aus dem Tool), update/.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { abgleich, pruefen } = require('./xentral');
const { demoDaten, DEMO_VG } = require('./demo');

const PORT = Number(process.env.PORT || 8500);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const XENTRAL_ID = (process.env.XENTRAL_ID || '').trim();
const XENTRAL_TOKEN = (process.env.XENTRAL_TOKEN || '').trim();
const XENTRAL_URL = (process.env.XENTRAL_URL || (XENTRAL_ID ? `https://${XENTRAL_ID}.xentral.biz` : '')).replace(/\/$/, '');
const DEMO = !XENTRAL_TOKEN || !XENTRAL_URL;
const SYNC_UHR = process.env.SYNC_UHR === '' ? null : Number(process.env.SYNC_UHR ?? 5); // täglicher Abgleich um diese Stunde, leer = aus
const EINST = () => readJson(path.join(DATA_DIR, 'einstellungen.json'), {});
const MAXA = () => { const v = EINST().max; return Number.isFinite(v) && v >= 0 ? v : 400; }; // Höchstwert Abfragen je Abgleich (0 = ohne)
const AUTO = () => ['aus', 'woche', 'werktags'].includes(EINST().auto) ? EINST().auto : 'aus'; // automatischer Abgleich: aus (nur Knopf), Montag, Mo–Fr
const PUBLIC_DIR = path.join(__dirname, 'public');
const VERSION = (() => { try { return fs.readFileSync(path.join(__dirname, 'VERSION'), 'utf8').trim(); } catch { return 'dev'; } })();

fs.mkdirSync(DATA_DIR, { recursive: true });
const F = { xentral: path.join(DATA_DIR, 'xentral.json'), cache: path.join(DATA_DIR, 'cache.json'), lief: path.join(DATA_DIR, 'lieferanten.json'), zustand: path.join(DATA_DIR, 'zustand.json') };
function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJson(file, data) { const tmp = file + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data)); fs.renameSync(tmp, file); }

// ---------- Abgleich mit Xentral (läuft im Hintergrund, Stand über /api/status)
let lauf = null; // { start, stand, abbrechen }
function laufText() {
  const w = lauf.seit ? Math.round((Date.now() - lauf.seit) / 1000) : 0;
  return `${lauf.stand} · bisher ${lauf.aufrufe || 0} Abfragen${w >= 10 ? ` · wartet seit ${w} s auf Xentral` : ''}`;
}
async function starteAbgleich(grund) {
  if (DEMO || lauf) return false;
  lauf = { start: new Date().toISOString(), stand: 'startet', grund };
  console.log(`Xentral-Abgleich gestartet (${grund})`);
  try {
    const alt = readJson(F.xentral, null);
    const r = await abgleich({ url: XENTRAL_URL, token: XENTRAL_TOKEN, heute: new Date(), cache: readJson(F.cache, {}), fortschritt: (t) => { lauf.stand = t; }, abbruch: () => lauf.abbrechen, maxAbfragen: MAXA(), onCall: (n, seit) => { lauf.aufrufe = n; lauf.seit = seit; } });
    if (r.fehler) {
      zaehle(r.aufrufe, { grund, dauer: Math.round((Date.now() - Date.parse(lauf.start)) / 1000), ok: false });
      writeJson(F.xentral, { ...(alt || {}), fehler: r.fehler, fehlerZeit: new Date().toISOString(), schritte: r.schritte });
      console.log('Xentral-Abgleich fehlgeschlagen: ' + r.fehler);
    } else {
      writeJson(F.cache, r.cache);
      const { cache, ...rest } = r;
      zaehle(r.aufrufe, { grund, dauer: Math.round((Date.now() - Date.parse(lauf.start)) / 1000), ok: true, artikel: r.artikel.length });
      writeJson(F.xentral, { ...rest, zeit: new Date().toISOString(), dauer: Math.round((Date.now() - Date.parse(lauf.start)) / 1000), fehler: '' });
      console.log(`Xentral-Abgleich fertig: ${r.artikel.length} Artikel, ${r.lieferanten.length} Lieferanten, ${r.aufrufe} Aufrufe`);
    }
  } catch (e) {
    console.error(e);
    zaehle(lauf.aufrufe || 0, { grund: grund + (e.message === 'abgebrochen' ? ', abgebrochen' : ', gestoppt'), dauer: Math.round((Date.now() - Date.parse(lauf.start)) / 1000), ok: false });
    const alt = readJson(F.xentral, {}) || {};
    writeJson(F.xentral, { ...alt, fehler: e.message === 'abgebrochen' ? 'Letzter Abgleich wurde von Hand abgebrochen.' : 'Abgleich abgebrochen: ' + e.message, fehlerZeit: new Date().toISOString() });
  } finally { lauf = null; }
  return true;
}
if (!DEMO) {
  if (SYNC_UHR != null && Number.isFinite(SYNC_UHR)) {
    let zuletzt = '';
    setInterval(() => { const d = new Date(); const tag = d.toISOString().slice(0, 10); const wt = d.getDay() || 7, au = AUTO(); if (d.getHours() === SYNC_UHR && zuletzt !== tag && (au === 'werktags' ? wt <= 5 : au === 'woche' ? wt === 1 : false)) { zuletzt = tag; starteAbgleich('täglich'); } }, 60e3);
  }
}

// Zähler der Xentral-Abfragen: je Monat und je Abgleich, dauerhaft in data/abfragen.json
const ABF = path.join(DATA_DIR, 'abfragen.json');
function abfragen() { const z = readJson(ABF, {}); return z.monate ? z : { monate: Object.fromEntries(Object.entries(z).filter(([k]) => /^\d{4}-\d{2}$/.test(k))), laeufe: [] }; }
function zaehle(n, info) {
  const z = abfragen(), m = new Date().toISOString().slice(0, 7);
  z.monate[m] = (z.monate[m] || 0) + (n || 0);
  z.laeufe.push({ zeit: new Date().toISOString(), aufrufe: n || 0, ...info });
  if (z.laeufe.length > 3000) z.laeufe = z.laeufe.slice(-3000);
  writeJson(ABF, z);
}
// ---------- Daten für die Oberfläche
const kuerzel = (nm) => { const w = String(nm).replace(/\b(GmbH|KG|AG|OG|s\.r\.o\.|e\.U\.|Co|&|und)\b/gi, ' ').split(/[\s\-.,]+/).filter((x) => /^[A-Za-zÄÖÜäöü]/.test(x)); return ((w[0] || '?')[0] + (w[1] || w[0] || '?')[w[1] ? 0 : 1]).toUpperCase(); };
function daten() {
  const x = DEMO ? demoDaten() : readJson(F.xentral, null) || { artikel: [], lieferanten: [], bestellungen: [] };
  const eig = readJson(F.lief, {});
  const sup = (x.lieferanten || []).map((s) => {
    const e = eig[s.id] || {};
    return { id: s.id, nm: e.nm || s.nm, k: s.k || kuerzel(e.nm || s.nm), xnr: s.xnr || '', lt: e.lt ?? s.lt ?? 14, ltQuelle: e.lt != null ? 'tool' : s.lt != null ? (DEMO ? 'demo' : 'xentral') : 'standard',
      mov: e.mov ?? s.mov ?? 0, ff: e.ff ?? s.ff ?? 0, mail: e.mail ?? s.mail ?? '', ap: e.ap ?? s.ap ?? '', tt: s.tt ?? null, kanal: e.kanal || s.kanal || 'Mail', lkw: e.lkw ?? s.lkw ?? null };
  });
  const art = (x.artikel || []).map(({ pid, ...a }) => a);
  const nrOf = new Map((x.artikel || []).map((a) => [a.pid, a.nr]));
  const supIds = new Set(sup.map((s) => s.id));
  const bestellungen = (x.bestellungen || []).map((b) => ({ ...b, sup: supIds.has(b.supNr) ? b.supNr : '', pos: b.pos.map(([pid, q]) => [nrOf.get(pid) || pid, q]).filter(([nr]) => art.some((a) => a.nr === nr)) }));
  return { version: VERSION, demo: DEMO, heute: new Date().toISOString(), art, sup, bestellungen,
    sync: DEMO ? null : { zeit: x.zeit || '', teile: x.teile || [], fehler: x.fehler || '', fehlerZeit: x.fehlerZeit || '', hinweise: x.hinweise || [], schritte: x.schritte || [], aufrufe: x.aufrufe || 0, dauer: x.dauer || 0, monat: abfragen().monate[new Date().toISOString().slice(0, 7)] || 0, abfragen: (() => { const z = abfragen(); return { monate: z.monate, laeufe: z.laeufe.slice(-30).reverse() }; })(), auto: AUTO(), max: MAXA(), uhr: SYNC_UHR, pruefung: readJson(path.join(DATA_DIR, 'pruefung.json'), null), laeuft: lauf ? laufText() : '' },
    zustand: readJson(F.zustand, null), demoVg: DEMO ? DEMO_VG : null };
}

// ---------- Updates (das Update selbst macht deploy/gitternachschub-update.sh am Docker-Host)
const UPD_DIR = path.join(DATA_DIR, 'update');
const vnum = (v) => String(v || '').trim().replace(/^v/, '').split('.').map((n) => Number(n) || 0);
const vnewer = (a, b) => { const p = vnum(a), q = vnum(b); for (let i = 0; i < Math.max(p.length, q.length); i++) if ((p[i] || 0) !== (q[i] || 0)) return (p[i] || 0) > (q[i] || 0); return false; };
function updateInfo() {
  const st = readJson(path.join(UPD_DIR, 'status.json'), {});
  let notes = []; try { notes = fs.readFileSync(path.join(UPD_DIR, 'notes.txt'), 'utf8').split('\n').filter((l) => l.trim()); } catch {}
  const available = st.available || '';
  return { installed: !!st.state, state: st.state || '', message: st.message || '', current: VERSION, available, time: st.time || '', notes, newer: !!available && vnewer(available, VERSION), pending: fs.existsSync(path.join(UPD_DIR, 'request')) };
}

// ---------- Hilfen
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = (req) => new Promise((ok, fail) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 5e6) req.destroy(); }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { fail(e); } }); req.on('error', fail); });
function authorized(req) {
  if (!APP_PASSWORD) return true;
  const h = req.headers.authorization || ''; if (!h.startsWith('Basic ')) return false;
  const pw = Buffer.from(h.slice(6), 'base64').toString().split(':').slice(1).join(':');
  const a = Buffer.from(pw), b = Buffer.from(APP_PASSWORD); return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };
function serveFile(res, file) {
  const rel = path.relative(PUBLIC_DIR, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) { res.writeHead(404); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Nicht gefunden'); }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.woff2' ? 'max-age=604800' : 'no-cache' }); res.end(data);
  });
}
const clean = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const zahl = (v) => (v === '' || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '') || '/';
  if (p === '/health') return send(res, 200, { ok: true, version: VERSION });
  if (!authorized(req)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="GitterNachschub", charset="UTF-8"' }); return res.end('Anmeldung nötig'); }

  if (p === '/api/daten.js' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('window.GN=' + JSON.stringify(daten()).replace(/</g, '\\u003c') + ';');
  }
  if (p === '/api/status' && req.method === 'GET') { const x = DEMO ? {} : readJson(F.xentral, {}) || {}; return send(res, 200, { demo: DEMO, laeuft: lauf ? laufText() : '', zeit: x.zeit || '', fehler: x.fehler || '' }); }
  if (p === '/api/abgleich' && req.method === 'POST') {
    if (DEMO) return send(res, 400, { error: 'Kein Xentral-Token eingetragen (Demo-Betrieb).' });
    if (lauf) return send(res, 200, { ok: true, laeuft: lauf.stand });
    starteAbgleich('Knopf'); return send(res, 200, { ok: true, laeuft: 'startet' });
  }
  if (p === '/api/abbrechen' && req.method === 'POST') { if (lauf) lauf.abbrechen = true; return send(res, 200, { ok: true }); }
  if (p === '/api/pruefen' && req.method === 'POST') {
    if (DEMO) return send(res, 400, { error: 'Kein Xentral-Token eingetragen.' });
    if (lauf) return send(res, 400, { error: 'Bitte warten, bis der Abgleich fertig ist, oder ihn abbrechen.' });
    const r = await pruefen({ url: XENTRAL_URL, token: XENTRAL_TOKEN });
    zaehle(r.aufrufe, { grund: 'Prüfung', ok: true });
    writeJson(path.join(DATA_DIR, 'pruefung.json'), r); return send(res, 200, r);
  }
  if (p === '/api/zustand' && req.method === 'PUT') {
    const b = await readBody(req);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return send(res, 400, { error: 'Ungültig' });
    const s = JSON.stringify(b); if (s.length > 3e6) return send(res, 400, { error: 'Zu groß' });
    writeJson(F.zustand, b); return send(res, 200, { ok: true });
  }
  if (p === '/api/zustand' && req.method === 'DELETE') { try { fs.unlinkSync(F.zustand); } catch {} return send(res, 200, { ok: true }); }
  const ml = p.match(/^\/api\/lieferant\/([^/]+)$/);
  if (ml && req.method === 'PUT') {
    const id = decodeURIComponent(ml[1]), b = await readBody(req), all = readJson(F.lief, {}), e = all[id] || {};
    for (const k of ['lt', 'mov', 'ff', 'lkw']) if (k in b) { const v = zahl(b[k]); if (v == null) delete e[k]; else e[k] = Math.max(0, v); }
    for (const k of ['mail', 'ap', 'kanal']) if (k in b) { const v = clean(b[k], 160); if (!v) delete e[k]; else e[k] = v; }
    all[id] = e; writeJson(F.lief, all); return send(res, 200, { ok: true });
  }
  if (p === '/api/einstellungen' && req.method === 'PUT') {
    const b = await readBody(req), e = EINST();
    if (['aus', 'woche', 'werktags'].includes(b.auto)) e.auto = b.auto;
    if (b.max != null && Number.isFinite(Number(b.max)) && Number(b.max) >= 0) e.max = Math.round(Number(b.max));
    writeJson(path.join(DATA_DIR, 'einstellungen.json'), e); return send(res, 200, { ok: true });
  }
  if (p === '/api/update' && req.method === 'GET') return send(res, 200, updateInfo());
  if (p === '/api/update' && req.method === 'POST') {
    const b = await readBody(req); fs.mkdirSync(UPD_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPD_DIR, 'request'), b.mode === 'update' ? 'update' : 'check'); return send(res, 200, updateInfo());
  }
  if (p.startsWith('/api/')) return send(res, 404, { error: 'Unbekannt' });
  if (p === '/') return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
  return serveFile(res, path.join(PUBLIC_DIR, decodeURIComponent(p)));
}

http.createServer((req, res) => { handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) send(res, 400, { error: e.message }); }); })
  .listen(PORT, () => console.log(`GitterNachschub ${VERSION} läuft auf http://localhost:${PORT} ${DEMO ? '(Demo, kein XENTRAL_TOKEN)' : '→ ' + XENTRAL_URL}${APP_PASSWORD ? '' : ' – ohne Anmeldung (nur im Firmennetz)'}`));
