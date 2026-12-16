#!/usr/bin/env bash
# Blank database -> Supabase stand-in -> every migration twice -> security test.
# Works against docker compose (default) or any Postgres given in PGHOST/PGPORT.
set -euo pipefail
cd "$(dirname "$0")/.."
export PGHOST="${PGHOST:-localhost}" PGPORT="${PGPORT:-54329}" PGUSER="${PGUSER:-postgres}" PGPASSWORD="${PGPASSWORD:-postgres}"
psql="psql -v ON_ERROR_STOP=1 -q"
$psql -d postgres -c "drop database if exists pahun_check" -c "create database pahun_check"
$psql -d pahun_check -f supabase/tests/supabase-stub.sql > /dev/null
for run in 1 2; do
  for f in supabase/migrations/*.sql; do $psql -d pahun_check -f "$f" > /dev/null || { echo "Failed on run $run: $f"; exit 1; }; done
done
$psql -d pahun_check -f supabase/tests/rls.sql
