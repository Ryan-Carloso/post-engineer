#!/usr/bin/env bash
set -euo pipefail

db_url="${1:?usage: check-publish-claim-concurrency.sh <db-url>}"
slot_id="77777777-7777-7777-7777-777777777777"
fired_slot_id="77777777-7777-7777-7777-777777777778"
user_id="77777777-7777-7777-7777-777777777771"
schedule_id="77777777-7777-7777-7777-777777777772"
workdir="$(mktemp -d)"
trap 'psql "$db_url" -q -v ON_ERROR_STOP=1 -c "delete from public.scheduled_posts where user_id = '\''$user_id'\''; delete from public.publish_ledger where user_id = '\''$user_id'\''; delete from public.schedules where id = '\''$schedule_id'\''; delete from public.user_profiles where id = '\''$user_id'\'';" >/dev/null; rm -rf "$workdir"' EXIT

psql "$db_url" -q -v ON_ERROR_STOP=1 <<SQL
insert into public.user_profiles (id, access_until) values ('$user_id', now() + interval '30 days');
insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('$schedule_id', '$user_id', array['youtube'], array['yt-1'], '{}', '{}', '{}', '{}');
insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref)
values ('$slot_id', '$schedule_id', '$user_id', now() - interval '1 minute', 'ready', 'title', 'description', 'upload', '$slot_id');
SQL

race() {
  local claim_sql="$1"
  local second_sql="${2:-$1}"
  (psql "$db_url" -q -At -v ON_ERROR_STOP=1 <<SQL > "$workdir/first.out"
begin;
$claim_sql;
select pg_sleep(3);
commit;
SQL
) &
  local first_pid=$!
  sleep 1
  psql "$db_url" -q -At -v ON_ERROR_STOP=1 -c "$second_sql" > "$workdir/second.out"
  wait "$first_pid"
  head -n 1 "$workdir/first.out"
  head -n 1 "$workdir/second.out"
}

tick_claim="select coalesce(public.claim_next_publish_slot(now(), interval '30 minutes')->>'id', 'none')"
readarray -t tick < <(race "$tick_claim")
if [ "${tick[0]}" != "$slot_id" ] || [ "${tick[1]}" != "none" ]; then
  echo "expected exactly one tick session to claim the slot: first=${tick[0]} second=${tick[1]}" >&2
  exit 1
fi
echo "exactly one of two concurrent tick claims claimed the slot"

psql "$db_url" -q -v ON_ERROR_STOP=1 <<SQL
insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref)
values ('$fired_slot_id', '$schedule_id', '$user_id', now() - interval '1 minute', 'ready', 'title', 'description', 'image', 'slot-image.png');
SQL

fire_claim="select coalesce(public.claim_publish_slot('$fired_slot_id', (select dispatch_version from public.scheduled_posts where id = '$fired_slot_id'), now(), interval '6 minutes')->>'outcome', 'none')"
readarray -t fired < <(race "$fire_claim")
if [ "${fired[0]}" != "claimed" ] || [ "${fired[1]}" != "locked" ]; then
  echo "expected one fired claim to win and the other to see a locked row: first=${fired[0]} second=${fired[1]}" >&2
  exit 1
fi
echo "one of two concurrent fires claimed the slot and the other answered locked"

limit_slots() {
  psql "$db_url" -q -v ON_ERROR_STOP=1 <<SQL
delete from public.scheduled_posts where user_id = '$user_id';
insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref)
values
  ('$slot_id', '$schedule_id', '$user_id', now() - interval '2 minutes', 'ready', 'title', 'description', 'upload', '$slot_id'),
  ('$fired_slot_id', '$schedule_id', '$user_id', now() - interval '1 minute', 'ready', 'title', 'description', 'upload', '$fired_slot_id');
SQL
}

psql "$db_url" -q -v ON_ERROR_STOP=1 -c "insert into public.publish_ledger (key, provider, account_id, user_id, status) select 'publish:direct:limit-' || i || ':youtube:yt-1', 'youtube', 'yt-1', '$user_id', 'published' from generate_series(1, 999) i"

limit_slots
readarray -t tick < <(race "$tick_claim")
if [ "${tick[0]}" != "$slot_id" ] || [ "${tick[1]}" != "none" ]; then
  echo "expected one tick claim inside the monthly limit: first=${tick[0]} second=${tick[1]}" >&2
  exit 1
fi
echo "two concurrent tick claims at the monthly limit let one post through"

limit_slots
first_fire="select public.claim_publish_slot('$slot_id', 1000, now(), interval '6 minutes')->>'outcome'"
second_fire="select public.claim_publish_slot('$fired_slot_id', 1000, now(), interval '6 minutes')->>'outcome'"
readarray -t fired < <(race "$first_fire" "$second_fire")
if [ "${fired[0]}" != "claimed" ] || [ "${fired[1]}" != "monthly_limit_reached" ]; then
  echo "expected one fired claim inside the monthly limit: first=${fired[0]} second=${fired[1]}" >&2
  exit 1
fi
echo "two concurrent fires at the monthly limit let one post through"

limit_slots
direct_claim() {
  echo "select public.claim_direct_publish('$user_id', 60, 1000, (select jsonb_agg(jsonb_build_object('key', 'publish:direct:$1:youtube:yt-' || i, 'provider', 'youtube', 'account_id', 'yt-' || i, 'token', 't')) from generate_series(1, 2) i))->>'outcome'"
}
readarray -t direct < <(race "$(direct_claim race-1)" "$(direct_claim race-2)")
if [ "${direct[0]}" != "claimed" ] || [ "${direct[1]}" != "monthly_limit_reached" ]; then
  echo "expected one direct publish inside the monthly limit: first=${direct[0]} second=${direct[1]}" >&2
  exit 1
fi
echo "two concurrent direct publishes at the monthly limit let one post through"
