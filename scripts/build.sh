#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(docker context show) == rootless ]]
for ((i=0;i<20;i++)); do
  docker info >/dev/null 2>&1 && break
  sleep 1
done
docker info --format '{{json .SecurityOptions}}' | grep -F '"name=rootless"'
bash scripts/build-db.sh
tar --exclude=node_modules --exclude=dist --exclude='.env*' --exclude='*.key' --exclude='*.pem' -cf - \
  .dockerignore .npmrc package*.json tsconfig*.json deploy/Dockerfile deploy/provision.mjs apps packages contracts |
  docker build -f deploy/Dockerfile -t ucap-local:1a -
mkdir -p .local
docker build --network none -t ucap-evaluator:1a evaluator
docker image inspect --format '{{.Id}}' ucap-evaluator:1a > .local/evaluator.id
