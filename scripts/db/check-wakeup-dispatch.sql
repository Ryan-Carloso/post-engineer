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
  ('a0000000-0000-4000-8000-0000000000aa', '2099-01-01T00:00:00Z'),
  ('b0000000-0000-4000-8000-0000000000bb', '2020-01-01T00:00:00Z');

update public.user_profiles
set access_until = '2020-01-01T00:00:00Z', subscription_status = null
where id = 'b0000000-0000-4000-8000-0000000000bb';

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values
  ('c0000000-0000-4000-8000-0000000000cc', 'a0000000-0000-4000-8000-0000000000aa', array['youtube'], array['yt-1'], '{}', '{}', '{}', '{}'),
  ('c0000000-0000-4000-8000-0000000000dd', 'b0000000-0000-4000-8000-0000000000bb', array['youtube'], array['yt-2'], '{}', '{}', '{}', '{}');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description)
values ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-0000000000cc', 'a0000000-0000-4000-8000-0000000000aa', '2030-01-01T10:00:00Z', 'pending', 'title', 'description');

select pg_temp.expect_value($$select coalesce(dispatch_at::text, 'null') || '/' || dispatch_version from public.scheduled_posts where id = 'd0000000-0000-4000-8000-000000000001'$$, 'null/1', 'a pending slot has no wake-up and version 1');

update public.scheduled_posts set status = 'ready' where id = 'd0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select (dispatch_at = '2030-01-01T10:00:00Z')::text || '/' || dispatch_version from public.scheduled_posts where id = 'd0000000-0000-4000-8000-000000000001'$$, 'true/2', 'a ready slot wakes at slot_at and bumps the version');

update public.scheduled_posts set dispatch_set_at = now() where id = 'd0000000-0000-4000-8000-000000000001';
update public.scheduled_posts set title = 'changed' where id = 'd0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select dispatch_version || '/' || (dispatch_set_at is not null) from public.scheduled_posts where id = 'd0000000-0000-4000-8000-000000000001'$$, '2/true', 'an edit that cannot move the wake-up keeps version and confirmation');

update public.scheduled_posts set slot_at = '2030-01-01T11:00:00Z' where id = 'd0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select dispatch_version || '/' || (dispatch_set_at is null) from public.scheduled_posts where id = 'd0000000-0000-4000-8000-000000000001'$$, '3/true', 'moving slot_at bumps the version and clears the confirmation');

select pg_temp.expect_value($$select public.claim_publish_slot('d0000000-0000-4000-8000-000000000001', 3, '2030-01-01T10:30:00Z', interval '6 minutes')->>'outcome'$$, 'not_due', 'a fire before dispatch_at is not due');
select pg_temp.expect_value($$select public.claim_publish_slot('d0000000-0000-4000-8000-000000000001', 2, '2030-01-01T12:00:00Z', interval '6 minutes')->>'outcome'$$, 'stale', 'a fire with an older version is stale');
select pg_temp.expect_value($$select public.claim_publish_slot('d0000000-0000-4000-8000-000000000001', 3, '2030-01-01T11:00:01Z', interval '6 minutes')->>'outcome'$$, 'claimed', 'a current, due fire claims the slot');
select pg_temp.expect_value($$select status || '/' || (dispatch_at = '2030-01-01T11:06:01Z') || '/' || dispatch_version || '/' || dispatch_hops from public.scheduled_posts where id = 'd0000000-0000-4000-8000-000000000001'$$, 'publishing/true/4/0', 'a claim moves the wake-up to lease expiry as the watchdog');
select pg_temp.expect_value($$select public.claim_publish_slot('d0000000-0000-4000-8000-000000000001', 4, '2030-01-01T11:02:00Z', interval '6 minutes')->>'outcome'$$, 'not_due', 'a duplicate fire inside the lease is not due');
select pg_temp.expect_value($$select public.claim_publish_slot('d0000000-0000-4000-8000-000000000001', 4, '2030-01-01T11:07:00Z', interval '6 minutes')->>'outcome'$$, 'claimed', 'the watchdog fire resumes the slot');
select pg_temp.expect_value($$select dispatch_hops::text from public.scheduled_posts where id = 'd0000000-0000-4000-8000-000000000001'$$, '1', 'a resumed claim counts a hop');

update public.scheduled_posts set status = 'published', publish_not_before = null where id = 'd0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value($$select coalesce(dispatch_at::text, 'null') from public.scheduled_posts where id = 'd0000000-0000-4000-8000-000000000001'$$, 'null', 'a published slot has no wake-up');
select pg_temp.expect_value($$select public.claim_publish_slot('d0000000-0000-4000-8000-000000000001', 99, '2030-01-02T00:00:00Z', interval '6 minutes')->>'outcome'$$, 'not_claimable', 'a published slot is never claimed again');
select pg_temp.expect_value($$select public.claim_publish_slot('d0000000-0000-4000-8000-0000000000ff', 1, now(), interval '6 minutes')->>'outcome'$$, 'missing', 'an unknown slot is missing');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description)
values ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-0000000000dd', 'b0000000-0000-4000-8000-0000000000bb', '2029-01-01T10:00:00Z', 'ready', 'title', 'description');
select pg_temp.expect_value($$select public.claim_publish_slot('d0000000-0000-4000-8000-000000000002', 1, '2030-01-01T00:00:00Z', interval '6 minutes')->>'outcome'$$, 'access_lapsed', 'an owner without access is not claimed');
select pg_temp.expect_value($$select public.expire_inactive_slot('d0000000-0000-4000-8000-000000000002', '2030-01-01T00:00:00Z')->>'id'$$, 'd0000000-0000-4000-8000-000000000002', 'the lapsed slot is expired');
select pg_temp.expect_value($$select status || '/' || coalesce(dispatch_at::text, 'null') from public.scheduled_posts where id = 'd0000000-0000-4000-8000-000000000002'$$, 'expired/null', 'an expired slot has no wake-up');

select pg_temp.expect_value($$select public.claim_activity_hook('a0000000-0000-4000-8000-0000000000aa', '2030-01-01T00:00:00Z', interval '1 hour')::text$$, 'true', 'the first activity claims the hook');
select pg_temp.expect_value($$select public.claim_activity_hook('a0000000-0000-4000-8000-0000000000aa', '2030-01-01T00:30:00Z', interval '1 hour')::text$$, 'false', 'a second activity inside the hour does not');
select pg_temp.expect_value($$select public.claim_activity_hook('a0000000-0000-4000-8000-0000000000aa', '2030-01-01T01:00:00Z', interval '1 hour')::text$$, 'true', 'an activity after the hour claims it again');

rollback;
