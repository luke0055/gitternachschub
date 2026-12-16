# GitterNachschub – IBS Bestellvorschläge aus Xentral

Absatz (Auftragspositionen 12 Monate), Lager, offene Bestellungen und Einkaufspreise aus Xentral → Bestellvorschläge je Lieferant,
Kalender „Wann es leer wird“, Großaufträge herausrechnen, Lieferantenvergleich, Cockpits; Anfrage/Bestellung als Mail (mailto).
Lukas (IBS GesmbH, ibs-gitter.at) programmiert nicht selbst: Schritte und Befehle einfach und vollständig erklären, auf Deutsch.
Lukas reagiert empfindlich auf „KI-Optik“: nüchtern bleiben (IBM Plex Sans, Linien, Schwarz/Grau, Grün #1f6b45, Rot nur für Lücken).

## Aufbau
- `server.js`: Node 22 ohne Zusatzpakete. `/api/daten.js` liefert alles als `window.GN` (Artikel, Lieferanten, Zustand, Abgleich-Stand).
  Daten in `data/`: `xentral.json` (letzter Abgleich), `cache.json` (Positionen/Artikel), `lieferanten.json` (Lieferzeit, Mindestwert, Mail … im Tool gepflegt),
  `zustand.json` (Auswahl, Mengen, Cockpits, Vorgänge; für alle gemeinsam). Update-Schnittstelle wie RostKalkIntern.
- `xentral.js`: Abgleich (tolerant gegenüber Feldnamen, Prüfbericht je Schritt mit Feldnamen ohne Inhalte → Einstellungen → Xentral).
  Höchstens XENTRAL_PRO_MINUTE (60) Abfragen/min (Xentral: 100/min je Instanz, gemeinsam mit GitterPuls; Monatskontingent je Tarif, darüber 1 € je 1.000). Einkaufspreise, Lieferanten, Artikel nur wöchentlich; Abgleich automatisch nur wenn im Tool gewählt (Standard nur Knopf, Lukas schaut evtl. 1×/Woche), sonst Montag oder Mo–Fr um SYNC_UHR. Höchstwert je Abgleich (Einstellung max, Standard 400, 0 = ohne) stoppt von selbst; Abbrechen auch in der Statuszeile. Zähler data/abfragen.json (auch abgebrochene Läufe) (je Monat + jeder Abgleich, dauerhaft; Lukas wollte das gespeichert).
  Sammelabfragen zuerst (Einkaufspreise als Liste, Artikel als v1-Liste je 100 mit category (v3 liefert bei IBS keine Kategorien), Lager über Lagerplätze seitenweise je 50 (page[size] 10–50!) + reserviert = offene Aufträge), sonst je Artikel.
  Nur Artikel mit Absatz oder offener Bestellung; Versand/Dienstleistung/Sets fallen weg. Großauftrag = Einzelauftrag ≥ 2× Median (Schwelle in der Oberfläche).
- `auth.js`: Benutzer in `data/benutzer.json` (scrypt, Cookie gn_s = id.HMAC). Ohne Benutzer offen (alle Admin); erster angelegter Benutzer wird Admin; APP_PASSWORD legt „admin“ an, wenn noch keiner da ist. Nur Admin: Benutzer, Updates, Xentral-Einstellungen, Abgleich, Prüfung, Zurücksetzen.
- Ausblenden: `zustand.aus = {art:{nr:true}, grp:{name:true}}`, ausgeblendete Artikel fehlen überall (ARTV), Liste in Einstellungen. Suche oben: Wortteile UND, filtert alle Ansichten (ART = ARTV gefiltert).
- `demo.js`: Beispieldaten (frei erfunden) ohne Token.
- `public/index.html`: ganze Oberfläche (aus Prototyp-Artifact „GitterNachschub v5“), Rechenkern `calc()` im Browser.

## Betrieb
- Docker, `/srv/gitternachschub`, Port 8500 (`GN_PORT`), Branch `main` = Arbeitsstand, `stabil` = installierbar, Version in `VERSION`,
  Update-Knopf (Einstellungen → Updates) über `deploy/gitternachschub-update.sh`. Anmeldung mit Benutzern (ab 1.1.0), solange keine angelegt sind offen.
- Test: Proxmox Wien, LXC 106 (192.168.1.101:8500).
