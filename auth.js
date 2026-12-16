// GitterNachschub – Benutzer und Anmeldung (wie GitterPuls, aber als JSON-Datei data/benutzer.json).
// Solange es keinen Benutzer gibt (und kein APP_PASSWORD), ist das Tool offen und jeder gilt als Admin.
// Cookie gn_s = Benutzer-ID + HMAC(geheim, id:pw-hash): neues Passwort oder Löschen macht alte Anmeldungen ungültig.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

module.exports = function auth({ dataDir, appPassword, send, readBody }) {
  const FILE = path.join(dataDir, 'benutzer.json');
  const lese = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; } };
  const schreibe = (d) => { fs.mkdirSync(dataDir, { recursive: true }); const t = FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(d, null, 1)); fs.renameSync(t, FILE); };
  let db = lese() || { geheim: crypto.randomBytes(32).toString('hex'), naechste: 1, benutzer: [] };
  if (!db.geheim) db.geheim = crypto.randomBytes(32).toString('hex');
  const hashPw = (pw) => { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(String(pw), salt, 32).toString('hex'); };
  const gleich = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const pruefePw = (pw, gespeichert) => { const [salt, h] = String(gespeichert || '').split(':'); return !!salt && !!h && gleich(crypto.scryptSync(String(pw), salt, 32).toString('hex'), h); };
  // Erster Admin aus APP_PASSWORD, wenn es noch keine Benutzer gibt
  if (!db.benutzer.length && appPassword) db.benutzer.push({ id: db.naechste++, name: 'admin', anzeige: 'Admin', pw: hashPw(appPassword), admin: true, angelegt: new Date().toISOString() });
  schreibe(db);

  const COOKIE = 'gn_s';
  const sig = (u) => crypto.createHmac('sha256', db.geheim).update(`${u.id}:${u.pw}`).digest('hex');
  const offen = () => !db.benutzer.length;
  const oeffentlich = (u) => u && { id: u.id, name: u.name, anzeige: u.anzeige || u.name, admin: !!u.admin, angelegt: u.angelegt || '', zuletzt: u.zuletzt || '' };
  function wer(req) {
    const c = (req.headers.cookie || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(COOKIE + '='));
    if (c) { const [id, h] = c.slice(COOKIE.length + 1).split('.'); const u = db.benutzer.find((b) => String(b.id) === id); if (u && h && gleich(h, sig(u))) return u; }
    const a = req.headers.authorization || '';
    if (a.startsWith('Basic ')) { const [n, ...r] = Buffer.from(a.slice(6), 'base64').toString().split(':'); const u = db.benutzer.find((b) => b.name === n); if (u && pruefePw(r.join(':'), u.pw)) return u; }
    return null;
  }
  const ich = (req) => (offen() ? { id: 0, name: '', anzeige: '', admin: true, offen: true } : oeffentlich(wer(req)));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const seite = (fehler, name = '') => `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GitterNachschub – Anmelden</title><link rel="icon" href="/favicon.svg"><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f6f4;font:15px/1.45 'IBM Plex Sans',system-ui,sans-serif;color:#161616}
form{background:#fff;border:1px solid #d9d9d6;border-radius:4px;padding:28px;width:min(320px,86vw)}
h1{font-size:18px;font-weight:600;margin:0 0 18px}label{display:block;font-size:13px;color:#5c5c5a;margin:12px 0 5px}
input{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #c8c8c4;border-radius:3px;font:inherit}
button{margin-top:18px;width:100%;padding:9px;border:0;border-radius:3px;background:#1f6b45;color:#fff;font:inherit;font-weight:500;cursor:pointer}
.err{color:#b42318;font-size:13px;margin-top:12px}</style></head><body>
<form method="post" action="/login"><h1>GitterNachschub</h1>
<label for="u">Benutzername</label><input id="u" name="u" autocomplete="username" value="${esc(name)}" ${name ? '' : 'autofocus'}>
<label for="pw">Passwort</label><input id="pw" name="pw" type="password" autocomplete="current-password" ${name ? 'autofocus' : ''}>
<button type="submit">Anmelden</button>${fehler ? '<div class="err">Benutzername oder Passwort falsch.</div>' : ''}</form></body></html>`;
  const html = (res, code, t, extra = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...extra }); res.end(t); };
  const fehlversuche = new Map();
  const formBody = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e4) req.destroy(); }); req.on('end', () => ok(new URLSearchParams(b))); req.on('error', () => ok(new URLSearchParams())); });

  // Liefert true, wenn die Anfrage hier erledigt wurde
  async function routen(req, res, p) {
    if (p === '/login' && req.method === 'GET') { if (offen() || wer(req)) { res.writeHead(302, { Location: '/' }); res.end(); } else html(res, 200, seite(false)); return true; }
    if (p === '/login' && req.method === 'POST') {
      const f = await formBody(req), n = String(f.get('u') || '').trim(), ip = req.socket.remoteAddress || '';
      const neu = (fehlversuche.get(ip) || []).filter((t) => Date.now() - t < 10 * 60e3);
      if (neu.length >= 10) { html(res, 429, seite(true, n)); return true; }
      const u = db.benutzer.find((b) => b.name.toLowerCase() === n.toLowerCase());
      if (u && pruefePw(f.get('pw') || '', u.pw)) {
        fehlversuche.delete(ip); u.zuletzt = new Date().toISOString(); schreibe(db);
        res.writeHead(302, { Location: '/', 'Set-Cookie': `${COOKIE}=${u.id}.${sig(u)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 90}` }); res.end();
      } else { neu.push(Date.now()); fehlversuche.set(ip, neu); html(res, 401, seite(true, n)); }
      return true;
    }
    if (p === '/logout') { res.writeHead(302, { Location: '/login', 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` }); res.end(); return true; }
    if (!offen() && !wer(req)) {
      if (p.startsWith('/api/')) send(res, 401, { error: 'Anmeldung nötig', login: true });
      else if (p === '/favicon.svg') return false;
      else { res.writeHead(302, { Location: '/login' }); res.end(); }
      return true;
    }
    const me = ich(req);
    if (p === '/api/passwort' && req.method === 'PUT') {
      const b = await readBody(req), u = wer(req);
      if (!u) { send(res, 400, { error: 'Nicht angemeldet' }); return true; }
      if (!pruefePw(b.alt || '', u.pw)) { send(res, 400, { error: 'Altes Passwort stimmt nicht' }); return true; }
      if (String(b.neu || '').length < 6) { send(res, 400, { error: 'Neues Passwort: mindestens 6 Zeichen' }); return true; }
      u.pw = hashPw(b.neu); schreibe(db);
      send(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=${u.id}.${sig(u)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 90}` }); return true;
    }
    if (!p.startsWith('/api/benutzer')) return false;
    if (!me.admin) { send(res, 403, { error: 'Nur für Admins' }); return true; }
    const liste = () => db.benutzer.map(oeffentlich);
    const bad = (t) => (send(res, 400, { error: t }), true);
    if (p === '/api/benutzer' && req.method === 'GET') { send(res, 200, liste()); return true; }
    if (p === '/api/benutzer' && req.method === 'POST') {
      const b = await readBody(req), name = String(b.name || '').trim().toLowerCase();
      if (!/^[a-z0-9._-]{2,30}$/.test(name)) return bad('Benutzername: 2–30 Zeichen, nur Buchstaben, Ziffern, Punkt, Strich');
      if (String(b.passwort || '').length < 6) return bad('Passwort: mindestens 6 Zeichen');
      if (db.benutzer.some((u) => u.name === name)) return bad('Benutzername gibt es schon');
      const erster = offen();
      const u = { id: db.naechste++, name, anzeige: String(b.anzeige || '').trim().slice(0, 60) || name, pw: hashPw(b.passwort), admin: erster || !!b.admin, angelegt: new Date().toISOString() };
      db.benutzer.push(u); schreibe(db);
      // Wer im offenen Tool den ersten Benutzer anlegt, wird gleich damit angemeldet
      send(res, 200, { liste: liste(), erster }, erster ? { 'Set-Cookie': `${COOKIE}=${u.id}.${sig(u)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 90}` } : {}); return true;
    }
    const m = p.match(/^\/api\/benutzer\/(\d+)$/);
    if (m) {
      const u = db.benutzer.find((x) => x.id === Number(m[1])); if (!u) { send(res, 404, { error: 'Nicht gefunden' }); return true; }
      const admins = () => db.benutzer.filter((x) => x.admin).length;
      if (req.method === 'DELETE') {
        if (u.id === me.id) return bad('Sich selbst kann man nicht löschen');
        if (u.admin && admins() <= 1) return bad('Der letzte Admin kann nicht gelöscht werden');
        db.benutzer = db.benutzer.filter((x) => x !== u); schreibe(db); send(res, 200, liste()); return true;
      }
      if (req.method === 'PUT') {
        const b = await readBody(req);
        if (b.anzeige !== undefined) u.anzeige = String(b.anzeige).trim().slice(0, 60) || u.name;
        if (b.admin !== undefined) { if (!b.admin && u.admin && admins() <= 1) return bad('Es muss mindestens einen Admin geben'); u.admin = !!b.admin; }
        if (b.passwort) { if (String(b.passwort).length < 6) return bad('Passwort: mindestens 6 Zeichen'); u.pw = hashPw(b.passwort); }
        schreibe(db); send(res, 200, liste()); return true;
      }
    }
    send(res, 404, { error: 'Nicht gefunden' }); return true;
  }
  return { routen, ich, offen };
};
