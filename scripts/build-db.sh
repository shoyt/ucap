#!/usr/bin/env bash
# Only reviewed packages enter the offline build context.
set -euo pipefail
cd "$(dirname "$0")/.."
case "$(docker info --format '{{.Architecture}}')" in
  x86_64|amd64) arch=x86_64 ;;
  aarch64|arm64) arch=aarch64 ;;
  *) echo "No reviewed PostgreSQL package set for this architecture" >&2; exit 1 ;;
esac
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/$arch"
grep "  $arch/" deploy/postgres.sha256 > "$tmp/packages.sha256"
[[ $(wc -l < "$tmp/packages.sha256") == 4 ]]
while read -r digest file; do
  [[ $file =~ ^$arch/[a-z0-9._-]+\.apk$ ]]
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 --max-time 90 \
    "https://dl-cdn.alpinelinux.org/alpine/v3.25/main/$file" -o "$tmp/$file"
done < "$tmp/packages.sha256"
(cd "$tmp" && sha256sum --strict -c packages.sha256)
docker build --network none -t ucap-db:1d -f deploy/postgres.Dockerfile "$tmp"
