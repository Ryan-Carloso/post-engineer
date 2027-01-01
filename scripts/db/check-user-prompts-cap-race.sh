#!/usr/bin/env bash
set -euo pipefail

db_url="${1:?usage: check-user-prompts-cap-race.sh <db-url>}"
owner_id="dddddddd-dddd-4ddd-8ddd-dddddddddddd"
workdir="$(mktemp -d)"
trap 'psql "$db_url" -q -v ON_ERROR_STOP=1 -c "delete from public.user_prompts where owner_id = '\''$owner_id'\'';" >/dev/null 2>&1 || true; rm -rf "$workdir"' EXIT

psql "$db_url" -q -v ON_ERROR_STOP=1 <<SQL
delete from public.user_prompts where owner_id = '$owner_id';
insert into public.user_prompts (owner_id, slug, title, body)
select '$owner_id', 'race-' || g, 'Race ' || g, 'Body'
from generate_series(1, 199) as g;
SQL

(
  psql "$db_url" -q -At -v ON_ERROR_STOP=1 >"$workdir/first.out" 2>"$workdir/first.err" <<SQL
begin;
insert into public.user_prompts (owner_id, slug, title, body)
values ('$owner_id', 'race-200', 'Race 200', 'Body');
select pg_sleep(3);
commit;
SQL
) &
first_pid=$!
sleep 1

set +e
psql "$db_url" -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose >"$workdir/second.out" 2>"$workdir/second.err" <<SQL
insert into public.user_prompts (owner_id, slug, title, body)
values ('$owner_id', 'race-overflow', 'Overflow', 'Body');
SQL
second_status=$?
set -e

wait "$first_pid"

if [ "$second_status" -eq 0 ]; then
  echo "second concurrent insert unexpectedly succeeded past the per-user cap (188)" >&2
  cat "$workdir/second.out" >&2
  exit 1
fi
if ! grep -q "PLM01" "$workdir/second.err"; then
  echo "second concurrent insert failed, but not with the cap error PLM01 (188):" >&2
  cat "$workdir/second.err" >&2
  exit 1
fi

count="$(psql "$db_url" -At -v ON_ERROR_STOP=1 -c "
  select count(*) from public.user_prompts where owner_id = '$owner_id'")"
if [ "$count" != "200" ]; then
  echo "expected exactly 200 prompts after the race, got ${count} (188)" >&2
  exit 1
fi
echo "concurrent inserts cannot pass the per-user cap: the second session waited for the lock and was refused with PLM01 at exactly 200 rows"
