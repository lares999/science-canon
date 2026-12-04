#!/usr/bin/env bash
# One-command production build for Cloudflare Pages / Vercel / any CI, straight from the repo:
#   1. regenerate web/public/data from the COMMITTED packs/ + bridges/ (never reads gitignored data/)
#   2. install web deps and build the static site into web/dist
# Cloudflare Pages:  build command  `bash web/scripts/build.sh`   output dir  `web/dist`
# Vercel:            see vercel.json at the repo root
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if ! command -v uv >/dev/null 2>&1; then
  echo "› installing uv"
  python3 -m pip install --quiet --user uv || pip install --quiet uv
  export PATH="$HOME/.local/bin:$PATH"
fi
export PYTHONUTF8=1
echo "› compiling packs + bridges → web/public/data"
uv run --frozen visvarupa compile --out web/public/data

cd web
# Run the pnpm pinned in web/package.json "packageManager" (the lockfile needs it), not whatever pnpm the host
# has preinstalled: corepack when it works, else npx.
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
PNPM_PIN="$(node -p "require('./package.json').packageManager")"
if corepack pnpm --version >/dev/null 2>&1; then PNPM="corepack pnpm"; else PNPM="npx --yes ${PNPM_PIN}"; fi
echo "› building web/dist with ${PNPM_PIN} ($(${PNPM} --version))"
${PNPM} install --frozen-lockfile
${PNPM} build
echo "✓ web/dist ready"
