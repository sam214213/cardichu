#!/usr/bin/env bash
# Creates a staging copy of Cardichu next to production on the same host. Idempotent: what exists is left alone.
#
#   deploy/setup-staging.sh <host> <ssh-key.pem> <staging-hostname>     e.g. staging.18-118-15-143.sslip.io
#
#   /opt/cardichu-staging       its own releases, uploads and .env (APP_ENV=staging, fake payments, outbox email)
#   database cardichu_staging   its own login role; the password only exists in that .env
#   127.0.0.1:3001              cardichu-staging-web / cardichu-staging-worker, installed by the first deploy
#   https://<staging-hostname>  nginx site with a Let's Encrypt certificate; X-Robots-Tag: noindex
#
# Afterwards run deploy/setup-pull-deploy.sh so the deploy receiver knows about staging, then deploy from CI.
set -Eeuo pipefail
HOST=${1:?usage: deploy/setup-staging.sh <host> <ssh-key.pem> <staging-hostname>}
KEY=${2:?usage: deploy/setup-staging.sh <host> <ssh-key.pem> <staging-hostname>}
STAGING_HOST=${3:?usage: deploy/setup-staging.sh <host> <ssh-key.pem> <staging-hostname>}
[[ "$STAGING_HOST" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || { echo "invalid hostname: $STAGING_HOST" >&2; exit 1; }

ssh -i "$KEY" -o BatchMode=yes "ubuntu@$HOST" "STAGING_HOST=$STAGING_HOST bash -s" <<'REMOTE'
set -Eeuo pipefail
log() { printf '[staging] %s\n' "$*"; }
ROOT=/opt/cardichu-staging DB=cardichu_staging ROLE=cardichu_staging PORT=3001

sudo install -d -o ubuntu -g ubuntu "$ROOT"
mkdir -p "$ROOT/releases" "$ROOT/storage/uploads"

if [ ! -f "$ROOT/.env" ]; then
  if [ -n "$(sudo -u postgres psql -Atc "select 1 from pg_roles where rolname = '$ROLE'")" ]; then
    log "role $ROLE exists but $ROOT/.env does not; refusing to guess its password"; exit 1
  fi
  pw=$(openssl rand -hex 24)
  printf "create role %s login password '%s';\n" "$ROLE" "$pw" | sudo -u postgres psql -q -v ON_ERROR_STOP=1
  sudo -u postgres createdb -O "$ROLE" "$DB"
  email_from=$(sudo grep -E '^EMAIL_FROM=' /opt/cardichu/.env || echo 'EMAIL_FROM="Cardichu Staging <noreply@localhost>"')
  (
    umask 077
    cat > "$ROOT/.env" <<EOF
# Staging: test data only, never real vendors. APP_ENV=staging tells search engines not to index it.
APP_ENV=staging
APP_URL=https://$STAGING_HOST
APP_SECRET=$(openssl rand -hex 32)
DATABASE_URL=postgres://$ROLE:$pw@127.0.0.1:5432/$DB
PAYMENT_PROVIDER=dev
EMAIL_PROVIDER=dev-outbox
$email_from
STORAGE_PROVIDER=local
STORAGE_DIR=$ROOT/storage/uploads
STAFF_REQUIRE_2FA=false
APP_TIMEZONE=America/Chicago
EOF
  )
  log "created database $DB, role $ROLE and $ROOT/.env"
else
  log "$ROOT/.env exists; left unchanged"
fi

SITE=/etc/nginx/sites-available/cardichu-staging
if [ ! -f "$SITE" ]; then
  sudo tee "$SITE" >/dev/null <<EOF
# Cardichu staging. Installed by deploy/setup-staging.sh; certbot adds TLS.
server {
  listen 80;
  server_name $STAGING_HOST;
  client_max_body_size 20m;
  add_header X-Robots-Tag "noindex, nofollow" always;
  location / {
    proxy_pass http://127.0.0.1:$PORT;
    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_set_header Connection '';
    proxy_buffering off;
    proxy_read_timeout 600s;
  }
}
EOF
  sudo ln -sf "$SITE" /etc/nginx/sites-enabled/cardichu-staging
  if ! sudo nginx -t 2>/dev/null; then sudo rm -f /etc/nginx/sites-enabled/cardichu-staging "$SITE"; log "nginx -t failed; site removed"; exit 1; fi
  sudo systemctl reload nginx
  log "nginx site for $STAGING_HOST added"
fi
if ! sudo test -d "/etc/letsencrypt/live/$STAGING_HOST"; then
  sudo certbot --nginx -d "$STAGING_HOST" --non-interactive --redirect --quiet
  log "HTTPS certificate issued for $STAGING_HOST"
fi
log "ready: https://$STAGING_HOST (serves 502 until the first deploy installs the app)"
REMOTE
