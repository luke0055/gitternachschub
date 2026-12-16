// GitterNachschub – Daten aus Xentral holen und auf das Format der Oberfläche bringen.
// Feldnamen der Xentral-API sind nicht überall dokumentiert; darum wird tolerant gelesen und
// je Schritt mitgeschrieben, welche Felder ankamen (Einstellungen → Xentral → Prüfbericht, ohne Inhalte).
'use strict';

const get = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const first = (o, ...ps) => { for (const p of ps) { const v = get(o, p); if (v != null && v !== '') return v; } return undefined; };
const str = (v) => (v == null ? '' : typeof v === 'object' ? String(v.name ?? v.designation ?? v.value ?? v.abbreviation ?? v.id ?? '') : String(v));
const num = (v) => { if (v == null || v === '') return null; if (typeof v === 'object') v = v.amount ?? v.value ?? v.net?.amount ?? v.net; const n = Number(v); return Number.isFinite(n) ? n : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ym = (d) => d.getFullYear() * 12 + d.getMonth();

// Schlüssel eines Datensatzes für den Prüfbericht (nur Feldnamen, keine Werte)
function keysOf(o, depth = 1, pre = '') {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return [];
  const out = [];
  for (const [k, v] of Object.entries(o)) {
    out.push(pre + k);
    if (depth > 0 && v && typeof v === 'object' && !Array.isArray(v)) out.push(...keysOf(v, depth - 1, pre + k + '.'));
    if (depth > 0 && Array.isArray(v) && v[0] && typeof v[0] === 'object') out.push(...keysOf(v[0], 0, pre + k + '[].'));
  }
  return out.slice(0, 80);
}

// Einkaufspreis auf ein festes, kleines Format bringen (für den Zwischenspeicher)
const ekForm = (e) => ({ supplier: { id: first(e, 'supplier.id', 'supplierId'), name: first(e, 'supplier.name') }, price: num(first(e, 'price', 'price.amount', 'purchasePrice')),
  minimumQuantity: first(e, 'fromQuantity', 'minimumQuantity', 'quantity', 'amountFrom', 'amount'), supplierProductNumber: first(e, 'supplierItemNumber', 'supplierProductNumber', 'supplierArticleNumber', 'orderNumber'),
  packagingUnit: first(e, 'packageAmount', 'packagingUnit', 'packageSize', 'vpe'), validFrom: first(e, 'validFrom'), validUntil: first(e, 'expiresAt', 'validUntil', 'validTo') });
const prodForm = (d) => ({ nr: str(d.number), nm: str(d.name), grp: str(first(d, 'category.name', 'categories.0.name', 'productGroup.name', 'articleGroup.name', 'category')), eh: str(first(d, 'unit', 'unitOfMeasurement', 'measurements.unit')),
  kg: num(first(d, 'measurements.weight', 'weight', 'netWeight', 'measurements.netWeight', 'measurements.weight.value')) || 0, sup: str(first(d, 'defaultSupplier.id', 'standardSupplier.id', 'supplier.id')),
  lager: d.isStockItem ?? d.stockItem ?? d.isStock ?? null, inaktiv: !!(d.isDisabled ?? d.isDeactivated ?? d.inactive), bom: !!(d.hasBillOfMaterials ?? d.isBillOfMaterials),
  keineWare: !!(d.isService || d.isServiceItem || d.isShippingCostsProduct || d.isFee || d.isDiscountProduct),
  kat: Array.isArray(d.categories) ? d.categories.map((c) => [str(c?.id ?? c), str(c?.name ?? c?.designation ?? '')]).filter((c) => c[0]) : null });
const STORNO = /cancel|storn|abgebrochen|deleted|gelöscht/i;
const ERLEDIGT = /complet|abgeschlossen|erledigt|closed|cancel|storn|delivered|geliefert/i;
const KEINE_WARE = /versand|fracht|transport|porto|verpackung|zuschlag|rabatt|gutschein|montage|dienstleistung/i;

class Xentral {
  constructor({ url, token, log }) {
    this.url = url.replace(/\/$/, ''); this.token = token; this.log = log || (() => {});
    this.calls = 0; this.minGap = Math.ceil(60000 / (Number(process.env.XENTRAL_PRO_MINUTE) || 60)); this.last = 0;
  }
  async req(path, extraHeaders = {}) {
    if (this.abbruch && this.abbruch()) throw new Error('abgebrochen');
    if (this.max && this.calls >= this.max) throw new Error(`Höchstwert erreicht: ${this.max} Abfragen pro Abgleich (Einstellungen → Xentral)`);
    for (let versuch = 0; versuch < 6; versuch++) {
      const warte = this.last + this.minGap - Date.now(); if (warte > 0) await sleep(warte);
      this.last = Date.now(); this.calls++; if (this.onCall) this.onCall(this.calls, Date.now());
      let r;
      try {
        r = await fetch(this.url + path, { headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json', ...extraHeaders }, signal: AbortSignal.timeout(30000) });
      } catch (e) { if (versuch < 2) { await sleep(2000); continue; } return { status: 0, ok: false, error: e.message }; }
      if (r.status === 429) { const s = Number(r.headers.get('retry-after')) || 10; await sleep(Math.min(s, 60) * 1000); continue; }
      if (r.status >= 500 && versuch < 2) { await sleep(3000); continue; }
      let json = null; try { json = await r.json(); } catch {}
      if (this.onCall) this.onCall(this.calls, 0);
      return { status: r.status, ok: r.ok, json };
    }
    return { status: 429, ok: false };
  }
}
const listOf = (j) => (Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : []);

// Haupt-Abgleich. info.schritte sammelt den Prüfbericht, fortschritt(text) meldet den Stand.
async function abgleich({ url, token, heute = new Date(), lieferantenLT = {}, fortschritt = () => {}, cache = {}, abbruch = null, maxAbfragen = 0, onCall = null }) {
  const x = new Xentral({ url, token }); x.abbruch = abbruch; x.max = maxAbfragen; x.onCall = onCall;

  const schritte = [];
  const teile = []; let teilMark = 0; const teil = (name) => { teile.push({ name, n: x.calls - teilMark }); teilMark = x.calls; };
  const schritt = (name, r, n, sample, hinweis) => schritte.push({ name, status: r?.status ?? null, anzahl: n ?? null, felder: sample ? keysOf(sample, 2) : [], hinweis: hinweis || '' });
  const hm0 = ym(heute) - 12; // erster Absatz-Monat (vor 12 Monaten), Index 0
  const von = new Date(heute.getFullYear(), heute.getMonth() - 12, 1);
  const vonIso = `${von.getFullYear()}-${String(von.getMonth() + 1).padStart(2, '0')}-01`;

  // 1) Aufträge der letzten 12 Monate mit Positionen
  fortschritt('Aufträge lesen');
  const auftraege = [];
  let mitPos = null, r;
  for (let page = 1; page <= 200; page++) {
    const q = `filter[0][key]=documentDate&filter[0][op]=greaterThanOrEquals&filter[0][value]=${vonIso}&perPage=500&page=${page}` + (mitPos !== false ? '&include=lineItems' : '');
    r = await x.req(`/api/v3/salesOrders?${q}`, { 'x-pagination': 'simple' });
    if (!r.ok && page === 1 && mitPos !== false) { mitPos = false; page = 0; continue; } // include nicht erlaubt: ohne
    if (!r.ok) break;
    const d = listOf(r.json);
    if (page === 1) { if (mitPos !== false) mitPos = d.some((o) => Array.isArray(o.lineItems)); schritt('Aufträge (salesOrder:read)', r, null, d[0]); }
    auftraege.push(...d);
    fortschritt(`Aufträge lesen: ${auftraege.length}`);
    if (d.length < 500) break;
  }
  if (!r?.ok && !auftraege.length) {
    schritt('Aufträge (salesOrder:read)', r, 0, null, r?.status === 401 || r?.status === 403 ? 'Token hat kein Recht salesOrder:read' : 'Aufträge nicht lesbar');
    return { fehler: r?.status === 401 ? 'Xentral lehnt das Token ab (401). Token und XENTRAL_ID prüfen.' : `Aufträge konnten nicht gelesen werden (HTTP ${r?.status || 'keine Verbindung'}).`, schritte, aufrufe: x.calls };
  }
  schritte[schritte.length - 1].anzahl = auftraege.length;
  // Positionen nachladen, wo die Liste keine mitliefert (zwischengespeichert je Auftrag)
  const posCache = cache.positionen || {};
  const neuCache = {};
  let nachgeladen = 0;
  for (const o of auftraege) {
    if (Array.isArray(o.lineItems)) continue;
    const key = `${o.id}|${o.updatedAt ?? o.updated_at ?? ''}`;
    if (posCache[key]) { o.lineItems = posCache[key]; neuCache[key] = posCache[key]; continue; }
    const d = await x.req(`/api/v3/salesOrders/${encodeURIComponent(o.id)}?include=lineItems`);
    const raw = d.json?.data ?? d.json;
    const li = (raw?.lineItems || []).map((l) => ({ product: { id: get(l, 'product.id') }, number: first(l, 'number', 'product.number'), name: first(l, 'name', 'product.name'), quantity: first(l, 'quantity', 'amount'), parentLineItem: l.parentLineItem ? 1 : undefined }));
    o.lineItems = li; neuCache[key] = li;
    if (++nachgeladen === 1) schritt('Auftragspositionen (einzeln)', d, null, raw?.lineItems?.[0]);
    if (nachgeladen % 20 === 0) fortschritt(`Auftragspositionen: ${nachgeladen} von ${auftraege.filter((a) => !Array.isArray(a.lineItems) || neuCache[`${a.id}|${a.updatedAt ?? a.updated_at ?? ''}`]).length}`);
  }
  for (const o of auftraege) if (Array.isArray(o.lineItems) && !posCache[`${o.id}|${o.updatedAt ?? ''}`]) neuCache[`${o.id}|${o.updatedAt ?? o.updated_at ?? ''}`] = o.lineItems.map((l) => ({ product: { id: get(l, 'product.id') }, number: first(l, 'number', 'product.number'), name: first(l, 'name', 'product.name'), quantity: first(l, 'quantity', 'amount'), parentLineItem: l.parentLineItem ? 1 : undefined }));
  if (mitPos && auftraege[0]?.lineItems?.[0]) schritt('Auftragspositionen (in der Liste)', { status: 200 }, null, auftraege[0].lineItems[0]);

  // Absatz je Artikel und Monat, Einzelaufträge für die Großauftrags-Erkennung
  const proArt = new Map(); // pid -> {pid, nr, nm, hist[12], auf:[{m,q,kunde,au}]}
  let storniert = 0;
  const offenAuf = new Map(), aktMon = new Map();
  for (const o of auftraege) {
    if (STORNO.test(str(o.status))) { storniert++; continue; }
    if (!ERLEDIGT.test(str(o.status))) for (const l of o.lineItems || []) { const pid = str(get(l, 'product.id')), q = num(first(l, 'quantity', 'amount')); if (pid && q > 0 && !l.parentLineItem) offenAuf.set(pid, (offenAuf.get(pid) || 0) + q); }
    const dd = new Date(String(o.documentDate ?? o.date ?? '').slice(0, 10));
    if (isNaN(dd)) continue;
    const m = ym(dd) - hm0;
    if (m === 12) { for (const l of o.lineItems || []) { const pid = str(get(l, 'product.id')), q = num(first(l, 'quantity', 'amount')); if (pid && q > 0 && !l.parentLineItem) aktMon.set(pid, (aktMon.get(pid) || 0) + q); } continue; } // laufender Monat: nur anzeigen, nicht in der Grundlage
    if (m < 0 || m > 11) continue;
    const kunde = str(first(o, 'documentAddress.name', 'customer.name', 'address.name')) || 'Kunde';
    const au = str(first(o, 'documentNumber', 'number')) || String(o.id);
    const jeArt = new Map();
    for (const l of o.lineItems || []) {
      if (l.parentLineItem) continue;
      const pid = str(get(l, 'product.id')); const q = num(first(l, 'quantity', 'amount'));
      if (!pid || !q || q <= 0) continue;
      jeArt.set(pid, (jeArt.get(pid) || 0) + q);
      if (!proArt.has(pid)) proArt.set(pid, { pid, nr: str(first(l, 'number', 'product.number')), nm: str(first(l, 'name', 'product.name')), hist: Array(12).fill(0), auf: [] });
    }
    for (const [pid, q] of jeArt) { const a = proArt.get(pid); a.hist[m] += q; a.auf.push({ m, q, kunde, au }); }
  }

  teil('Aufträge');
  // 2) offene Bestellungen beim Lieferanten (unterwegs)
  fortschritt('Bestellungen lesen');
  const bestellt = new Map(), bestellungen = [];
  const bVon = new Date(heute.getFullYear(), heute.getMonth() - 9, 1).toISOString().slice(0, 10);
  let bPos = null;
  for (let page = 1; page <= 50; page++) {
    const q = `filter[0][key]=documentDate&filter[0][op]=greaterThanOrEquals&filter[0][value]=${bVon}&perPage=500&page=${page}` + (bPos !== false ? '&include=lineItems' : '');
    r = await x.req(`/api/v3/purchaseOrders?${q}`, { 'x-pagination': 'simple' });
    if (!r.ok && page === 1 && bPos !== false) { bPos = false; page = 0; continue; }
    if (!r.ok) { if (page === 1) schritt('Bestellungen (purchaseOrder:read)', r, 0, null, r.status === 401 || r.status === 403 ? 'Token hat kein Recht purchaseOrder:read: „unterwegs“ bleibt 0' : 'Bestellungen nicht lesbar'); break; }
    const d = listOf(r.json);
    if (page === 1) { bPos = d.some((o) => Array.isArray(o.lineItems)); schritt('Bestellungen (purchaseOrder:read)', r, null, d[0]); }
    for (const o of d) {
      if (ERLEDIGT.test(str(o.status))) continue;
      let li = o.lineItems;
      if (!Array.isArray(li)) { const dd = await x.req(`/api/v3/purchaseOrders/${encodeURIComponent(o.id)}?include=lineItems`); li = (dd.json?.data ?? dd.json)?.lineItems || []; if (!bestellungen.length) schritt('Bestellpositionen (einzeln)', dd, null, li[0]); }
      const pos = [];
      for (const l of li) {
        const pid = str(get(l, 'product.id')); const q = num(first(l, 'quantity', 'amount')) || 0;
        const geliefert = num(first(l, 'deliveredQuantity', 'receivedQuantity', 'quantityDelivered', 'quantityReceived', 'delivered')) || 0;
        const offen = Math.max(0, q - geliefert);
        if (!pid || offen <= 0) continue;
        bestellt.set(pid, (bestellt.get(pid) || 0) + offen);
        pos.push([pid, offen]);
      }
      if (!pos.length) continue;
      const termin = str(first(o, 'confirmedDeliveryDate', 'desiredDeliveryDate', 'deliveryDate')).slice(0, 10);
      bestellungen.push({ id: str(first(o, 'documentNumber', 'number')) || String(o.id), supNr: str(first(o, 'supplier.id', 'supplierId')), supName: str(first(o, 'documentAddress.name', 'supplier.name')),
        dat: str(o.documentDate).slice(0, 10), liefer: termin, bestaetigt: !!first(o, 'confirmedDeliveryDate'), pos, wert: num(first(o, 'totals.net', 'netAmount', 'total.net')) || 0, status: str(o.status) });
    }
    if (d.length < 500) break;
  }
  if (schritte.find((s) => s.name.startsWith('Bestellungen'))) schritte.find((s) => s.name.startsWith('Bestellungen')).anzahl = bestellungen.length;

  teil('Bestellungen');
  // 3) Artikel: Stammdaten, Lagerbestand, Einkaufspreise – nur Artikel mit Absatz oder offener Bestellung
  const pids = [...new Set([...proArt.keys(), ...bestellt.keys()])];
  const artikel = [], lieferantIds = new Set(), pc = cache.produkte || {};
  const neuProd = {}, neuPreise = {}, neuLief = {}; let kategorienNeu = null;
  let ohneLager = 0, ohneEK = 0, i = 0, stockErr = null, ekErr = null, prodErr = null;
  // Sammelabfragen statt je Artikel: Einkaufspreise als Liste, Lager über die Lagerplätze. Klappt es nicht, wird je Artikel gefragt.
  const frischEK = (pid) => cache.preise?.[pid] && Date.now() - cache.preise[pid].t < 7 * 864e5;
  let sammelEK = null;
  if (pids.filter((pid) => !frischEK(pid)).length > 30) {
    fortschritt('Einkaufspreise als Liste lesen');
    const alle = new Map(); let ok = true, n = 0, gr = 0;
    for (const g of [100, 50, 10]) { fortschritt(`Einkaufspreise als Liste lesen (Seitengröße ${g} testen)`); const t = await x.req(`/api/v1/purchasePrices?page[number]=1&page[size]=${g}`); if (t.ok) { gr = g; break; } if (t.status === 401 || t.status === 403) break; }
    for (let page = 1; gr && page <= 2000; page++) {
      fortschritt(`Einkaufspreise als Liste lesen (Seite ${page})`);
      const rr = await x.req(`/api/v1/purchasePrices?page[number]=${page}&page[size]=${gr}`);
      if (!rr.ok) { ok = page > 1; if (page === 1) schritt('Einkaufspreise als Liste', rr, 0, null, 'nicht möglich, es wird je Artikel gefragt'); break; }
      const d = listOf(rr.json); n += d.length;
      if (page === 1) { if (!d.some((e) => first(e, 'product.id', 'productId', 'article.id') != null)) { ok = false; schritt('Einkaufspreise als Liste', rr, d.length, d[0], 'ohne Artikel-Bezug, es wird je Artikel gefragt'); break; } schritt('Einkaufspreise als Liste', rr, null, d[0]); }
      for (const e of d) { const pid = str(first(e, 'product.id', 'productId', 'article.id')); if (!alle.has(pid)) alle.set(pid, []); alle.get(pid).push(e); }
      if (d.length < gr) break;
    }
    if (!gr) { ok = false; schritt('Einkaufspreise als Liste', { status: 400 }, 0, null, 'keine Seitengröße angenommen, es wird je Artikel gefragt'); }
    if (ok) { sammelEK = alle; schritte[schritte.length - 1].anzahl = n; }
  }
  teil('Einkaufspreise');
  // Artikel-Stammdaten als Liste (je 100 auf einmal), nur wenn sie eine Artikelgruppe mitliefern
  const sammelProd = new Map();
  const fehltProd = pids.filter((pid) => !(pc[pid] && Date.now() - pc[pid].t < 7 * 864e5));
  let v1ok = false;
  if (fehltProd.length > 20) {
    // Zuerst v1-Liste: liefert category.id/name (v3 kennt die Kategorie bei IBS nicht). Alle Artikel, 100 je Seite.
    const brauch = new Set(fehltProd); let gesamt = 0, r1 = null, e1 = null, ps1 = 100;
    for (let page = 1; page <= 200; page++) {
      fortschritt(`Artikel als Liste lesen (Seite ${page})`);
      let rr = await x.req(`/api/v1/products?page[number]=${page}&page[size]=${ps1}`);
      if (!rr.ok && page === 1) { ps1 = 50; rr = await x.req(`/api/v1/products?page[number]=1&page[size]=50`); }
      if (!rr.ok) { if (page === 1) schritt('Artikel als Liste (v1)', rr, 0, null, 'nicht möglich, es wird die v3-Liste versucht'); break; }
      const d = listOf(rr.json);
      if (page === 1) { r1 = rr; e1 = d[0]; if (!d.some((e) => e.category)) { schritt('Artikel als Liste (v1)', rr, d.length, d[0], 'ohne Kategorie, es wird die v3-Liste versucht'); break; } v1ok = true; }
      gesamt += d.length;
      for (const e of d) { const id = str(e.id); if (brauch.has(id)) sammelProd.set(id, prodForm(e)); }
      if (d.length < ps1) break;
    }
    if (v1ok) {
      let n = 0; for (const p of sammelProd.values()) { if (p.grp) n++; else p.grp = 'ohne Artikelgruppe'; delete p.kat; }
      schritt('Artikel als Liste (v1, mit Artikelgruppe)', r1, gesamt, e1, `${Math.ceil(gesamt / ps1)} Abfragen für alle Artikel, ${n} von ${sammelProd.size} benötigten mit Gruppe`);
    }
  }
  if (fehltProd.length > 20 && !v1ok) {
    fortschritt('Artikel als Liste lesen');
    let inc = '&include=categories';
    for (let k = 0; k < fehltProd.length; k += 100) {
      const teil = fehltProd.slice(k, k + 100);
      const q = `perPage=100&filter[0][key]=id&filter[0][op]=in&` + teil.map((id) => `filter[0][value][]=${encodeURIComponent(id)}`).join('&');
      let rr = await x.req(`/api/v3/products?${q}${inc}`);
      if (!rr.ok && inc && k === 0) { inc = ''; rr = await x.req(`/api/v3/products?${q}`); }
      const d = rr.ok ? listOf(rr.json) : [];
      if (k === 0) { schritt('Artikel als Liste', rr, d.length, d[0], !rr.ok ? 'nicht möglich, es wird je Artikel gefragt' : `${Math.ceil(fehltProd.length / 100)} Abfragen statt ${fehltProd.length}`); if (!rr.ok) break; }
      for (const e of d) sammelProd.set(str(e.id), prodForm(e));
    }
    // Artikelgruppe: die v3-Liste kennt sie nicht. Darum je Kategorie die Artikel holen (wenige Abfragen), sonst je Artikel (v1).
    const mitKat = [...sammelProd.values()].filter((p) => p.kat);
    if (v1ok) { /* Gruppe schon aus v1 */ } else if (mitKat.length) {
      // Kategorien kamen mit der Artikel-Liste: nur noch Namen und Eltern holen (1 Abfrage)
      fortschritt('Artikelgruppen lesen');
      const rk = await x.req('/api/v1/productsCategories');
      const kat = rk.ok ? listOf(rk.json) : [];
      const name = new Map(kat.map((c) => [str(c.id), str(first(c, 'name', 'designation', 'title'))]));
      const eltern = new Set(kat.map((c) => str(first(c, 'parent.id', 'parentId', 'parent'))).filter(Boolean));
      let n = 0;
      for (const p of sammelProd.values()) {
        if (p.kat?.length) { const k = p.kat.find((c) => !eltern.has(c[0])) || p.kat[0]; p.grp = k[1] || name.get(k[0]) || p.grp; if (p.grp) n++; }
        if (!p.grp) p.grp = 'ohne Artikelgruppe';
        delete p.kat;
      }
      schritt('Artikelgruppen (mit Artikel-Liste)', rk, kat.length, kat[0], `${n} Artikel mit Gruppe, 1 Abfrage für die Namen`);
    } else if (sammelProd.size) {
      fortschritt('Artikelgruppen lesen');
      const kc = cache.kategorien && Date.now() - cache.kategorien.t < 30 * 864e5 ? cache.kategorien : null;
      let zuord = kc ? new Map(Object.entries(kc.d)) : null;
      if (!zuord) {
        const rk = await x.req('/api/v1/productsCategories');
        const kat = listOf(rk.json);
        if (rk.ok && kat.length) {
          zuord = new Map();
          const eltern = new Set(kat.map((c) => str(first(c, 'parent.id', 'parentId', 'parent'))).filter(Boolean));
          // Unterkategorien zuletzt, damit die genaueste Gruppe gewinnt
          for (const c of kat.sort((a, b) => eltern.has(str(b.id)) - eltern.has(str(a.id)))) {
            const cnm = str(first(c, 'name', 'designation', 'title')); if (!cnm) continue;
            for (let page = 1; page <= 20; page++) {
              const rp = await x.req(`/api/v3/products?perPage=500&page=${page}&filter[0][key]=categories.id&filter[0][op]=equals&filter[0][value]=${encodeURIComponent(c.id)}`, { 'x-pagination': 'simple' });
              if (!rp.ok) break; const d = listOf(rp.json); for (const e of d) zuord.set(str(e.id), cnm); if (d.length < 500) break;
            }
          }
          schritt('Artikelgruppen (Kategorien)', rk, kat.length, kat[0], `${kat.length} Kategorien, ${zuord.size} Artikel zugeordnet`);
          kategorienNeu = { t: Date.now(), d: Object.fromEntries(zuord) };
        } else schritt('Artikelgruppen (Kategorien)', rk, 0, kat[0], 'Kategorien nicht lesbar, Gruppe wird je Artikel geholt');
      } else kategorienNeu = kc;
      if (zuord) for (const [pid, p] of sammelProd) { const g = zuord.get(pid); if (g) p.grp = g; else if (!p.grp) p.grp = 'ohne Artikelgruppe'; }
      else for (const [pid, p] of sammelProd) if (!p.grp) sammelProd.delete(pid); // dann v1 je Artikel
    }
  }
  teil('Artikel und Artikelgruppen');
  let sammelLager = null;
  {
    fortschritt('Lagerplätze zählen');
    const wh = await x.req('/api/v1/warehouses?page[number]=1&page[size]=10');
    const lagerListe = wh.ok ? listOf(wh.json) : [];
    const plaetze = [];
    for (const w of lagerListe) {
      for (let page = 1; page <= 20; page++) {
        const rl = await x.req(`/api/v1/warehouses/${encodeURIComponent(w.id)}/storageLocations?page[number]=${page}&page[size]=10`);
        if (!rl.ok) { schritt('Lagerplätze', rl, 0, null, 'nicht lesbar'); break; } const d = listOf(rl.json); plaetze.push(...d.map((l) => [w.id, l.id])); if (d.length < 10) break;
      }
    }
    if (plaetze.length && plaetze.length < pids.length * 0.6) {
      const menge = new Map(); let ok = true, gs = 50;
      for (const [w, l] of plaetze) {
        if (menge.size % 20 === 0) fortschritt(`Lager über ${plaetze.length} Lagerplätze lesen`);
        for (let page = 1; page <= 200; page++) {
          fortschritt(`Lager lesen (Lagerplatz ${plaetze.indexOf(plaetze.find((p) => p[1] === l)) + 1} von ${plaetze.length}, Seite ${page})`);
          let ri = await x.req(`/api/v2/warehouses/${encodeURIComponent(w)}/storageLocations/${encodeURIComponent(l)}/items?page[number]=${page}&page[size]=${gs}`);
          for (const kl of [50, 10]) if (!ri.ok && page === 1 && gs > kl) { gs = kl; ri = await x.req(`/api/v2/warehouses/${encodeURIComponent(w)}/storageLocations/${encodeURIComponent(l)}/items?page[number]=1&page[size]=${gs}`); }
          if (!ri.ok && page > 1) { await sleep(2000); ri = await x.req(`/api/v2/warehouses/${encodeURIComponent(w)}/storageLocations/${encodeURIComponent(l)}/items?page[number]=${page}&page[size]=${gs}`); }
          if (!ri.ok) { ok = false; schritt('Lager über Lagerplätze', ri, 0, null, `Seite ${page} nicht lesbar, es wird je Artikel gefragt`); break; }
          const d = listOf(ri.json);
          if (page === 1 && d.length && !d.some((it) => first(it, 'productId', 'product.id', 'product') != null)) { ok = false; schritt('Lager über Lagerplätze', ri, d.length, d[0], 'Bestand ohne Artikel-Bezug, es wird je Artikel gefragt'); break; }
          for (const it of d) { const pid = str(first(it, 'productId', 'product.id', 'product')); const q = num(first(it, 'quantity', 'amount', 'stock', 'physical')) || 0; if (pid) menge.set(pid, (menge.get(pid) || 0) + q); }
          if (d.length < gs) break;
        }
        if (!ok) break;
      }
      if (ok) { sammelLager = menge; schritt('Lager über Lagerplätze', { status: 200 }, menge.size, null, `${plaetze.length} Lagerplatz/-plätze seitenweise statt ${pids.length} Einzelabfragen; reserviert = offene Aufträge`); }
    } else if (wh.ok) schritt('Lager über Lagerplätze', wh, plaetze.length, null, plaetze.length ? `${plaetze.length} Lagerplätze: Einzelabfrage je Artikel ist günstiger` : 'keine Lagerplätze lesbar, es wird je Artikel gefragt');
  }
  teil('Lager');
  for (const pid of pids) {
    i++; fortschritt(`Artikel ${i} von ${pids.length}${sammelLager ? ', Lager über Lagerplätze' : ''}${sammelEK ? ', Preise als Liste' : ''}`);
    let p = pc[pid] && Date.now() - pc[pid].t < 7 * 864e5 ? pc[pid].d : sammelProd.get(pid) || null;
    if (!p) {
      const rp = await x.req(`/api/v1/products/${encodeURIComponent(pid)}`);
      if (!rp.ok) { prodErr = prodErr || rp; }
      const d = rp.json?.data;
      if (d && !schritte.find((s) => s.name.startsWith('Artikel'))) schritt('Artikel (product:read)', rp, null, d);
      p = d ? prodForm(d) : null;
    }
    if (p) neuProd[pid] = { t: pc[pid]?.d === p ? pc[pid].t : Date.now(), d: p };
    const basis = proArt.get(pid) || { nr: p?.nr || '', nm: p?.nm || '', hist: Array(12).fill(0), auf: [] };
    const nm = p?.nm || basis.nm, nr = p?.nr || basis.nr;
    if (KEINE_WARE.test(nm) || p?.bom || p?.keineWare || p?.lager === false) continue; // Versand, Dienstleistung, Sets, nicht lagergeführt
    // Lager
    let lager, res;
    if (sammelLager) { lager = sammelLager.get(pid) || 0; res = offenAuf.get(pid) || 0; }
    else {
      const rs = await x.req(`/api/v1/products/${encodeURIComponent(pid)}/stocks`);
      if (!rs.ok) stockErr = stockErr || rs;
      const st = rs.json?.data ?? null;
      if (st && !schritte.find((s) => s.name.startsWith('Lagerbestand'))) schritt('Lagerbestand (productStock:read)', rs, null, st);
      const t = st?.totals || st || {};
      lager = num(first(t, 'physical', 'stock', 'quantity')) ?? null;
      res = num(first(t, 'reserved', 'openSalesOrders')) ?? 0;
    }
    if (lager == null) ohneLager++;
    // Einkaufspreise
    const ek = cache.preise?.[pid];
    let el;
    if (ek && Date.now() - ek.t < 7 * 864e5) el = ek.d;
    else if (sammelEK) { el = (sammelEK.get(pid) || []).map(ekForm); neuPreise[pid] = { t: Date.now(), d: el }; }
    else {
      const re = await x.req(`/api/v1/products/${encodeURIComponent(pid)}/purchasePrices`);
      if (!re.ok) ekErr = ekErr || re;
      el = listOf(re.json).map(ekForm);
      if (re.ok && listOf(re.json)[0] && !schritte.find((s) => s.name.startsWith('Einkaufspreise'))) schritt('Einkaufspreise (purchasePrice:read)', re, null, listOf(re.json)[0]);
      if (re.ok) neuPreise[pid] = { t: Date.now(), d: el };
    }
    if (ek && !neuPreise[pid] && Date.now() - ek.t < 7 * 864e5) neuPreise[pid] = ek;
    const tag = heute.toISOString().slice(0, 10);
    const preise = el.map((e) => ({ sup: str(first(e, 'supplier.id', 'supplierId')), supName: str(first(e, 'supplier.name')), preis: num(first(e, 'price', 'price.amount', 'purchasePrice')),
      ab: num(first(e, 'fromQuantity', 'minimumQuantity', 'quantity', 'amountFrom', 'amount')) || 1, snr: str(first(e, 'supplierItemNumber', 'supplierProductNumber', 'supplierArticleNumber', 'orderNumber')),
      vpe: num(first(e, 'packageAmount', 'packagingUnit', 'packageSize', 'vpe')) || 1, from: str(first(e, 'validFrom')).slice(0, 10), to: str(first(e, 'expiresAt', 'validUntil', 'validTo')).slice(0, 10) }))
      .filter((e) => e.sup && e.preis > 0 && (!e.from || e.from <= tag) && (!e.to || e.to >= tag));
    const jeSup = new Map();
    for (const e of preise.sort((a, b) => a.ab - b.ab)) { if (!jeSup.has(e.sup)) jeSup.set(e.sup, []); jeSup.get(e.sup).push(e); }
    const offers = [...jeSup.entries()].map(([sup, l]) => ({ sup, snr: l[0].snr, preis: l[0].preis, moq: l[0].ab, vpe: Math.max(1, l[0].vpe), staf: l.slice(1).filter((e) => e.preis < l[0].preis).map((e) => [e.ab, e.preis]) }));
    for (const [sup, l] of jeSup) { lieferantIds.add(sup); if (l[0].supName) lieferantenLT['_name_' + sup] = l[0].supName; }
    if (!offers.length) { ohneEK++; offers.push({ sup: p?.sup || '_ohne', snr: '', preis: 0, moq: 1, vpe: 1, staf: [] }); if (p?.sup) lieferantIds.add(p.sup); }
    // Standardlieferant zuerst
    offers.sort((a, b) => (b.sup === p?.sup) - (a.sup === p?.sup) || a.preis - b.preis);
    // Großaufträge: Einzelauftrag ≥ 2× Median der Auftragsmengen (die Schwelle wählt die Oberfläche)
    const qs = basis.auf.map((a) => a.q).sort((a, b) => a - b);
    const med = qs.length ? qs[Math.floor((qs.length - 1) / 2)] : 0;
    const big = qs.length >= 4 && med > 0 ? basis.auf.filter((a) => a.q >= med * 2).map((a) => ({ m: a.m, q: a.q, kunde: a.kunde, au: a.au, f: Math.round((a.q / med) * 10) / 10 })) : [];
    artikel.push({ pid, nr: nr || pid, nm: nm || nr || pid, grp: p?.grp || 'ohne Artikelgruppe', eh: p?.eh || 'Stk', lager: lager ?? 0, res, best: bestellt.get(pid) || 0, kg: p?.kg || 0, hist: basis.hist, akt: aktMon.get(pid) || 0, offers, big });
  }
  if (prodErr && !schritte.find((s) => s.name.startsWith('Artikel'))) schritt('Artikel (product:read)', prodErr, 0, null, 'Artikel nicht lesbar (Recht product:read?)');
  if (stockErr && !schritte.find((s) => s.name.startsWith('Lager'))) schritt('Lagerbestand (productStock:read)', stockErr, 0, null, 'Lager nicht lesbar (Recht productStock:read?): Lager zählt als 0');
  if (ekErr && !schritte.find((s) => s.name.startsWith('Einkaufspreise'))) schritt('Einkaufspreise (purchasePrice:read)', ekErr, 0, null, 'Einkaufspreise nicht lesbar (Recht purchasePrice:read?)');

  teil('je Artikel (Lager/Preise/Stammdaten einzeln)');
  // 4) Lieferanten
  fortschritt('Lieferanten lesen');
  const lieferanten = [];
  let supSample = null, supErr = null;
  for (const id of lieferantIds) {
    if (id === '_ohne') continue;
    const lc = cache.lieferanten?.[id];
    let d, rr = { ok: true, status: 200 };
    if (lc && Date.now() - lc.t < 7 * 864e5) d = lc.d;
    else { rr = await x.req(`/api/v1/suppliers/${encodeURIComponent(id)}`); d = rr.json?.data; if (d) neuLief[id] = { t: Date.now(), d }; }
    if (lc && !neuLief[id] && d) neuLief[id] = lc;
    if (!rr.ok) supErr = supErr || rr;
    if (d && !supSample) { supSample = d; schritt('Lieferanten (supplier:read)', rr, lieferantIds.size, d); }
    const nm = str(first(d || {}, 'general.name', 'name', 'address.name', 'company', 'documentAddress.name')) || lieferantenLT['_name_' + id] || `Lieferant ${id}`;
    lieferanten.push({ id, xnr: str(first(d || {}, 'number', 'supplierNumber', 'general.supplierNumber')), nm,
      mail: str(first(d || {}, 'general.email', 'email', 'address.email', 'contact.email', 'communication.email')),
      ap: str(first(d || {}, 'general.contactPerson', 'contactPerson', 'address.contactPerson')),
      lt: num(first(d || {}, 'deliveryTime', 'general.deliveryTime', 'financials.deliveryTime', 'leadTime')) || null,
      mov: num(first(d || {}, 'minimumOrderValue', 'financials.minimumOrderValue')) || null });
  }
  if (supErr && !supSample) schritt('Lieferanten (supplier:read)', supErr, 0, null, 'Lieferanten nicht lesbar (Recht supplier:read?): nur Nummern sichtbar');
  teil('Lieferanten');
  if (artikel.some((a) => a.offers[0].sup === '_ohne')) lieferanten.push({ id: '_ohne', nm: 'ohne Lieferant', mail: '', ap: '', lt: null, mov: null });

  return {
    artikel, lieferanten, bestellungen, schritte, teile, aufrufe: x.calls,
    hinweise: [storniert ? `${storniert} stornierte Aufträge nicht gezählt` : '', ohneLager ? `${ohneLager} Artikel ohne Lagerbestand aus Xentral` : '', ohneEK ? `${ohneEK} Artikel ohne Einkaufspreis (Lieferant fehlt)` : ''].filter(Boolean),
    cache: { positionen: neuCache, produkte: neuProd, preise: neuPreise, lieferanten: neuLief, kategorien: kategorienNeu },
  };
}

// Kurzprüfung der Sammelwege: je Weg eine Abfrage, Ergebnis mit HTTP-Status, Anzahl, Feldnamen und Fehlertext (ohne Inhalte)
async function pruefen({ url, token }) {
  const x = new Xentral({ url, token }); x.minGap = 1100;
  const out = [];
  const probe = async (name, path, h) => {
    const r = await x.req(path, h);
    const d = listOf(r.json), one = d[0] || (r.json?.data && !Array.isArray(r.json.data) ? r.json.data : null);
    const fehler = !r.ok ? String(r.json?.title || r.json?.message || r.json?.detail || r.json?.error || '').slice(0, 200) : '';
    out.push({ name, pfad: path.split('?')[0], status: r.status, anzahl: d.length, felder: one ? keysOf(one, 2) : (r.json && typeof r.json === 'object' ? Object.keys(r.json).slice(0, 20) : []), fehler });
    return { r, d };
  };
  const so = await probe('Aufträge', '/api/v3/salesOrders?perPage=1&page=1&include=lineItems', { 'x-pagination': 'simple' });
  const pid = so.d[0]?.lineItems?.find((l) => l.product?.id)?.product?.id;
  await probe('Einkaufspreise als Liste (v1)', '/api/v1/purchasePrices?page[number]=1&page[size]=5');
  await probe('Einkaufspreise als Liste (v1, ohne page)', '/api/v1/purchasePrices');
  if (pid) {
    await probe('Artikel als Liste (v3, Filter id)', `/api/v3/products?perPage=5&filter[0][key]=id&filter[0][op]=in&filter[0][value][]=${encodeURIComponent(pid)}`);
    await probe('Artikel als Liste mit Kategorien (v3)', `/api/v3/products?perPage=5&include=categories&filter[0][key]=id&filter[0][op]=in&filter[0][value][]=${encodeURIComponent(pid)}`);
    await probe('Artikel als Liste (v3, Filter id equals)', `/api/v3/products?perPage=5&filter[0][key]=id&filter[0][op]=equals&filter[0][value]=${encodeURIComponent(pid)}`);
    await probe('Artikel einzeln (v1)', `/api/v1/products/${encodeURIComponent(pid)}`);
    await probe('Lager einzeln (v1 stocks)', `/api/v1/products/${encodeURIComponent(pid)}/stocks`);
    await probe('Einkaufspreise einzeln (v1)', `/api/v1/products/${encodeURIComponent(pid)}/purchasePrices`);
  }
  await probe('Artikel als Liste (v3, ohne Filter)', '/api/v3/products?perPage=5');
  const pk = await probe('Kategorien (v1)', '/api/v1/productsCategories');
  await probe('Artikel als Liste (v1, mit Artikelgruppe)', '/api/v1/products?page[number]=1&page[size]=10');
  const wh = await probe('Lager (Warehouses)', '/api/v1/warehouses?page[number]=1&page[size]=50');
  const w = wh.d[0]?.id;
  if (w != null) {
    const sl = await probe('Lagerplätze', `/api/v1/warehouses/${encodeURIComponent(w)}/storageLocations?page[number]=1&page[size]=10`);
    const l = sl.d[0]?.id;
    if (l != null) await probe('Bestand je Lagerplatz (v2)', `/api/v2/warehouses/${encodeURIComponent(w)}/storageLocations/${encodeURIComponent(l)}/items?page[number]=1&page[size]=10`);
  }
  return { zeit: new Date().toISOString(), aufrufe: x.calls, schritte: out };
}

module.exports = { abgleich, keysOf, pruefen };
