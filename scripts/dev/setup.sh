#!/usr/bin/env bash
# Creates (or recreates) a local database that looks enough like the Supabase
# project for the CRM to run: auth schema, migrations, RLS policies.
#
#   DATABASE_URL=postgresql://crm:crm@127.0.0.1:5432/crm_dev scripts/dev/setup.sh
#
# Everything in the named database is dropped, so it only accepts a local one.
set -euo pipefail
cd "$(dirname "$0")/../.."

: "${DATABASE_URL:?Set DATABASE_URL to a local database}"
case "$DATABASE_URL" in
  *@localhost:*|*@127.0.0.1:*) ;;
  *) echo "Refusing to reset a database that is not on this machine." >&2; exit 1 ;;
esac

name="${DATABASE_URL##*/}"
admin="${DATABASE_URL%/*}/postgres"
psql "$admin" -qc "drop database if exists \"$name\" with (force)" -c "create database \"$name\""
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qf scripts/dev/bootstrap.sql
node scripts/migrate.mjs
PGOPTIONS='-c client_min_messages=warning' psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qf supabase/policies.sql
echo "Ready: $name"
