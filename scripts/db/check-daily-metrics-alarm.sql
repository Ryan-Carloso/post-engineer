begin;

create function pg_temp.expect_alarm(p_user uuid, p_now timestamptz, p_fired boolean, p_at timestamptz, p_label text)
returns void
language plpgsql
as $$
declare
  v_at timestamptz;
begin
  v_at := (public.plan_metrics_alarm(p_user, p_now, p_fired)->>'at')::timestamptz;
  if v_at is distinct from p_at then
    raise exception '% expected % but got %', p_label, p_at, v_at;
  end if;
end;
$$;

create function pg_temp.slot(p_user uuid, p_day date)
returns timestamptz
language sql
as $$
  select (p_day::timestamp at time zone 'UTC') + interval '22 hours 45 minutes'
    + make_interval(mins => (abs(hashtext(p_user::text)::bigint) % 45)::integer);
$$;

insert into public.user_profiles (id) values
  ('aaaaaaaa-0000-4000-8000-000000000001'),
  ('aaaaaaaa-0000-4000-8000-000000000002'),
  ('aaaaaaaa-0000-4000-8000-000000000003');

insert into public.social_accounts (user_id, provider, provider_account_id, account_metadata, encrypted_tokens) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'instagram', 'ig', '{}', 'x'),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'instagram', 'ig', '{}', 'x');

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, times, linkedin_account_ids, bluesky_account_ids)
select ('bbbbbbbb-0000-4000-8000-00000000000' || n)::uuid, ('aaaaaaaa-0000-4000-8000-00000000000' || n)::uuid,
  '{instagram}', '{}', '{ig}', '{}', '{}', '{}'
from generate_series(1, 3) n;

insert into public.scheduled_posts (schedule_id, user_id, slot_at, status, published_at, publish_outcomes)
select ('bbbbbbbb-0000-4000-8000-00000000000' || n)::uuid, ('aaaaaaaa-0000-4000-8000-00000000000' || n)::uuid,
  p.at, 'published', p.at, '[{"provider":"instagram","accountId":"ig","status":"published","postId":"reel"}]'
from (values (1, timestamptz '2026-11-01 10:00+00'), (2, '2026-11-01 10:00+00'), (3, '2026-06-01 10:00+00')) p(n, at);

insert into public.post_metrics_done (post_id, metrics_window)
select sp.id, w from public.scheduled_posts sp cross join unnest(array['3d', '7d', '28d']) w
where sp.user_id::text like 'aaaaaaaa-0000-4000-8000-%';

select pg_temp.expect_alarm('aaaaaaaa-0000-4000-8000-000000000001', '2026-12-28 12:00+00', true,
  pg_temp.slot('aaaaaaaa-0000-4000-8000-000000000001', '2026-12-28'), 'a fire earlier in the day still reads the end of that day');
select pg_temp.expect_alarm('aaaaaaaa-0000-4000-8000-000000000001', '2026-12-28 22:30+00', false,
  pg_temp.slot('aaaaaaaa-0000-4000-8000-000000000001', '2026-12-28'), 'a publish just before the reading keeps it');
select pg_temp.expect_alarm('aaaaaaaa-0000-4000-8000-000000000001', '2026-12-28 23:45+00', false,
  '2026-12-28 23:45+00', 'a missed reading runs at once while the day lasts');
select pg_temp.expect_alarm('aaaaaaaa-0000-4000-8000-000000000001', '2026-12-28 23:46+00', true,
  pg_temp.slot('aaaaaaaa-0000-4000-8000-000000000001', '2026-12-29'), 'after the reading the next one is tomorrow');
select pg_temp.expect_alarm('aaaaaaaa-0000-4000-8000-000000000001', '2026-12-28 23:50+00', false,
  pg_temp.slot('aaaaaaaa-0000-4000-8000-000000000001', '2026-12-29'), 'a day is read once');
select pg_temp.expect_alarm('aaaaaaaa-0000-4000-8000-000000000002', '2026-12-28 12:00+00', false,
  null, 'a user without the account connected is not woken');
select pg_temp.expect_alarm('aaaaaaaa-0000-4000-8000-000000000003', '2026-12-28 12:00+00', false,
  null, 'a user who stopped publishing 90 days ago is not woken');

rollback;
