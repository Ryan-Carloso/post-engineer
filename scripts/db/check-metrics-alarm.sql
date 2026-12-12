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

create function pg_temp.published(p_id uuid, p_user uuid, p_published timestamptz)
returns void
language sql
as $$
  insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, media_kind, media_ref, published_at, publish_outcomes)
  values (p_id, '52222222-2222-2222-2222-222222222222', p_user, p_published, 'published', 'title', 'upload', p_id::text, p_published,
    '[{"provider": "instagram", "status": "published", "accountId": "ig-a", "postId": "m"}]');
$$;

create function pg_temp.plan(p_now timestamptz, p_fired boolean)
returns jsonb
language sql
as $$
  select public.plan_metrics_alarm('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', p_now, p_fired);
$$;

insert into public.user_profiles (id, access_until) values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2027-06-01T00:00:00Z'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', '2027-06-01T00:00:00Z');

insert into public.schedules (id, user_id, persona_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('52222222-2222-2222-2222-222222222222', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', null, array['instagram'], '{}', array['ig-a'], '{}', '{}', '{}');

insert into public.social_accounts (user_id, provider, provider_account_id, account_metadata, encrypted_tokens)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'instagram', 'ig-a', '{}', 'v1.x.x.x');

select pg_temp.expect_value(
  $$select pg_temp.plan('2026-12-01T00:00:00Z', false)->>'at'$$, null,
  'a user with no published post has no alarm');

select pg_temp.published('20000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-01T00:00:00Z');
select pg_temp.published('20000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-01T06:00:00Z');

select pg_temp.expect_value(
  $$select (pg_temp.plan('2026-12-01T07:00:00Z', false)->>'at')::timestamptz::text$$,
  '2026-12-04 00:00:00+00', 'the alarm is the earliest 3-day mark');

select pg_temp.expect_value(
  $$select (pg_temp.plan('2026-12-01T07:00:00Z', false)->>'version')$$,
  '3', 'each plan takes the next version');

select pg_temp.expect_value(
  $$select string_agg(right(post_id::text, 2) || '/' || metrics_window, ',' order by post_id)
    from public.find_user_post_metrics_due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-04T07:00:00Z', 50)$$,
  '01/3d,02/3d', 'both 3-day marks have passed at the first fire');

select pg_temp.expect_value(
  $$select count(*)::text from public.find_user_post_metrics_due('cccccccc-cccc-cccc-cccc-cccccccccccc', '2026-12-04T07:00:00Z', 50)$$,
  '0', 'the due list belongs to one user only');

insert into public.post_metrics_done (post_id, metrics_window) values
  ('20000000-0000-0000-0000-000000000001', '3d');

select pg_temp.expect_value(
  $$select (pg_temp.plan('2026-12-04T00:00:00Z', true)->>'at')::timestamptz::text$$,
  '2026-12-05 00:00:00+00', 'a pending mark hours later waits 24 h after the fire');

select pg_temp.expect_value(
  $$select metrics_alarm_fired_at::text from public.user_profiles where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'$$,
  '2026-12-04 00:00:00+00', 'the fire time is stored');

insert into public.post_metrics_done (post_id, metrics_window) values
  ('20000000-0000-0000-0000-000000000002', '3d');

select pg_temp.expect_value(
  $$select (pg_temp.plan('2026-12-05T00:00:00Z', true)->>'at')::timestamptz::text$$,
  '2026-12-08 00:00:00+00', 'the next mark is the 7-day mark');

insert into public.post_metrics_done (post_id, metrics_window) values
  ('20000000-0000-0000-0000-000000000001', '7d'),
  ('20000000-0000-0000-0000-000000000002', '7d');

select pg_temp.expect_value(
  $$select (pg_temp.plan('2026-12-08T07:00:00Z', true)->>'at')::timestamptz::text$$,
  '2026-12-29 00:00:00+00', 'then the 28-day mark');

select pg_temp.expect_value(
  $$select (pg_temp.plan('2026-12-29T00:00:00Z', true)->>'at')::timestamptz::text$$,
  '2026-12-30 00:00:00+00', 'an uncollected passed mark is retried a day later');

select pg_temp.expect_value(
  $$select string_agg(right(post_id::text, 2) || '/' || metrics_window, ',' order by post_id, metrics_window)
    from public.find_user_post_metrics_due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2027-01-02T00:00:00Z', 50)$$,
  '01/28d,02/28d', 'a mark five days past its window is still collected');

select pg_temp.expect_value(
  $$select string_agg(right(post_id::text, 2) || '/' || metrics_window, ',' order by post_id, metrics_window)
    from public.find_user_post_metrics_due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2028-06-01T00:00:00Z', 50)$$,
  '01/28d,02/28d', 'a mark a year and a half late has no cutoff');

select pg_temp.expect_value(
  $$select (pg_temp.plan('2027-01-02T00:00:00Z', true)->>'at')::timestamptz::text$$,
  '2027-01-03 00:00:00+00', 'a missed mark keeps the alarm armed instead of ending the chain');

insert into public.post_metrics_done (post_id, metrics_window) values
  ('20000000-0000-0000-0000-000000000001', '28d'),
  ('20000000-0000-0000-0000-000000000002', '28d');

select pg_temp.expect_value(
  $$select string_agg(right(post_id::text, 2) || '/' || metrics_window, ',' order by post_id, metrics_window)
    from public.find_user_post_metrics_due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2027-01-03T00:00:00Z', 50)$$,
  null, 'a collected mark leaves nothing due');

select pg_temp.expect_value(
  $$select (pg_temp.plan('2027-01-03T00:00:00Z', true)->>'at')$$,
  null, 'the last collected mark ends the chain');

select pg_temp.expect_value(
  $$select metrics_alarm_at::text from public.user_profiles where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'$$,
  null, 'the stored alarm time is cleared');

select pg_temp.expect_value(
  $$select public.plan_metrics_alarm('dddddddd-dddd-dddd-dddd-dddddddddddd', now(), false)->>'outcome'$$,
  'missing', 'an unknown user is reported missing');

select pg_temp.expect_value(
  $$select string_agg(right(post_id::text, 2), ',' order by post_id) from public.claim_post_metrics_refresh(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      '[{"post_id": "20000000-0000-0000-0000-000000000001", "provider": "instagram", "account_id": "ig-a", "external_id": "m"},
        {"post_id": "20000000-0000-0000-0000-000000000002", "provider": "instagram", "account_id": "ig-a", "external_id": "m"}]'::jsonb,
      '2026-12-10T00:00:00Z', interval '1 hour', false)$$,
  '01,02', 'new targets are claimed for a live read');

select pg_temp.expect_value(
  $$select count(*)::text from public.claim_post_metrics_refresh(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      '[{"post_id": "20000000-0000-0000-0000-000000000001", "provider": "instagram", "account_id": "ig-a", "external_id": "m"}]'::jsonb,
      '2026-12-10T00:00:30Z', interval '1 hour', false)$$,
  '0', 'a target claimed moments ago is not claimed twice');

update public.post_metrics_latest set fetched_at = '2026-12-10T00:00:10Z', views = 5
where post_id = '20000000-0000-0000-0000-000000000001';

select pg_temp.expect_value(
  $$select count(*)::text from public.claim_post_metrics_refresh(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      '[{"post_id": "20000000-0000-0000-0000-000000000001", "provider": "instagram", "account_id": "ig-a", "external_id": "m"}]'::jsonb,
      '2026-12-10T00:50:00Z', interval '1 hour', false)$$,
  '0', 'a reading younger than an hour is reused');

select pg_temp.expect_value(
  $$select count(*)::text from public.claim_post_metrics_refresh(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      '[{"post_id": "20000000-0000-0000-0000-000000000001", "provider": "instagram", "account_id": "ig-a", "external_id": "m"}]'::jsonb,
      '2026-12-10T01:10:00Z', interval '1 hour', true)$$,
  '1', 'the YouTube series has its own claim');

select pg_temp.expect_value(
  $$select count(*)::text from public.claim_post_metrics_refresh(
      'cccccccc-cccc-cccc-cccc-cccccccccccc',
      '[{"post_id": "20000000-0000-0000-0000-000000000001", "provider": "instagram", "account_id": "ig-a", "external_id": "x"}]'::jsonb,
      '2026-12-10T02:00:00Z', interval '1 hour', false)$$,
  '0', 'another user cannot add a reading to a post they do not own');

insert into public.post_metrics (post_id, user_id, provider, account_id, external_id, metrics_window)
values ('20000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'instagram', 'ig-a', 'old', '24h');

select pg_temp.expect_value(
  $$select count(*)::text from public.post_metrics where metrics_window = '24h' and post_id = '20000000-0000-0000-0000-000000000002'$$,
  '1', 'old 24h rows stay valid');

select pg_temp.expect_value(
  $$select has_function_privilege('authenticated', 'public.plan_metrics_alarm(uuid, timestamptz, boolean)', 'execute')::text$$,
  'false', 'authenticated cannot call plan_metrics_alarm');
select pg_temp.expect_value(
  $$select has_function_privilege('service_role', 'public.claim_post_metrics_refresh(uuid, jsonb, timestamptz, interval, boolean)', 'execute')::text$$,
  'true', 'service_role can call claim_post_metrics_refresh');

rollback;
