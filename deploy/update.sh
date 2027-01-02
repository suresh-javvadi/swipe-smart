#!/bin/bash
# Puts the newest code from GitHub live. The data stays; a backup is taken first.
set -euo pipefail
cd "$(dirname "$0")"
git pull --ff-only
docker compose build
./backup.sh
# On its own, while the old version still runs: if it fails, nothing is stopped.
docker compose run --rm migrate
docker compose up -d --wait app caddy
docker image prune -f > /dev/null
echo "Updated to: $(git log -1 --format='%h %s')"
