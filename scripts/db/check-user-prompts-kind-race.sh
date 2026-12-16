#!/usr/bin/env bash
set -euo pipefail

admin_url="${1:?usage: check-user-prompts-kind-race.sh <admin-db-url>}"
repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
scratch="pe_kind_race_$$"
workdir="$(mktemp -d)"

admin_no_query="${admin_url%%\?*}"
query_suffix=""
case "$admin_url" in
  *\?*) query_suffix="?${admin_url#*\?}" ;;
esac
scratch_url="${admin_no_query%/*}/${scratch}${query_suffix}"

cleanup() {
  psql "$admin_url" -q -v ON_ERROR_STOP=1 -c "drop database if exists ${scratch}" >/dev/null 2>&1 || true
  rm -rf "$workdir"
}
trap cleanup EXIT

psql "$admin_url" -q -v ON_ERROR_STOP=1 -c "drop database if exists ${scratch}" >/dev/null
psql "$admin_url" -q -v ON_ERROR_STOP=1 -c "create database ${scratch} template template0" >/dev/null

psql "$scratch_url" -q -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;
create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false);
create table if not exists storage.objects (id uuid primary key, bucket_id text, name text);
SQL

for migration in "$repo_root"/supabase/migrations/*.sql; do
  base="$(basename "$migration")"
  number="${base%%_*}"
  if (( 10#$number >= 141 )); then
    continue
  fi
  psql "$scratch_url" -q -v ON_ERROR_STOP=1 -f "$migration" >/dev/null || {
    echo "migration ${base} failed while building the scratch database" >&2
    exit 1
  }
done
echo "scratch database built from migrations 001-140"

psql "$scratch_url" -q -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
insert into public.user_prompts (id, owner_id, slug, title, body, updated_at)
values ('cccccccc-cccc-cccc-cccc-cccccccccc51', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'race-seed', 'Race Seed', 'Race body', timestamptz '2026-01-02 00:00:00+00');
SQL

(
  psql "$scratch_url" -q -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
begin;
lock table public.user_prompts in access exclusive mode;
select pg_sleep(14);
commit;
SQL
) &
holder_pid=$!

for _ in $(seq 1 20); do
  granted="$(psql "$scratch_url" -At -v ON_ERROR_STOP=1 -c "
    select count(*) from pg_locks
    where relation = 'public.user_prompts'::regclass
      and mode = 'AccessExclusiveLock' and granted" 2>/dev/null || echo 0)"
  [ "$granted" -ge 1 ] && break
  sleep 0.5
done
if [ "${granted:-0}" -lt 1 ]; then
  echo "holder session never acquired the AccessExclusiveLock" >&2
  exit 1
fi

psql "$scratch_url" -v ON_ERROR_STOP=1 -f "$repo_root/supabase/migrations/141_user-prompts-kind.sql" \
  >"$workdir/race.out" 2>&1 &
race_pid=$!
: >"$workdir/locks.out"
for _ in $(seq 1 60); do
  {
    echo "poll $(date +%T.%N) race_alive=$(kill -0 "$race_pid" 2>/dev/null && echo yes || echo no)"
    psql "$scratch_url" -At -v ON_ERROR_STOP=1 -c "
      select mode || ' granted=' || granted || ' pid=' || pid from pg_locks
      where relation = 'public.user_prompts'::regclass"
  } >>"$workdir/locks.out" 2>/dev/null || true
  if grep -q "granted=false" "$workdir/locks.out" && ! kill -0 "$race_pid" 2>/dev/null; then
    break
  fi
  sleep 0.25
done
set +e
wait "$race_pid"
race_status=$?
set -e

if [ "$race_status" -eq 0 ]; then
  echo "141 unexpectedly succeeded while user_prompts was exclusively locked" >&2
  exit 1
fi
if ! grep -qi "lock timeout" "$workdir/race.out" && ! grep -q "55P03" "$workdir/race.out"; then
  echo "141 failed against the holder, but not with a lock timeout:" >&2
  cat "$workdir/race.out" >&2
  exit 1
fi
if ! grep -q "granted=false" "$workdir/locks.out"; then
  echo "pg_locks polling never observed the waiting (not granted) lock:" >&2
  cat "$workdir/locks.out" >&2
  echo "--- race session output ---" >&2
  cat "$workdir/race.out" >&2
  exit 1
fi
echo "141 failed fast on lock_timeout while user_prompts was held (waiting lock observed in pg_locks)"

kind_count="$(psql "$scratch_url" -At -v ON_ERROR_STOP=1 -c "
  select count(*) from information_schema.columns
  where table_schema = 'public' and table_name = 'user_prompts' and column_name = 'kind'")"
if [ "$kind_count" != "0" ]; then
  echo "failed 141 left user_prompts.kind behind (count=${kind_count})" >&2
  exit 1
fi
echo "failed 141 rolled back atomically (no kind column left behind)"

wait "$holder_pid"

psql "$scratch_url" -q -v ON_ERROR_STOP=1 -f "$repo_root/supabase/migrations/141_user-prompts-kind.sql" >/dev/null
psql "$scratch_url" -q -v ON_ERROR_STOP=1 -f "$repo_root/supabase/migrations/141_user-prompts-kind.sql" >/dev/null
kind_value="$(psql "$scratch_url" -At -v ON_ERROR_STOP=1 -c "
  select kind || '|' || (updated_at = timestamptz '2026-01-02 00:00:00+00')::text
  from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc51'")"
if [ "$kind_value" != "general|true" ]; then
  echo "post-race backfill wrong: kind/updated_at = ${kind_value} (expected general|true)" >&2
  exit 1
fi
echo "141 applies cleanly after the holder commits (twice), backfilling kind=general with updated_at preserved"
