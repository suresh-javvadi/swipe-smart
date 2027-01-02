#!/bin/bash
# Saves the database to deploy/backups and keeps the newest 14.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p backups
file="backups/swipesmart-$(date +%Y%m%d-%H%M%S).dump"
trap 'rm -f "$file.part"' EXIT
docker compose exec -T db pg_dump -U postgres -Fc swipesmart > "$file.part"
# A dump that cannot be read back is not a backup.
docker compose exec -T db pg_restore --list < "$file.part" > /dev/null
mv "$file.part" "$file"
ls -1t backups/swipesmart-*.dump | tail -n +15 | xargs -r rm --
echo "Saved deploy/$file"
