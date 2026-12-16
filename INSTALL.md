# GitterNachschub installieren

Diese Anleitung richtet GitterNachschub auf einem Linux-Server mit Docker ein, zum Beispiel auf der gemeinsamen VM „IBS-Tools“ neben GitterBox und GitterPuls. Jedes Tool hat dort seinen eigenen Ordner `/srv/<tool>`, seinen eigenen Port und seinen eigenen Datenordner.

| Tool | Ordner | Port |
|---|---|---|
| GitterBox | `/srv/gitterbox` | 8000 |
| GitterPuls | `/srv/gitterpuls` | 3000 |
| TorKonfigIntern | `/srv/torkonfigintern` | 8100 |
| RostKalkIntern | `/srv/rostkalkintern` | 8200 |
| GitterNachschub | `/srv/gitternachschub` | 8500 |

Alles läuft per SSH als normaler Benutzer in der Gruppe `docker`; `sudo` braucht es nur einmal für den Update-Dienst. Danach laufen Updates über den Knopf in GitterNachschub (Einstellungen → ganz unten „Updates“).

## 1. Voraussetzungen auf der VM

Debian oder Ubuntu mit Docker und Docker Compose, der eigene Benutzer in der Gruppe `docker`, dazu `git`, `curl` und `openssl`. Prüfen:

```sh
docker compose version && git --version && groups | grep -q docker && echo passt
```

```sh
sudo mkdir -p /srv/gitternachschub && sudo chown "$USER": /srv/gitternachschub
```

## 2. Lese-Schlüssel für GitHub anlegen

Das Repo ist privat. Die VM bekommt für GitterNachschub einen eigenen Schlüssel, der nur lesen darf (GitHub erlaubt einen Deploy-Key nur für ein Repo, darum nicht den von GitterBox, GitterPuls, TorKonfigIntern oder RostKalkIntern nehmen):

```sh
ssh-keygen -t ed25519 -N "" -C "gitternachschub-ibs-tools" -f ~/.ssh/gitternachschub_deploy
cat >> ~/.ssh/config <<'CFG'
Host github-gitternachschub
  HostName github.com
  User git
  IdentityFile ~/.ssh/gitternachschub_deploy
  IdentitiesOnly yes
CFG
cat ~/.ssh/gitternachschub_deploy.pub
```

Die ausgegebene Zeile (beginnt mit `ssh-ed25519`) auf GitHub eintragen:
Repo **gitternachschub** → Settings → Deploy keys → Add deploy key, Titel z. B. „IBS-Tools“, **„Allow write access“ nicht ankreuzen**.

## 3. Holen und installieren

```sh
git clone git@github-gitternachschub:luke0055/gitternachschub.git /srv/gitternachschub
cd /srv/gitternachschub
./deploy/install.sh
```

Das Skript
- legt `.env` aus `.env.example` an (ohne Anmeldung, bleibt nur auf der VM),
- wechselt auf die stabile Version,
- baut und startet den Container `gitternachschub` (Port 8500, änderbar über `GN_PORT` in `.env`),
- richtet mit `sudo` den Update-Dienst ein (prüft alle 6 Stunden, führt Updates auf Knopfdruck aus; läuft als dein Benutzer).

## 4. Xentral eintragen

In `/srv/gitternachschub/.env` eintragen:

- `XENTRAL_ID` = der Teil vor `.xentral.biz`,
- `XENTRAL_TOKEN` = ein eigener Personal Access Token aus Xentral mit diesen Rechten (alle nur lesen):
  `salesOrder:read`, `product:read`, `productStock:read`, `purchasePrice:read`, `supplier:read`, `purchaseOrder:read`,
  dazu `storageLocation:read` und `storageItem:read` (damit liest das Tool das Lager mit wenigen Abfragen statt je Artikel).

Dann neu starten: `cd /srv/gitternachschub && docker compose up -d`. Ohne Token zeigt GitterNachschub Beispieldaten.

Den ersten Abgleich startet man mit „Xentral abgleichen“ (vorher am besten „Verbindung prüfen“ unter Einstellungen → Xentral); er dauert je nach Artikelzahl einige Minuten (Stand oben in der grauen Zeile). Danach nur auf Knopfdruck („Xentral abgleichen“). Automatisch (jeden Montag oder Mo–Fr um `SYNC_UHR`) lässt es sich unter Einstellungen → Xentral einschalten.
Was angekommen ist, steht unter **Einstellungen → Xentral** (je Schritt: gelesen, Fehler, Feldnamen ohne Inhalte).

## 5. Öffnen und einstellen

Im Browser `http://<IP>:8500` öffnen. Eine Anmeldung gibt es nicht; darum nur im Firmennetz betreiben.
Wer doch ein Passwort will: in `.env` `APP_PASSWORD=...` setzen und `docker compose up -d` (Benutzername beim Login egal).

Unter **Lieferanten** Lieferzeit, Mindestwert, Frachtfrei-Grenze, Ansprechpartner und Mail je Lieferant pflegen (gilt für alle, ohne Eintrag 14 Tage Lieferzeit).

## Bestehende Daten übernehmen (Umzug)

Alles steht im Ordner `data/` (`lieferanten.json`, `zustand.json`, `xentral.json`, `cache.json`). Zum Umziehen den Container stoppen, den Ordner kopieren und auf dem neuen Server `docker compose up -d`.

## Updates

**Einstellungen** → ganz unten **Updates**: zeigt die installierte und die neueste stabile Version samt Änderungen. „Auf x.y.z aktualisieren“ sichert den Datenordner (`data/update/vor-update-*.tar.gz`, die letzten 5 bleiben), baut neu und prüft, ob GitterNachschub wieder antwortet. Klappt das nicht, läuft automatisch die alte Version weiter.

Stabil ist, was auf GitHub im Branch `stabil` liegt (Version steht in `VERSION`). Was nur in `main` liegt, wird nicht installiert.

Von Hand per SSH: `/srv/gitternachschub/deploy/gitternachschub-update.sh update` (Protokoll: `data/update/update.log`).

## Was wo liegt

| Pfad | Inhalt | im Repo? |
|---|---|---|
| `server.js`, `public/`, `Dockerfile`, `deploy/` | Programm | ja |
| `.env` | Port, Xentral-Token, ggf. App-Passwort | **nie** |
| `data/` | letzter Abgleich, Lieferanten-Angaben, Auswahl, Cockpits, Update-Status | **nie** |

Sicherung: `/srv/gitternachschub/data` und `/srv/gitternachschub/.env` sichern (die VM-Sicherung deckt das ab).
