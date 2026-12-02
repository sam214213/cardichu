#!/usr/bin/env bash
# Installs one Cardichu release ON the server. Run by the deploy receiver (deploy/receiver/server.mjs, which CI
# uploads releases to) and by deploy/deploy.sh.
#
#   remote-deploy.sh <release.tgz> <revision>
#
# One host can run several environments side by side; the receiver sets these per environment:
#   APP_ROOT        install root                  default /opt/cardichu            (staging: /opt/cardichu-staging)
#   APP_PORT        port the app listens on       default 3000, on 127.0.0.1 only  (staging: 3001)
#   SERVICE_PREFIX  systemd unit name prefix      default cardichu                 (staging: cardichu-staging)
# The units are rendered from deploy/systemd/cardichu-{web,worker}.service; with the defaults they are unchanged.
#
# Server layout (everything outside releases/ survives deploys; /opt/cardichu stands for APP_ROOT):
#   /opt/cardichu/.env                      secrets, mode 600, created once (deploy/deploy.sh does it on a fresh host)
#   /opt/cardichu/storage/uploads/          uploaded files
#   /opt/cardichu/releases/<time>-<sha>/    one directory per release, built by CI
#   /opt/cardichu/current -> releases/...   what the systemd units run
#
# Steps: unpack -> npm ci --omit=dev -> link .env and storage -> migration guard -> migrate -> install systemd units
# -> switch `current` atomically -> restart -> wait until /api/v1/health reports this revision -> prune old releases.
# If the new release isn't healthy in time, the previous release and units are restored and the script exits 1.
# Migrations are forward-only: keep them backwards compatible (expand/contract) so a rollback can run on them.
set -Eeuo pipefail

RELEASE_TGZ=${1:?usage: remote-deploy.sh <release.tgz> <revision>}
REVISION=${2:?usage: remote-deploy.sh <release.tgz> <revision>}
APP_ROOT=${APP_ROOT:-/opt/cardichu}
APP_PORT=${APP_PORT:-3000}
SERVICE_PREFIX=${SERVICE_PREFIX:-cardichu}
KEEP_RELEASES=${KEEP_RELEASES:-5}
HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:$APP_PORT/api/v1/health}
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-120}
UNIT_TEMPLATES=(cardichu-web cardichu-worker)
SERVICES=("$SERVICE_PREFIX-web" "$SERVICE_PREFIX-worker")
WEB=${SERVICES[0]} WORKER=${SERVICES[1]}
UNIT_DIR=/etc/systemd/system
[[ "$APP_PORT" =~ ^[0-9]+$ ]] || { echo "APP_PORT must be a number" >&2; exit 1; }
[[ "$SERVICE_PREFIX" =~ ^[a-z][a-z0-9-]*$ ]] || { echo "SERVICE_PREFIX must be lower-case letters, digits and dashes" >&2; exit 1; }

# deploy/systemd template -> the unit for this environment (root, port, description). Identical for the defaults.
render_unit() {
  local desc=()
  [ "$SERVICE_PREFIX" = cardichu ] || desc=(-e "s#^Description=Cardichu #Description=Cardichu [$SERVICE_PREFIX] #")
  sed -e "s#/opt/cardichu/#$APP_ROOT/#g" -e "s#-p 3000\$#-p $APP_PORT#" "${desc[@]}" "$1"
}

log() { printf '[deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
die() { log "ERROR: $*"; exit 1; }

[ -d "$APP_ROOT" ] || die "$APP_ROOT does not exist. Provision the server first (deploy/server-setup.sh)."
[ -f "$APP_ROOT/.env" ] || die "$APP_ROOT/.env is missing. Provision the server first (deploy/deploy.sh does it on a fresh host)."
[ -f "$RELEASE_TGZ" ] || die "release archive $RELEASE_TGZ not found"
command -v node >/dev/null || die "node is not installed"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || die "Node.js 22+ is required, found $(node -v)"
avail_kb=$(df -Pk "$APP_ROOT" | awk 'NR==2 {print $4}')
[ "$avail_kb" -gt 1048576 ] || die "less than 1 GB free under $APP_ROOT"

# One deploy at a time.
exec 9>"$APP_ROOT/.deploy.lock"
flock -n 9 || die "another deploy is already running"

ID="$(date -u +%Y%m%d%H%M%S)-${REVISION:0:12}"
RELEASE_DIR="$APP_ROOT/releases/$ID"
UNIT_BACKUP=$(mktemp -d)
SWITCHED=0 UNITS_CHANGED=0 DONE=0
PREV_TARGET=$(readlink "$APP_ROOT/current" 2>/dev/null || true)

# Whatever happens before the switch, never leave a half-installed release behind.
cleanup_on_exit() {
  if [ "$DONE" != 1 ] && [ "$SWITCHED" = 0 ]; then rm -rf "$RELEASE_DIR"; fi
  rm -rf "$UNIT_BACKUP"
}
trap cleanup_on_exit EXIT

switch_current() { ln -sfn "$1" "$APP_ROOT/.current-next" && mv -T "$APP_ROOT/.current-next" "$APP_ROOT/current"; }

rollback() {
  trap - ERR
  set +e
  log "ROLLING BACK: $*"
  sudo journalctl -u "$WEB" -n 60 --no-pager 2>/dev/null | sed 's/^/    web | /'
  sudo journalctl -u "$WORKER" -n 20 --no-pager 2>/dev/null | sed 's/^/    worker | /'
  if [ -n "$PREV_TARGET" ]; then switch_current "$PREV_TARGET"; else rm -f "$APP_ROOT/current"; fi
  if [ "$UNITS_CHANGED" = 1 ]; then
    for s in "${SERVICES[@]}"; do
      if [ -f "$UNIT_BACKUP/$s.service" ]; then sudo install -m 0644 "$UNIT_BACKUP/$s.service" "$UNIT_DIR/$s.service"; fi
    done
    sudo systemctl daemon-reload
  fi
  sudo systemctl restart "${SERVICES[@]}"
  sleep 5
  if curl -fsS -o /dev/null --max-time 10 "http://127.0.0.1:$APP_PORT/"; then log "previous release is serving again"
  else log "WARNING: the previous release is not answering either. Check: sudo journalctl -u $WEB"; fi
  rm -rf "$RELEASE_DIR"
  exit 1
}

on_error() {
  local line=$1
  trap - ERR
  if [ "$SWITCHED" = 1 ]; then rollback "a deploy step failed (line $line)"; fi
  log "failed before switching releases (line $line); the running release was not touched"
  exit 1
}
trap 'on_error $LINENO' ERR

log "release $ID (revision $REVISION); previous: ${PREV_TARGET:-none (first release in this layout)}"
mkdir -p "$APP_ROOT/releases" "$APP_ROOT/storage/uploads" "$RELEASE_DIR"
tar -xzf "$RELEASE_TGZ" -C "$RELEASE_DIR"
[ -f "$RELEASE_DIR/.next/BUILD_ID" ] || die "the archive has no production build (.next/BUILD_ID)"
[ "$(cat "$RELEASE_DIR/REVISION")" = "$REVISION" ] || die "the archive is for revision $(cat "$RELEASE_DIR/REVISION"), not $REVISION"

cd "$RELEASE_DIR"
log "installing production dependencies"
npm ci --omit=dev --no-audit --no-fund --loglevel=error
ln -sfn "$APP_ROOT/.env" .env
rm -rf storage && ln -sfn "$APP_ROOT/storage" storage

log "checking pending database migrations"
node --env-file=.env scripts/migration-guard.mjs --pending
log "applying database migrations"
npm run --silent db:migrate

for i in "${!SERVICES[@]}"; do
  s=${SERVICES[$i]}; src="$RELEASE_DIR/.unit-$s.service"; dst="$UNIT_DIR/$s.service"
  render_unit "$RELEASE_DIR/deploy/systemd/${UNIT_TEMPLATES[$i]}.service" > "$src"
  if ! cmp -s "$src" "$dst"; then
    if [ -f "$dst" ]; then cp "$dst" "$UNIT_BACKUP/$s.service"; fi
    sudo install -m 0644 "$src" "$dst"
    UNITS_CHANGED=1
    log "updated $dst"
  fi
done
if [ "$UNITS_CHANGED" = 1 ]; then sudo systemctl daemon-reload; fi

log "switching current -> $RELEASE_DIR and restarting"
switch_current "$RELEASE_DIR"
SWITCHED=1
sudo systemctl enable "${SERVICES[@]}" >/dev/null 2>&1
sudo systemctl restart "${SERVICES[@]}"

log "waiting up to ${HEALTH_TIMEOUT}s for $HEALTH_URL to report revision $REVISION"
deadline=$((SECONDS + HEALTH_TIMEOUT)); healthy=0; body=""
while [ "$SECONDS" -lt "$deadline" ]; do
  body=$(curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null || true)
  if [ -n "$body" ] && node -e 'const b = JSON.parse(process.argv[1]); process.exit(b.status === "ok" && b.revision === process.argv[2] ? 0 : 1)' "$body" "$REVISION" 2>/dev/null; then
    healthy=1; break
  fi
  sleep 3
done
[ "$healthy" = 1 ] || rollback "the new release did not report healthy within ${HEALTH_TIMEOUT}s (last response: ${body:-none})"
sleep 3
systemctl is-active --quiet "$WORKER" || rollback "$WORKER is not running"
log "healthy: $body"

trap - ERR
DONE=1
# Keep the newest releases (names start with a UTC timestamp), never the current or previous one.
cd "$APP_ROOT/releases"
for old in $(ls -1 | sort -r | tail -n +$((KEEP_RELEASES + 1))); do
  [ "$APP_ROOT/releases/$old" = "$RELEASE_DIR" ] || [ "$APP_ROOT/releases/$old" = "$PREV_TARGET" ] || rm -rf -- "${APP_ROOT:?}/releases/$old" || true
done
log "deployed revision $REVISION as $ID"
