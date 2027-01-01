#!/usr/bin/env bash
set -euo pipefail

db_url="${1:?usage: check-video-scripts-cap-race.sh <db-url>}"
user_id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
persona_id="ffffffff-ffff-4fff-8fff-fffffffffff1"
workdir="$(mktemp -d)"
trap 'psql "$db_url" -q -v ON_ERROR_STOP=1 -c "delete from public.personas where id = '\''$persona_id'\'';" >/dev/null 2>&1 || true; rm -rf "$workdir"' EXIT

psql "$db_url" -q -v ON_ERROR_STOP=1 <<SQL
delete from public.personas where id = '$persona_id';
insert into public.personas (id, user_id, name) values ('$persona_id', '$user_id', 'Cap race');
insert into public.video_scripts (user_id, persona_id, title, hook, body, scene)
select '$user_id', '$persona_id', 'Race ' || n, 'h', 'b', '{}'
from generate_series(1, 499) as n;
SQL

(
  psql "$db_url" -q -At -v ON_ERROR_STOP=1 >"$workdir/first.out" 2>"$workdir/first.err" <<SQL
begin;
insert into public.video_scripts (user_id, persona_id, title, hook, body, scene)
values ('$user_id', '$persona_id', 'Race 500', 'h', 'b', '{}');
select pg_sleep(3);
commit;
SQL
) &
first_pid=$!
sleep 1

set +e
psql "$db_url" -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose >"$workdir/second.out" 2>"$workdir/second.err" <<SQL
insert into public.video_scripts (user_id, persona_id, title, hook, body, scene)
values ('$user_id', '$persona_id', 'Overflow', 'h', 'b', '{}');
SQL
second_status=$?
set -e

wait "$first_pid"

if [ "$second_status" -eq 0 ]; then
  echo "second concurrent insert unexpectedly succeeded past the script cap (194)" >&2
  exit 1
fi
if ! grep -q "VSL01" "$workdir/second.err"; then
  echo "second concurrent insert failed, but not with the cap error VSL01 (194):" >&2
  cat "$workdir/second.err" >&2
  exit 1
fi

count="$(psql "$db_url" -At -v ON_ERROR_STOP=1 -c "select count(*) from public.video_scripts where user_id = '$user_id'")"
if [ "$count" != "500" ]; then
  echo "expected exactly 500 scripts after the race, got ${count} (194)" >&2
  exit 1
fi
echo "concurrent inserts cannot pass the script cap: the second session waited for the lock and was refused with VSL01 at exactly 500 rows"
