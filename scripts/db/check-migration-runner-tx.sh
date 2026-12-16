#!/usr/bin/env bash
set -euo pipefail

db_url="${1:-${MIGRATION_TX_DB_URL:-}}"
repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
probe_file="$repo_root/supabase/migrations/999_migration-runner-tx-probe.sql"

cleanup() {
  rm -f "$probe_file"
}
trap cleanup EXIT

if ! command -v supabase >/dev/null 2>&1 || [ -z "$db_url" ]; then
  if [ "${MIGRATION_RUNNER_TX_SKIP:-0}" = "1" ]; then
    echo "SKIP: supabase CLI or db url unavailable (MIGRATION_RUNNER_TX_SKIP=1); transactional rollback NOT proven" >&2
    exit 0
  fi
  echo "usage: check-migration-runner-tx.sh <db-url> (supabase CLI required on PATH)" >&2
  exit 1
fi

cat >"$probe_file" <<'SQL'
create table public.migration_runner_tx_probe (id integer not null);
do $$
begin
  raise exception 'migration runner tx probe: roll this back';
end;
$$;
SQL

workdir="$(mktemp -d)"
trap 'cleanup; rm -rf "$workdir"' EXIT

set +e
(cd "$repo_root" && supabase db push --yes --db-url "$db_url") >"$workdir/push.out" 2>&1
push_status=$?
set -e
if [ "$push_status" -eq 0 ]; then
  echo "probe push unexpectedly succeeded; the runner did not fail the raising migration" >&2
  cat "$workdir/push.out" >&2
  exit 1
fi
echo "probe push failed as expected (exit ${push_status})"

probe_table="$(psql "$db_url" -At -v ON_ERROR_STOP=1 -c "select coalesce(to_regclass('public.migration_runner_tx_probe')::text, '')")"
if [ -n "$probe_table" ]; then
  echo "probe table survived the failed push (${probe_table}); the runner is NOT transactional per file" >&2
  exit 1
fi
echo "probe table is absent after the failed push (rolled back with its file)"

recorded="$(psql "$db_url" -At -v ON_ERROR_STOP=1 -c "
  select count(*) from supabase_migrations.schema_migrations where version like '999%'")"
if [ "$recorded" != "0" ]; then
  echo "failed probe stayed in schema_migrations (count=${recorded})" >&2
  exit 1
fi
echo "no 999 version was recorded in schema_migrations"

rm -f "$probe_file"
(cd "$repo_root" && supabase db push --yes --db-url "$db_url") >"$workdir/repush.out" 2>&1
echo "follow-up push without the probe succeeds; transactional rollback proven"
