# syntax=docker/dockerfile:1.7
# Cardichu container images (multi-stage).
#   target "web" (default)  Next.js standalone server: small, non-root, HEALTHCHECK on /api/v1/health
#   target "tools"          production dependencies + sources: migrations, seed and the job worker (tsx)
# Production on EC2 does not run containers (see deploy/); these images serve local development, CI and any
# future container host. Configuration comes from the environment only, never baked into an image.
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG REVISION=unknown
RUN printf '%s\n' "$REVISION" > REVISION && npm run build

FROM ${NODE_IMAGE} AS tools
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 STORAGE_DIR=/app/storage/uploads NPM_CONFIG_UPDATE_NOTIFIER=false
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json tsconfig.json ./
COPY --chown=node:node drizzle ./drizzle
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node src ./src
USER node
# Default: the job worker. Migrations: `npx tsx scripts/migrate.ts`; sample data: `npx tsx scripts/seed.ts`.
CMD ["npx", "tsx", "scripts/worker.ts"]

FROM ${NODE_IMAGE} AS web
WORKDIR /app
# HOSTNAME must be 0.0.0.0: Docker sets it to the container id, and the standalone server binds to $HOSTNAME.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 STORAGE_DIR=/app/storage/uploads
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/REVISION ./REVISION
# Uploaded files live here; mount a volume on it so they survive container replacement.
RUN mkdir -p /app/storage/uploads && chown -R node:node /app/storage
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
