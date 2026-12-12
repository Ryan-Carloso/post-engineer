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

insert into public.user_profiles (id, access_until) values
  ('e0000000-0000-4000-8000-0000000000ee', '2099-01-01T00:00:00Z');

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('e0000000-0000-4000-8000-0000000000cc', 'e0000000-0000-4000-8000-0000000000ee', array['youtube', 'instagram'], array['yt-1'], '{}', '{}', '{}', '{}');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description)
values ('e0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-0000000000cc', 'e0000000-0000-4000-8000-0000000000ee', '2030-01-01T10:00:00Z', 'pending', 'title', 'description');

select pg_temp.expect_value($$select coalesce(dispatch_at::text, 'null') || '/' || dispatch_version from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'null/1', 'a pending slot has no wake-up');

update public.scheduled_posts set status = 'ready' where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T10:00:00Z')::text || '/' || dispatch_version from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true/2', 'a ready slot without outcomes wakes at its publish time');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'status', 'retrying'))
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T10:00:00Z')::text || '/' || dispatch_version from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true/2', 'an alarm account without a next event keeps the publish time and the version');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'status', 'retrying', 'nextEventAt', '2030-01-01T09:00:00Z'))
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T09:00:00Z')::text || '/' || dispatch_version from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true/3', 'an earlier next event of an alarm account moves the wake-up');

update public.scheduled_posts
set dispatch_set_at = now()
where id = 'e0000000-0000-4000-8000-000000000001';
update public.scheduled_posts
set publish_outcomes = jsonb_build_array(jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'status', 'retrying', 'nextEventAt', '2030-01-01T09:00:00Z'))
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select dispatch_version || '/' || (dispatch_set_at is not null) from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, '3/true', 'rewriting the same outcomes keeps the version and the confirmation');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'status', 'retrying',
    'native', jsonb_build_object('network', 'youtube', 'remoteId', 'vid-1', 'publishAt', '2030-01-01T10:00:00Z', 'syncedVersion', 1, 'status', 'scheduled'),
    'nextEventAt', '2030-01-01T09:50:00Z'),
  jsonb_build_object('provider', 'instagram', 'accountId', 'ig-1', 'status', 'retrying')
)
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T09:50:00Z')::text || '/' || dispatch_version from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true/4', 'a mixed post wakes at the earliest of the native check and the publish time');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'status', 'retrying',
    'native', jsonb_build_object('network', 'youtube', 'remoteId', 'vid-1', 'publishAt', '2030-01-01T10:00:00Z', 'syncedVersion', 1, 'status', 'scheduled'),
    'nextEventAt', '2030-01-01T10:05:00Z'),
  jsonb_build_object('provider', 'fanvue', 'accountId', 'fv-1', 'status', 'retrying',
    'native', jsonb_build_object('network', 'fanvue', 'remoteId', 'post-1', 'publishAt', '2030-01-01T10:00:00Z', 'syncedVersion', 2, 'status', 'scheduled'),
    'nextEventAt', '2030-01-01T10:15:00Z')
)
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T10:05:00Z')::text from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true', 'a post whose accounts are all native skips the publish time');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'video', '', 'status', 'retrying', 'nextEventAt', '2030-01-01T09:07:00Z'),
  jsonb_build_object('provider', 'fanvue', 'accountId', 'fv-1', 'video', '', 'status', 'retrying', 'nextEventAt', '2030-01-01T09:07:00Z')
)
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T09:07:00Z')::text from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true', 'an all-native post seeded for its upload step wakes now, not at its publish time');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'video', '', 'status', 'retrying', 'nextEventAt', '2030-01-01T09:07:00Z'),
  jsonb_build_object('provider', 'instagram', 'accountId', 'ig-1', 'status', 'retrying')
)
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T09:07:00Z')::text from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true', 'a mixed post seeded for the youtube upload step wakes now and keeps the instagram account on the publish time');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'video', '', 'status', 'published', 'nextEventAt', '2030-01-01T09:07:00Z')
)
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T10:00:00Z')::text from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true', 'a seeded row that already published stops holding the wake-up at the upload step');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'status', 'retrying',
    'native', jsonb_build_object('network', 'youtube', 'remoteId', 'vid-1', 'publishAt', '2030-01-01T10:00:00Z', 'syncedVersion', 1, 'status', 'scheduled'),
    'nextEventAt', '2030-01-01T10:05:00Z'),
  jsonb_build_object('provider', 'instagram', 'accountId', 'ig-1', 'status', 'published', 'nextEventAt', '2029-12-31T00:00:00Z')
)
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T10:05:00Z')::text from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true', 'a finished account carries no pending event and does not pull the wake-up back');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'status', 'retrying',
    'native', jsonb_build_object('network', 'youtube', 'remoteId', 'vid-1', 'publishAt', '2030-01-01T10:00:00Z', 'syncedVersion', 1, 'status', 'scheduled'),
    'nextEventAt', 'not-a-time'),
  jsonb_build_object('provider', 'instagram', 'accountId', 'ig-1', 'status', 'retrying', 'nextEventAt', '2030-01-01T9')
)
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T10:00:00Z')::text from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true', 'a malformed next event is ignored instead of failing the write');

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  jsonb_build_object('provider', 'youtube', 'accountId', 'yt-1', 'status', 'retrying', 'nextEventAt', '2030-13-45T99:99:99Z'),
  jsonb_build_object('provider', 'instagram', 'accountId', 'ig-1', 'status', 'retrying')
)
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T10:00:00Z')::text from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true', 'an out-of-range next event falls back to the publish time');

update public.scheduled_posts
set publish_not_before = '2030-01-01T10:20:00Z'
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T10:20:00Z')::text from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'true', 'a retry floor after the publish time wins for an alarm account');

update public.scheduled_posts set status = 'awaiting_approval', publish_not_before = null
where id = 'e0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select coalesce(dispatch_at::text, 'null') from public.scheduled_posts where id = 'e0000000-0000-4000-8000-000000000001'$$, 'null', 'a held slot has no wake-up');

rollback;
