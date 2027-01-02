#!/bin/bash
# Replaces everything in the server's database with a backup file:
#   ./restore.sh backups/some-file.dump
set -euo pipefail
cd "$(dirname "$0")"
file="${1:?Which backup file?}"
docker compose up -d --wait db
docker compose exec -T db pg_restore --list < "$file" > /dev/null
read -rp "This replaces ALL data in the server's database. Type yes to continue: " answer
[ "$answer" = yes ] || { echo "Nothing changed."; exit 1; }
docker compose stop app
db() { docker compose exec -T db "$@"; }
# Restored next to the live database and swapped in only once it is complete.
db psql -qU postgres -c 'DROP DATABASE IF EXISTS swipesmart_restoring' -c 'CREATE DATABASE swipesmart_restoring OWNER swipesmart'
if ! db pg_restore -U postgres -d swipesmart_restoring --no-owner --no-privileges --role=swipesmart --exit-on-error < "$file"; then
  docker compose start app || true
  echo "The restore failed. The old data is untouched."; exit 1
fi
db psql -qU postgres -v ON_ERROR_STOP=1 -c 'DROP DATABASE swipesmart WITH (FORCE)' -c 'ALTER DATABASE swipesmart_restoring RENAME TO swipesmart' -c 'REVOKE CONNECT ON DATABASE swipesmart FROM PUBLIC'
docker compose up -d --wait app
echo "Restored from $file"
