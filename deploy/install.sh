#!/bin/bash
# Neue, leere GitterNachschub-Installation. Als normaler Benutzer (Gruppe docker) im geklonten Ordner starten;
# Update-Dienst: ohne sudo über die eigene crontab (--cron, Standard wenn kein sudo), sonst systemd (--systemd).
set -euo pipefail
DIR="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
cd "$DIR"
command -v docker >/dev/null || { echo "Docker fehlt (siehe INSTALL.md)"; exit 1; }
docker info >/dev/null 2>&1 || { echo "Kein Zugriff auf Docker: Benutzer in die Gruppe docker aufnehmen und neu anmelden"; exit 1; }
if docker compose version >/dev/null 2>&1; then DC="docker compose"; else DC="docker-compose"; fi
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  echo "Neue .env angelegt (ohne Anmeldung, nur im Firmennetz betreiben)."
fi
mkdir -p data
# stabile Version (Branch "stabil") auschecken, falls vorhanden
if git fetch --quiet origin "+refs/heads/stabil:refs/remotes/origin/stabil" 2>/dev/null; then
  git checkout -q -B stabil origin/stabil
fi
$DC up -d --build
if [ "${1:-}" = "--cron" ] || ! sudo -n true 2>/dev/null && [ "${1:-}" != "--systemd" ]; then "$DIR/deploy/install-cron.sh"; else sudo "$DIR/deploy/install-host.sh"; fi
PORT=$(grep -E '^GN_PORT=' .env | cut -d= -f2)
echo
echo "GitterNachschub läuft: http://$(hostname -I | awk '{print $1}'):${PORT:-8500}"
echo "Noch ohne Anmeldung: in Einstellungen → Benutzer zuerst sich selbst anlegen (wird Admin)."
