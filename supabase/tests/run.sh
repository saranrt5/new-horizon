#!/usr/bin/env bash
# Applies every migration to a throwaway database, then runs schema_test.sql.
# Uses $DATABASE_URL when set (CI); otherwise starts a temporary local Postgres.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
migrations="$here/../migrations"

run_all() {
  local url="$1"
  psql "$url" -X -v ON_ERROR_STOP=1 -q -f "$here/supabase_roles.sql"
  for f in $(ls "$migrations"/*.sql | sort); do
    echo "applying $(basename "$f")"
    psql "$url" -X -v ON_ERROR_STOP=1 -q -f "$f"
  done
  psql "$url" -X -v ON_ERROR_STOP=1 -q -o /dev/null -f "$here/schema_test.sql" 2>&1 \
    | sed -E 's/^psql:[^ ]+ (NOTICE|ERROR): +//'
  return "${PIPESTATUS[0]}"
}

if [[ -n "${DATABASE_URL:-}" ]]; then
  run_all "$DATABASE_URL"
  exit $?
fi

bin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)"
[[ -z "$bin" ]] && bin="$(dirname "$(command -v initdb)")"
tmp="$(mktemp -d)"
pg_user="$(id -un)"
if [[ "$(id -u)" == "0" ]]; then
  chown -R postgres "$tmp"; pg_user=postgres
  as() { su postgres -s /bin/bash -c "$*"; }
else
  as() { bash -c "$*"; }
fi
cleanup() {
  if [[ -f "$tmp/data/postmaster.pid" ]]; then as "'$bin/pg_ctl' -D '$tmp/data' stop -m fast >/dev/null"; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
as "'$bin/initdb' -D '$tmp/data' -A trust -U '$pg_user' >/dev/null"
as "'$bin/pg_ctl' -D '$tmp/data' -o '-k $tmp -p 54329 -c listen_addresses=' -l '$tmp/log' -w start >/dev/null"
run_all "postgresql://$pg_user@/postgres?host=$tmp&port=54329"
