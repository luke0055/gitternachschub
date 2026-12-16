#!/bin/bash
# GitterNachschub am Server aktualisieren. Läuft auf dem Docker-Host (nicht im Container).
#   gitternachschub-update.sh check    neueste stabile Version auf GitHub nachsehen (Branch "stabil")
#   gitternachschub-update.sh update   auf die neueste stabile Version wechseln, neu bauen, prüfen
#   gitternachschub-update.sh request  Wunsch aus der Weboberfläche abarbeiten (data/update/request)
# Daten (data/) und .env bleiben unberührt.
set -uo pipefail
DIR="${GITTERNACHSCHUB_DIR:-$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)}"
cd "$DIR" || exit 1
U="$DIR/data/update"
mkdir -p "$U"
PORT=$(grep -E '^GN_PORT=' .env 2>/dev/null | cut -d= -f2); PORT=${PORT:-8500}
if docker compose version >/dev/null 2>&1; then DC="docker compose"; else DC="docker-compose"; fi
SVC=gitternachschub

log() { echo "$(date '+%F %T') $*" | tee -a "$U/update.log"; }
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
status() {  # state message
  local cur avail
  cur=$(cat VERSION 2>/dev/null || echo "?")
  avail=$(cat "$U/available" 2>/dev/null || echo "")
  printf '{"state": "%s", "message": "%s", "current": "%s", "available": "%s", "time": "%s"}\n' \
    "$1" "$(esc "$2")" "$cur" "$avail" "$(date '+%F %T')" > "$U/status.json.tmp" && mv "$U/status.json.tmp" "$U/status.json"
}

BR=${GITTERNACHSCHUB_BRANCH:-stabil}   # stabile Versionen: Branch "stabil" auf GitHub, Version steht in VERSION
remote_version() { git show "origin/$BR:VERSION" 2>/dev/null | tr -d '[:space:]'; }

check() {
  if ! git fetch --quiet origin "+refs/heads/$BR:refs/remotes/origin/$BR" 2>>"$U/update.log"; then
    status fehler "GitHub nicht erreichbar (Schlüssel oder Netzwerk prüfen)"; return 1
  fi
  local v; v=$(remote_version)
  if [ -z "$v" ]; then status ok "Noch keine stabile Version auf GitHub"; return 0; fi
  echo "$v" > "$U/available"
  git log --format='%s' "HEAD..origin/$BR" -- server.js public Dockerfile VERSION 2>/dev/null | grep -v '^Merge' | head -30 > "$U/notes.txt"
  if [ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$BR")" ]; then status ok "GitterNachschub ist aktuell"
  else status neu "Neue Version $v verfügbar"; fi
}

healthy() {  # antwortet der Server? (401 = Passwortabfrage, zählt auch)
  for _ in $(seq 1 60); do
    case "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/")" in 200|401) return 0 ;; esac
    sleep 3
  done
  return 1
}

update() {
  check || return 1
  local v; v=$(remote_version)
  [ -z "$v" ] && return 0
  if [ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$BR")" ]; then
    status ok "GitterNachschub ist aktuell"; return 0
  fi
  status laeuft "Update auf $v läuft"
  local prev cur; prev=$(git rev-parse HEAD); cur=$(cat VERSION 2>/dev/null || echo alt)
  log "Update $cur -> $v (vorher $prev)"
  # Einstellungen und Zuschnitte sichern (die letzten 5 Sicherungen bleiben)
  tar -czf "$U/vor-update-$cur.tar.gz" -C "$DIR/data" --exclude=update . 2>>"$U/update.log"
  ls -1t "$U"/vor-update-*.tar.gz 2>/dev/null | tail -n +6 | xargs -r rm -f
  if git checkout -q -B "$BR" "origin/$BR" 2>>"$U/update.log" && $DC up -d --build >>"$U/update.log" 2>&1 && healthy; then
    rm -f "$U/notes.txt"
    log "Update auf $v fertig"
    status ok "Update auf $v fertig"
  else
    log "Update fehlgeschlagen, zurück auf $prev"
    git checkout -q -B "$BR" "$prev" && $DC up -d --build >>"$U/update.log" 2>&1
    status fehler "Update fehlgeschlagen, alte Version läuft weiter (Details: data/update/update.log)"
    return 1
  fi
}

case "${1:-check}" in
  check) check ;;
  update) update ;;
  request)
    [ -f "$U/request" ] || exit 0
    mode=$(cat "$U/request"); rm -f "$U/request"
    if [ "$mode" = "update" ]; then update; else check; fi ;;
  *) echo "Aufruf: $0 check|update|request"; exit 2 ;;
esac
