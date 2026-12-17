#!/bin/bash
# Update-Weg OHNE sudo: trägt zwei Zeilen in die eigene crontab ein (nur für diesen Benutzer).
#  - jede Minute: Update-Wunsch aus der Weboberfläche abarbeiten (passiert nur, wenn einer da ist)
#  - alle 6 Stunden: auf GitHub nach einer neuen stabilen Version sehen
# Mehrfach ausführen schadet nicht. Entfernen: crontab -e und die zwei GitterNachschub-Zeilen löschen.
set -euo pipefail
DIR="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
command -v crontab >/dev/null || { echo "crontab fehlt auf diesem Server. Alternative mit sudo: deploy/install-host.sh"; exit 1; }
mkdir -p "$DIR/data/update"
S="$DIR/deploy/gitternachschub-update.sh"
L="/tmp/gitternachschub-update-$(id -u).lock"
{ crontab -l 2>/dev/null | grep -v '# gitternachschub-update' || true
  echo "* * * * * GITTERNACHSCHUB_DIR=$DIR flock -n $L $S request >/dev/null 2>&1 # gitternachschub-update"
  echo "17 */6 * * * GITTERNACHSCHUB_DIR=$DIR flock -n $L $S check >/dev/null 2>&1 # gitternachschub-update"
} | crontab -
GITTERNACHSCHUB_DIR="$DIR" "$S" check || true
echo "Update-Weg eingerichtet (crontab von $(id -un))."
