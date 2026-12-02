#!/usr/bin/env bash
# One-time setup for a fresh Ubuntu 24.04 EC2 instance: Node 22, PostgreSQL 16, Nginx, swap.
# Run as the ubuntu user with sudo: bash server-setup.sh
set -euo pipefail

# Swap: `next build` needs more than the 2 GB a t3.small has.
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

# Database and role (password is passed in by deploy.sh, never stored in the repo).
DB_PASS="${DB_PASS:?DB_PASS must be set}"
sudo -u postgres psql -tc "select 1 from pg_roles where rolname='cardichu_app'" | grep -q 1 \
  || sudo -u postgres psql -c "create role cardichu_app login password '${DB_PASS}'"
sudo -u postgres psql -tc "select 1 from pg_database where datname='cardichu'" | grep -q 1 \
  || sudo -u postgres psql -c "create database cardichu owner cardichu_app"

sudo mkdir -p /opt/cardichu && sudo chown ubuntu:ubuntu /opt/cardichu

# systemd services: web app and job worker.
sudo tee /etc/systemd/system/cardichu-web.service >/dev/null <<'EOF'
[Unit]
Description=Cardichu web
After=network.target postgresql.service
[Service]
User=ubuntu
WorkingDirectory=/opt/cardichu
EnvironmentFile=/opt/cardichu/.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm run start
Restart=always
[Install]
WantedBy=multi-user.target
EOF
sudo tee /etc/systemd/system/cardichu-worker.service >/dev/null <<'EOF'
[Unit]
Description=Cardichu job worker
After=network.target postgresql.service
[Service]
User=ubuntu
WorkingDirectory=/opt/cardichu
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm run jobs
Restart=always
[Install]
WantedBy=multi-user.target
EOF

# Nginx reverse proxy; buffering off so live-map Server-Sent Events stream through.
sudo tee /etc/nginx/sites-available/cardichu >/dev/null <<'EOF'
server {
  listen 80 default_server;
  client_max_body_size 20m;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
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
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl daemon-reload
echo "server setup done"
