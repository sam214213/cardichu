#!/usr/bin/env bash
# Manual deploy from a developer machine. GitHub Actions normally deploys (.github/workflows/deploy.yml);
# use this for a brand-new server or when Actions is unavailable.
#
#   deploy/deploy.sh <host> <ssh-key.pem> [--seed]
#
# - Fresh Ubuntu 24.04 host (no /opt/cardichu/.env yet): provisions it with deploy/server-setup.sh and writes
#   /opt/cardichu/.env with secrets generated on the server itself (they never leave it).
# - Every run: builds and packages locally, uploads the release and runs deploy/remote-deploy.sh there
#   (migration guard, migrate, atomic switch, health check, automatic rollback).
# - --seed loads SAMPLE data after the deploy (demo servers only; skips itself if data exists). The sample accounts
#   get a random password, printed once; the README's development password is never used on a server.
set -euo pipefail
HOST="${1:?usage: deploy/deploy.sh <host> <ssh-key.pem> [--seed]}"
KEY="${2:?usage: deploy/deploy.sh <host> <ssh-key.pem> [--seed]}"
SEED="${3:-}"
SSH_OPTS=(-i "$KEY" -o StrictHostKeyChecking=accept-new)
cd "$(dirname "$0")/.."

REVISION=$(git rev-parse HEAD 2>/dev/null || echo manual)
if [ -n "$(git status --porcelain 2>/dev/null)" ]; then REVISION="$REVISION-dirty-$(date -u +%Y%m%d%H%M%S)"; fi

echo "==> building $REVISION"
npm ci --no-audit --no-fund
npm run build
bash scripts/package-release.sh "$REVISION" release/cardichu-release.tgz

echo "==> uploading to $HOST"
scp "${SSH_OPTS[@]}" release/cardichu-release.tgz deploy/remote-deploy.sh deploy/server-setup.sh \
  deploy/systemd/cardichu-web.service deploy/systemd/cardichu-worker.service "ubuntu@$HOST:/tmp/"

echo "==> provisioning (first deploy only)"
ssh "${SSH_OPTS[@]}" "ubuntu@$HOST" 'bash -s' <<'REMOTE'
set -euo pipefail
if [ ! -f /opt/cardichu/.env ]; then
  DB_PASS=$(openssl rand -hex 16)
  DB_PASS="$DB_PASS" UNIT_SRC=/tmp bash /tmp/server-setup.sh
  IP=$(curl -s http://checkip.amazonaws.com)
  umask 077
  cat > /opt/cardichu/.env <<EOF
DATABASE_URL=postgres://cardichu_app:${DB_PASS}@127.0.0.1:5432/cardichu
APP_SECRET=$(openssl rand -hex 32)
APP_URL=http://${IP}
STAFF_REQUIRE_2FA=false
PAYMENT_PROVIDER=dev
EMAIL_PROVIDER=dev-outbox
EMAIL_FROM="Cardichu <no-reply@cardichu.example>"
STORAGE_PROVIDER=local
STORAGE_DIR=/opt/cardichu/storage/uploads
EOF
  echo "created /opt/cardichu/.env (set APP_URL to the HTTPS address once TLS is configured)"
fi
REMOTE

echo "==> deploying"
ssh "${SSH_OPTS[@]}" "ubuntu@$HOST" "bash /tmp/remote-deploy.sh /tmp/cardichu-release.tgz '$REVISION' && rm -f /tmp/cardichu-release.tgz"
if [ "$SEED" = "--seed" ]; then
  echo "==> loading sample data (sample accounts get a random password, printed once below; keep it safe)"
  ssh "${SSH_OPTS[@]}" "ubuntu@$HOST" 'cd /opt/cardichu/current && SAMPLE_PASSWORD=$(openssl rand -hex 16) npm run db:seed'
fi
