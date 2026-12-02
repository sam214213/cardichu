#!/usr/bin/env bash
# One-time provisioning of a fresh Ubuntu 24.04 EC2 instance: Node 22, PostgreSQL 16, Nginx, swap, systemd units.
# Run as the ubuntu user (passwordless sudo): DB_PASS=... UNIT_SRC=<dir with the .service files> bash server-setup.sh
# deploy/deploy.sh calls it automatically on a host that has no /opt/cardichu/.env yet.
# Safe to re-run: it never overwrites an existing nginx site (certbot adds TLS to that file) or database.
set -euo pipefail
UNIT_SRC="${UNIT_SRC:-$(cd "$(dirname "$0")" && pwd)/systemd}"

# Swap: a t3.small has 2 GB RAM; npm installs and the app together can exceed it.
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

sudo apt-get update -y
sudo apt-get install -y ca-certificates curl gnupg nginx postgresql postgresql-contrib
if ! command -v node >/dev/null || ! node -v | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

# Database and role (the password is passed in by deploy.sh and only stored in /opt/cardichu/.env).
DB_PASS="${DB_PASS:?DB_PASS must be set}"
sudo -u postgres psql -tc "select 1 from pg_roles where rolname='cardichu_app'" | grep -q 1 \
  || sudo -u postgres psql -c "create role cardichu_app login password '${DB_PASS}'"
sudo -u postgres psql -tc "select 1 from pg_database where datname='cardichu'" | grep -q 1 \
  || sudo -u postgres psql -c "create database cardichu owner cardichu_app"

# App root: releases/ and current are managed by deploy/remote-deploy.sh; .env and storage/ persist across releases.
sudo mkdir -p /opt/cardichu && sudo chown ubuntu:ubuntu /opt/cardichu
mkdir -p /opt/cardichu/releases /opt/cardichu/storage/uploads

# systemd units for the web app and the job worker (they run /opt/cardichu/current; remote-deploy.sh enables them).
for s in cardichu-web cardichu-worker; do
  sudo install -m 0644 "$UNIT_SRC/$s.service" "/etc/systemd/system/$s.service"
done
sudo systemctl daemon-reload

# Nginx reverse proxy. Buffering off so the live-map Server-Sent Events stream through.
# X-Real-IP is what the app uses for rate limits; X-Forwarded-For can be forged by the client.
if [ ! -f /etc/nginx/sites-available/cardichu ]; then
  sudo tee /etc/nginx/sites-available/cardichu >/dev/null <<'EOF'
server {
  listen 80 default_server;
  client_max_body_size 20m;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection '';
    proxy_buffering off;
    proxy_read_timeout 600s;
  }
}
EOF
  sudo ln -sf /etc/nginx/sites-available/cardichu /etc/nginx/sites-enabled/cardichu
  sudo rm -f /etc/nginx/sites-enabled/default
else
  echo "nginx site already exists; left unchanged (it may contain certbot's TLS settings)"
fi
sudo nginx -t && sudo systemctl reload nginx
echo "server setup done. For HTTPS: sudo certbot --nginx -d <your-domain>"
