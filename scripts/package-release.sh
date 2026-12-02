#!/usr/bin/env bash
# Packages a production build (after `npm run build`) into the tarball that deploy/remote-deploy.sh installs.
# The server only runs `npm ci --omit=dev` on it; nothing is compiled there.
#
# Usage: scripts/package-release.sh <revision> [output.tgz]     (default output: release/cardichu-release.tgz)
set -euo pipefail
cd "$(dirname "$0")/.."

REVISION="${1:?usage: scripts/package-release.sh <revision> [output.tgz]}"
OUT="${2:-release/cardichu-release.tgz}"

[ -f .next/BUILD_ID ] || { echo "No production build (.next/BUILD_ID). Run npm run build first." >&2; exit 1; }
[ -d .next/standalone ] && { echo "This build used NEXT_OUTPUT=standalone (Docker). Rebuild without it." >&2; exit 1; }

printf '%s\n' "$REVISION" > REVISION     # read by GET /api/v1/health, so a deploy can verify what is running
mkdir -p "$(dirname "$OUT")"

# COPYFILE_DISABLE stops macOS tar from adding AppleDouble "._*" files (earlier deploys copied them to the server).
# src/ and tsconfig.json are needed at runtime: the job worker and migrations run TypeScript through tsx.
COPYFILE_DISABLE=1 tar -czf "$OUT" \
  --exclude='._*' --exclude='.DS_Store' --exclude='.next/cache' \
  REVISION package.json package-lock.json next.config.mjs tsconfig.json .next public drizzle scripts src deploy

echo "Packaged $REVISION -> $OUT ($(du -h "$OUT" | cut -f1))"
