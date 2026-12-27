begin;

create function pg_temp.expect_value(p_sql text, p_value text, p_label text)
returns void
language plpgsql
as $$
declare
  v_value text;
begin
  execute p_sql into v_value;
  if v_value is distinct from p_value then
    raise exception '% expected % but got %', p_label, p_value, v_value;
  end if;
end;
$$;

create function pg_temp.ledger_rows_scanned()
returns bigint
language sql
as $$
  select seq_tup_read
  from pg_stat_xact_user_tables
  where relid = 'public.publish_ledger'::regclass;
$$;

create function pg_temp.expect_no_ledger_scan(p_sql text, p_value text, p_label text)
returns void
language plpgsql
as $$
declare
  v_before bigint := pg_temp.ledger_rows_scanned();
  v_scanned bigint;
begin
  perform pg_temp.expect_value(p_sql, p_value, p_label);
  v_scanned := pg_temp.ledger_rows_scanned() - v_before;
  if v_scanned <> 0 then
    raise exception '% scanned % publish_ledger rows instead of using an index', p_label, v_scanned;
  end if;
end;
$$;

insert into public.user_profiles (id, access_until)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() + interval '30 days');

insert into public.publish_ledger (key, provider, account_id, user_id, status, created_at)
select 'other:' || i, 'youtube', 'acc', md5((i % 50)::text)::uuid,
  (array['published', 'in_progress', 'failed', 'unknown'])[1 + i % 4], now()
from generate_series(1, 10000) i;

insert into public.publish_ledger (key, provider, account_id, user_id, status, created_at)
values
  ('mine:published', 'youtube', 'acc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'published', now()),
  ('mine:in-progress', 'youtube', 'acc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'in_progress', now()),
  ('mine:failed', 'youtube', 'acc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'failed', now()),
  ('mine:unknown', 'youtube', 'acc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'unknown', now()),
  ('mine:last-month', 'youtube', 'acc', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'published',
    date_trunc('month', now() at time zone 'utc') at time zone 'utc' - interval '1 second');

analyze public.publish_ledger;

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('51111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['youtube'], array['yt-1'], '{}', '{}', '{}', '{}');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref)
values
  ('10000000-0000-0000-0000-000000000001', '51111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '2 hours', 'ready', 'title', 'description', 'upload', 'upload-1'),
  ('10000000-0000-0000-0000-000000000002', '51111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '1 hour', 'ready', 'title', 'description', 'upload', 'upload-2');

select pg_temp.expect_no_ledger_scan(
  $$select public.monthly_published_posts('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::text$$,
  '2', 'monthly_published_posts');

select pg_temp.expect_no_ledger_scan(
  $$select public.claim_next_publish_slot(now(), interval '30 minutes')->>'id'$$,
  '10000000-0000-0000-0000-000000000001', 'claim_next_publish_slot');

select pg_temp.expect_no_ledger_scan(
  $$select public.claim_publish_slot('10000000-0000-0000-0000-000000000002', 1000, now(), interval '30 minutes')->>'outcome'$$,
  'claimed', 'claim_publish_slot');

rollback;
