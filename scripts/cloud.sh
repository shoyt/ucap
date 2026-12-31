#!/usr/bin/env bash
# Run from a Linux checkout. Only setup needs the npm registry.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(tr -d '[:space:]' < .node-version)
manager=$(node -p "require('./package.json').packageManager")
runtime="$PWD/.local/cloud-runtime"
case "${1:-check}" in
  setup|check) ;;
  *) echo "Usage: bash scripts/cloud.sh [setup|check]" >&2; exit 2 ;;
esac

matches() {
  [[ $(node --version) == "v$version" && npm@$(npm --version) == "$manager" ]]
}
if ! matches; then
  case "$(uname -sm)" in
    'Linux x86_64') arch=x64 ;;
    'Linux aarch64') arch=arm64 ;;
    *) echo "Install Node $version and $manager first." >&2; exit 1 ;;
  esac
  bin="$runtime/node_modules/node-linux-$arch/bin"
  export PATH="$bin:$runtime/node_modules/.bin:$PATH"
  if ! matches && [[ ${1:-check} == setup ]]; then
    mkdir -p "$runtime"
    # Bootstrap outside the workspace so its engine constraints apply only after setup.
    (cd "$runtime" && npm install --prefix "$runtime" --ignore-scripts --no-save \
      --no-package-lock --no-fund --no-audit --engine-strict=false \
      "node-linux-$arch@$version" "$manager")
    hash -r
  fi
fi
if ! matches; then
  echo "Expected Node $version and $manager. Run bash scripts/cloud.sh setup." >&2
  exit 1
fi
echo "Using Node $version and $manager"
if [[ ${1:-check} == setup ]]; then
  npm ci --ignore-scripts --no-audit
  exit 0
fi
npm run check
npm test
npm run build -w @ucap/web
