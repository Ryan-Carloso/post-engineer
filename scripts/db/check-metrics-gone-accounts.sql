-- Behaviour check for 101_metrics-skip-gone-accounts.sql.
-- Run as a superuser after the migration chain, on a database whose
-- anon/authenticated/service_role roles exist (same fixture as
-- check-core-tables-rls.sql). Rolls the fixture back. Exits non-zero when an
-- assertion fails.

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

create function pg_temp.published(p_id uuid, p_outcomes jsonb)
returns void
language sql
as $$
  insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, media_kind, media_ref, published_at, publish_outcomes)
  values (p_id, '51111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '30 hours', 'published', 'title', 'upload', p_id::text, now() - interval '30 hours', p_outcomes);
$$;

create function pg_temp.connect(p_provider text, p_account text)
returns void
language sql
as $$
  insert into public.social_accounts (user_id, provider, provider_account_id, account_metadata, encrypted_tokens)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', p_provider, p_account, '{}', 'v1.x.x.x');
$$;

create function pg_temp.daily_due()
returns text
language sql
as $$
  select coalesce(string_agg(right(post_id::text, 2), ',' order by post_id), '')
  from public.find_post_metrics_daily_due(now(), 50);
$$;

create function pg_temp.windowed_due()
returns text
language sql
as $$
  select coalesce(string_agg(right(post_id::text, 2) || '/' || metrics_window, ',' order by post_id), '')
  from public.find_post_metrics_due(now(), 50);
$$;

insert into public.user_profiles (id, access_until) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() + interval '30 days');

insert into public.schedules (id, user_id, persona_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('51111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null, array['instagram'], '{}', array['ig-live'], '{}', '{}', '{}');

select pg_temp.connect('instagram', 'ig-live');

select pg_temp.published('10000000-0000-0000-0000-000000000001',
  '[{"provider": "instagram", "status": "published", "accountId": "ig-live", "postId": "m1"}]');
select pg_temp.published('10000000-0000-0000-0000-000000000002',
  '[{"provider": "instagram", "status": "published", "accountId": "ig-gone", "postId": "m2"}]');
select pg_temp.published('10000000-0000-0000-0000-000000000003',
  '[{"provider": "instagram", "status": "published", "accountId": "ig-gone", "postId": "m3"},
    {"provider": "instagram", "status": "published", "accountId": "ig-live", "postId": "m4"}]');
select pg_temp.published('10000000-0000-0000-0000-000000000004',
  '[{"provider": "instagram", "status": "failed", "accountId": "ig-live"}]');
select pg_temp.published('10000000-0000-0000-0000-000000000005',
  '[{"provider": "instagram", "status": "published", "postId": "m5"}]');
select pg_temp.published('10000000-0000-0000-0000-000000000006',
  '[{"provider": "youtube", "status": "published", "accountId": "unknown", "videoUrl": "https://youtu.be/v6"}]');
select pg_temp.published('10000000-0000-0000-0000-000000000007',
  '[{"provider": "linkedin", "status": "published", "accountId": "ig-live", "postId": "m7"}]');
select pg_temp.published('10000000-0000-0000-0000-000000000008', '{}');

select pg_temp.expect_value($$select pg_temp.daily_due()$$, '01,03',
  'daily: only posts with a connected target are due (gone account, failed outcome, no accountId, placeholder without a YouTube account, same id on another network, non-array outcomes are not)');
select pg_temp.expect_value($$select pg_temp.windowed_due()$$, '01/24h,03/24h',
  'windowed: only posts with a connected target are due');

select pg_temp.connect('instagram', 'ig-gone');
select pg_temp.expect_value($$select pg_temp.daily_due()$$, '01,02,03',
  'daily: a reconnected account makes its post due again on the same day');
select pg_temp.expect_value($$select pg_temp.windowed_due()$$, '01/24h,02/24h,03/24h',
  'windowed: a reconnected account makes its post due again inside the window');

select pg_temp.connect('youtube', 'unknown');
select pg_temp.expect_value($$select pg_temp.daily_due()$$, '01,02,03',
  'a placeholder YouTube account row never matches a placeholder outcome');

select pg_temp.connect('youtube', 'UC-real');
select pg_temp.expect_value($$select pg_temp.daily_due()$$, '01,02,03,06',
  'a placeholder YouTube outcome matches any real YouTube account of the owner');

insert into public.post_metrics_daily_attempts (post_id, snapshot_date)
values ('10000000-0000-0000-0000-000000000001', (now() at time zone 'UTC')::date);
select pg_temp.expect_value($$select pg_temp.daily_due()$$, '02,03,06',
  'daily: the attempt marker still removes a post for the day');

insert into public.post_metrics_done (post_id, metrics_window)
values ('10000000-0000-0000-0000-000000000001', '24h');
select pg_temp.expect_value($$select pg_temp.windowed_due()$$, '02/24h,03/24h,06/24h',
  'windowed: the done marker still removes a post for the window');

delete from public.social_accounts where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
select pg_temp.expect_value($$select pg_temp.daily_due()$$, '',
  'daily: no post is due once every account is gone');

select pg_temp.expect_value(
  $$select has_function_privilege('anon', 'public.post_metrics_outcome_connected(uuid, jsonb)', 'execute')::text$$,
  'false', 'anon cannot call post_metrics_outcome_connected');
select pg_temp.expect_value(
  $$select has_function_privilege('authenticated', 'public.find_post_metrics_daily_due(timestamptz, integer)', 'execute')::text$$,
  'false', 'authenticated cannot call find_post_metrics_daily_due');
select pg_temp.expect_value(
  $$select has_function_privilege('service_role', 'public.find_post_metrics_due(timestamptz, integer)', 'execute')::text$$,
  'true', 'service_role can call find_post_metrics_due');

rollback;
