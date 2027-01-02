#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(docker context show) == rootless ]]
python3 -I -B scripts/provision-synthetic-git.py
for ((i=0;i<20;i++)); do
  docker info >/dev/null 2>&1 && break
  sleep 1
done
docker info --format '{{json .SecurityOptions}}' | grep -F '"name=rootless"'
case "$(docker info --format '{{.Architecture}}')" in
  x86_64|amd64) arch=x86_64 ;;
  aarch64|arm64) arch=aarch64 ;;
  *) echo "No reviewed Alpine package set for this architecture" >&2; exit 1 ;;
esac
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/$arch"
grep "  $arch/" deploy/alpine.sha256 > "$tmp/packages.sha256"
[[ $(wc -l < "$tmp/packages.sha256") == 6 ]]
while read -r digest file; do
  [[ $file =~ ^$arch/[a-z0-9._-]+\.apk$ ]]
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 --max-time 90 \
    "https://dl-cdn.alpinelinux.org/alpine/v3.25/main/$file" -o "$tmp/$file"
done < "$tmp/packages.sha256"
(cd "$tmp" && sha256sum --strict -c packages.sha256)
docker build --network none -t ucap-db:1d -f deploy/postgres.Dockerfile "$tmp"
tar --exclude=node_modules --exclude=dist --exclude='.env*' --exclude='*.key' --exclude='*.pem' -cf - \
  .dockerignore .npmrc package*.json tsconfig*.json deploy/Dockerfile deploy/provision.mjs apps packages contracts |
  docker build --build-context patches="$tmp" -f deploy/Dockerfile -t ucap-local:1a -
mkdir -p .local
docker build --build-context patches="$tmp" --network none -t ucap-evaluator:1a evaluator
docker image inspect --format '{{.Id}}' ucap-evaluator:1a > .local/evaluator.id
