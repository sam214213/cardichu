#!/usr/bin/env bash
# Ship the current code to the EC2 server, build, migrate and restart.
# Usage: deploy/deploy.sh <public-ip> <ssh-key.pem> [--seed]
set -euo pipefail
HOST="$1"; KEY="$2"; SEED="${3:-}"
SSH="ssh -i $KEY -o StrictHostKeyChecking=accept-new ubuntu@$HOST"
cd "$(dirname "$0")/.."

tar czf /tmp/cardichu-release.tgz \
  --exclude=node_modules --exclude=.next --exclude=.env --exclude=backups --exclude='storage/uploads/*' \
  --exclude=e2e/screenshots --exclude=e2e/manual-test-accounts.json --exclude='*.tsbuildinfo' --exclude=docs/e2e-screenshots .
scp -i "$KEY" /tmp/cardichu-release.tgz deploy/server-setup.sh "ubuntu@$HOST:/tmp/"

$SSH "SEED='$SEED' bash -s" <<'REMOTE'
set -euo pipefail
# First deploy: set up the server, then generate secrets and .env on the server itself.
if [ ! -f /opt/cardichu/.env ]; then
  DB_PASS=$(openssl rand -hex 16)
  DB_PASS="$DB_PASS" bash /tmp/server-setup.sh
  cd /opt/cardichu
  IP=$(curl -s http://checkip.amazonaws.com)
  cat > .env <<EOF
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
  chmod 600 .env
fi
cd /opt/cardichu
tar xzf /tmp/cardichu-release.tgz -C /opt/cardichu
mkdir -p storage/uploads
npm ci --no-audit --no-fund
npm run db:migrate
[ "$SEED" = "--seed" ] && npm run db:seed
npm run build
sudo systemctl enable --now cardichu-web cardichu-worker
sudo systemctl restart cardichu-web cardichu-worker
sleep 5; curl -s -o /dev/null -w "local health: %{http_code}\n" http://127.0.0.1:3000/
REMOTE
