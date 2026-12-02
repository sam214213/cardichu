#!/usr/bin/env bash
# Sets up (or updates) pull-based deploys on a Cardichu host, so GitHub Actions can deploy without SSH access.
# GitHub's runners can't reach the host over SSH (the AWS security group only admits the owner's IP), so CI uploads
# each release over HTTPS instead and the host installs it. Run this from a machine that can SSH to the host:
#
#   deploy/setup-pull-deploy.sh <host> <ssh-key.pem>
#
# On the host it:
#   - installs the deploy receiver (deploy/receiver/) as the systemd service cardichu-deploy-receiver, on 127.0.0.1:9100
#   - writes /etc/cardichu/deploy-receiver.json: production, plus staging if deploy/setup-staging.sh created it
#   - creates a random shared secret per environment in /etc/cardichu/deploy-<env>.secret (an existing one is kept)
#   - routes POST https://<host>/__deploy to the receiver in every Cardichu nginx site, rate-limited
#   - makes nginx set X-Real-IP itself, so clients can't forge the address the app rate-limits logins by
# nginx changes are checked with `nginx -t`; if the check fails the previous files are restored.
#
# Then give GitHub each environment's secret without printing it (where `gh` is signed in), for example:
#   ssh -i <key> ubuntu@<host> 'sudo cat /etc/cardichu/deploy-production.secret' \
#     | gh secret set DEPLOY_WEBHOOK_SECRET --env production --repo <owner>/<repo>
set -Eeuo pipefail
HOST=${1:?usage: deploy/setup-pull-deploy.sh <host> <ssh-key.pem>}
KEY=${2:?usage: deploy/setup-pull-deploy.sh <host> <ssh-key.pem>}
cd "$(dirname "$0")/.."

scp -q -i "$KEY" -o BatchMode=yes deploy/receiver/server.mjs deploy/receiver/protocol.mjs \
  deploy/receiver/cardichu-deploy-receiver.service "ubuntu@$HOST:/tmp/"

ssh -i "$KEY" -o BatchMode=yes "ubuntu@$HOST" 'bash -s' <<'REMOTE'
set -Eeuo pipefail
log() { printf '[pull-deploy] %s\n' "$*"; }

# 1. Receiver code and config
sudo install -d -m 0755 /opt/cardichu-receiver
sudo install -m 0644 /tmp/server.mjs /tmp/protocol.mjs /opt/cardichu-receiver/
sudo install -d -m 0750 -o root -g ubuntu /etc/cardichu
envs=(production)
cfg='"production": { "secretFile": "/etc/cardichu/deploy-production.secret", "appRoot": "/opt/cardichu", "appPort": 3000, "servicePrefix": "cardichu" }'
if [ -d /opt/cardichu-staging ]; then
  envs+=(staging)
  cfg+=', "staging": { "secretFile": "/etc/cardichu/deploy-staging.secret", "appRoot": "/opt/cardichu-staging", "appPort": 3001, "servicePrefix": "cardichu-staging" }'
fi
printf '{\n  "listen": { "host": "127.0.0.1", "port": 9100 },\n  "spoolDir": "/var/lib/cardichu-deploy",\n  "maxBytes": 20971520,\n  "environments": { %s }\n}\n' "$cfg" \
  | sudo install -m 0640 -o root -g ubuntu /dev/stdin /etc/cardichu/deploy-receiver.json
for env in "${envs[@]}"; do
  f=/etc/cardichu/deploy-$env.secret
  if ! sudo test -s "$f"; then
    sudo sh -c "umask 077 && openssl rand -hex 32 > '$f'" && sudo chown ubuntu:ubuntu "$f"
    log "created a new secret for $env ($f)"
  fi
done
log "environments: ${envs[*]}"

# 2. Service
sudo install -m 0644 /tmp/cardichu-deploy-receiver.service /etc/systemd/system/cardichu-deploy-receiver.service
rm -f /tmp/server.mjs /tmp/protocol.mjs /tmp/cardichu-deploy-receiver.service
sudo systemctl daemon-reload
sudo systemctl enable cardichu-deploy-receiver >/dev/null 2>&1
sudo systemctl restart cardichu-deploy-receiver
for _ in $(seq 1 20); do
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:9100/__deploy || true)
  [ "$code" = 400 ] && break # 400 = up, and it refused a request without signed headers
  sleep 0.5
done
[ "$code" = 400 ] || { sudo journalctl -u cardichu-deploy-receiver -n 30 --no-pager; log "receiver did not start"; exit 1; }
log "receiver is running on 127.0.0.1:9100"

# 3. nginx: rate limit zone, the /__deploy location, and X-Real-IP in every Cardichu site
backup=$(mktemp -d)
created=()
# Remember a file's current content, or that it didn't exist, so a failed `nginx -t` can be undone exactly.
save() {
  local name
  name=$(printf '%s' "${1#/etc/nginx/}" | tr / %)
  if [ -f "$1" ]; then sudo cp "$1" "$backup/$name"; else created+=("$1"); fi
}
restore() {
  log "nginx -t failed; restoring the previous configuration"
  for f in "$backup"/*; do
    [ -e "$f" ] || continue
    sudo cp "$f" "/etc/nginx/$(basename "$f" | tr % /)"
  done
  for f in "${created[@]}"; do sudo rm -f "$f"; done
  sudo nginx -t && sudo systemctl reload nginx || true
  exit 1
}
for f in conf.d/cardichu-deploy-receiver.conf snippets/cardichu-deploy-receiver.conf; do save "/etc/nginx/$f"; done

sudo tee /etc/nginx/conf.d/cardichu-deploy-receiver.conf >/dev/null <<'EOF'
# Rate limit for POST /__deploy (snippets/cardichu-deploy-receiver.conf). Installed by deploy/setup-pull-deploy.sh.
limit_req_zone $binary_remote_addr zone=cardichu_deploy:1m rate=10r/m;
EOF
sudo tee /etc/nginx/snippets/cardichu-deploy-receiver.conf >/dev/null <<'EOF'
# Signed release uploads from CI -> deploy receiver on 127.0.0.1:9100. Installed by deploy/setup-pull-deploy.sh.
location = /__deploy {
  limit_req zone=cardichu_deploy burst=5 nodelay;
  limit_except POST { deny all; }
  client_max_body_size 20m;
  proxy_pass http://127.0.0.1:9100;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header Connection '';
  proxy_request_buffering off; # a forged request is refused from its headers, before the body is read
  proxy_buffering off;         # stream the deploy log back while it runs
  proxy_read_timeout 1200s;
  proxy_send_timeout 1200s;
}
EOF
for site in /etc/nginx/sites-available/cardichu /etc/nginx/sites-available/cardichu-staging; do
  [ -f "$site" ] || continue
  save "$site"
  if ! grep -q 'X-Real-IP' "$site"; then
    sudo sed -i 's#^\([[:space:]]*\)proxy_set_header Host \$host;#&\n\1proxy_set_header X-Real-IP $remote_addr;#' "$site"
    log "$site: nginx now sets X-Real-IP"
  fi
  if ! grep -q 'snippets/cardichu-deploy-receiver.conf' "$site"; then
    sudo sed -i '0,/^\([[:space:]]*\)location \/ {/s//\1include snippets\/cardichu-deploy-receiver.conf;\n&/' "$site"
    log "$site: routes /__deploy to the receiver"
  fi
done
sudo nginx -t 2>/dev/null || restore
sudo systemctl reload nginx
sudo rm -rf "$backup"
log "nginx reloaded"
REMOTE
echo "Done. Next: put each environment's secret into GitHub (see the comment at the top of this script)."
