#!/bin/bash
# Runs once, when the database is first created. Each app gets its own login and
# database, so one app cannot read another's data.
set -e
psql -v ON_ERROR_STOP=1 -v pw="$SWIPESMART_DB_PASSWORD" -U postgres <<'SQL'
CREATE ROLE swipesmart LOGIN PASSWORD :'pw';
CREATE DATABASE swipesmart OWNER swipesmart;
REVOKE CONNECT ON DATABASE swipesmart FROM PUBLIC;
SQL
