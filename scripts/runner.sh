#!/usr/bin/env bash
# Trusted host queue consumer. No Docker socket is mounted into a service.
set -euo pipefail
cd "$(dirname "$0")/.."
exec /usr/bin/python3 -I -B scripts/launcher.py --serve
