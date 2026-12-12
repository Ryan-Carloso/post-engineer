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

insert into public.user_profiles (id, access_until, subscription_status) values
  ('f0000000-0000-4000-8000-0000000000ee', '2031-01-01T00:00:00Z', 'canceled'),
  ('f0000000-0000-4000-8000-0000000000ff', '2099-01-01T00:00:00Z', 'active');

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values
  ('f0000000-0000-4000-8000-0000000000cc', 'f0000000-0000-4000-8000-0000000000ee', array['youtube', 'fanvue'], array['yt-1'], '{}', '{}', '{}', '{}'),
  ('f0000000-0000-4000-8000-0000000000dd', 'f0000000-0000-4000-8000-0000000000ff', array['youtube'], array['yt-2'], '{}', '{}', '{}', '{}');

create function pg_temp.native_outcomes() returns jsonb
language sql
as $$
  select jsonb_build_array(
    jsonb_build_object(
      'provider', 'youtube', 'accountId', 'yt-1', 'video', '', 'status', 'scheduled',
      'native', jsonb_build_object('network', 'youtube', 'remoteId', 'vid-1', 'publishAt', '2031-05-06T12:15:00Z', 'syncedVersion', 1, 'status', 'scheduled'),
      'nextEventAt', '2031-05-06T12:00:00Z'
    ),
    jsonb_build_object(
      'provider', 'fanvue', 'accountId', 'fv-1', 'video', '', 'status', 'scheduled',
      'native', jsonb_build_object('network', 'fanvue', 'remoteId', 'post-1', 'publishAt', '2031-05-06T12:15:00Z', 'syncedVersion', 1, 'status', 'scheduled'),
      'nextEventAt', '2031-05-06T12:00:00Z'
    )
  );
$$;

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref, publish_outcomes)
values
  ('f0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-0000000000cc', 'f0000000-0000-4000-8000-0000000000ee', '2031-05-06T12:15:00Z', 'ready', 'native', 'lapsed', 'upload', 'clip-1.mp4', pg_temp.native_outcomes()),
  ('f0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-0000000000cc', 'f0000000-0000-4000-8000-0000000000ee', '2031-05-06T12:15:00Z', 'ready', 'native', 'lapsed sweep', 'upload', 'clip-2.mp4', pg_temp.native_outcomes()),
  ('f0000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-0000000000cc', 'f0000000-0000-4000-8000-0000000000ee', '2031-05-06T12:15:00Z', 'publishing', 'native', 'lapsed publishing', 'upload', 'clip-3.mp4', pg_temp.native_outcomes()),
  ('f0000000-0000-4000-8000-000000000004', 'f0000000-0000-4000-8000-0000000000dd', 'f0000000-0000-4000-8000-0000000000ff', '2031-05-06T12:15:00Z', 'ready', 'native', 'still paying', 'upload', 'clip-4.mp4', pg_temp.native_outcomes()),
  ('f0000000-0000-4000-8000-000000000005', 'f0000000-0000-4000-8000-0000000000cc', 'f0000000-0000-4000-8000-0000000000ee', '2031-05-06T11:00:00Z', 'ready', 'native', 'lapsed and due', 'upload', 'clip-5.mp4', pg_temp.native_outcomes()),
  ('f0000000-0000-4000-8000-000000000006', 'f0000000-0000-4000-8000-0000000000cc', 'f0000000-0000-4000-8000-0000000000ee', '2031-05-06T13:00:00Z', 'ready', 'native', 'lapsed and later', 'upload', 'clip-6.mp4', pg_temp.native_outcomes()),
  ('f0000000-0000-4000-8000-000000000007', 'f0000000-0000-4000-8000-0000000000dd', 'f0000000-0000-4000-8000-0000000000ff', '2031-05-06T12:15:00Z', 'ready', 'native', 'still paying at the check', 'upload', 'clip-7.mp4', pg_temp.native_outcomes());

select pg_temp.expect_value($$select (dispatch_at = '2031-05-06T12:00:00Z')::text from public.scheduled_posts where id = 'f0000000-0000-4000-8000-000000000001'$$, 'true', 'the access check wakes the slot 15 minutes before it publishes');

select pg_temp.expect_value(
  $$select (public.claim_publish_slot('f0000000-0000-4000-8000-000000000001', 1, '2031-05-06T12:00:00Z', '6 minutes'))->>'outcome'$$,
  'access_lapsed',
  'a claim at the access check of a lapsed owner is refused'
);
select pg_temp.expect_value(
  $$select (public.claim_publish_slot('f0000000-0000-4000-8000-000000000001', 1, '2031-05-06T12:00:00Z', '6 minutes'))#>'{slot,publish_outcomes,0,native}'->>'remoteId'$$,
  'vid-1',
  'the refused claim carries the scheduled item to delete'
);
select pg_temp.expect_value(
  $$select (public.claim_publish_slot('f0000000-0000-4000-8000-000000000001', 1, '2031-05-06T12:00:00Z', '6 minutes'))#>'{slot,schedules}'->>'id'$$,
  'f0000000-0000-4000-8000-0000000000cc',
  'the refused claim carries the schedule of the slot'
);
select pg_temp.expect_value($$select status from public.scheduled_posts where id = 'f0000000-0000-4000-8000-000000000001'$$, 'ready', 'a refused claim does not move the slot to publishing');

select pg_temp.expect_value(
  $$select (public.claim_publish_slot('f0000000-0000-4000-8000-000000000004', 1, '2031-05-06T12:00:00Z', '6 minutes'))->>'outcome'$$,
  'claimed',
  'a claim with access still claims the slot'
);
select pg_temp.expect_value($$select status from public.scheduled_posts where id = 'f0000000-0000-4000-8000-000000000004'$$, 'publishing', 'a claimed slot moves to publishing');

select pg_temp.expect_value(
  $$select (public.expire_inactive_slot('f0000000-0000-4000-8000-000000000001', '2031-05-06T12:00:00Z'))->>'id'$$,
  'f0000000-0000-4000-8000-000000000001',
  'a ready slot expires at the access check, before its slot_at'
);
select pg_temp.expect_value(
  $$select status || '/' || coalesce(publish_not_before::text, 'null') || '/' || coalesce(dispatch_at::text, 'null') from public.scheduled_posts where id = 'f0000000-0000-4000-8000-000000000001'$$,
  'expired/null/null',
  'an expired slot keeps no wake-up and no retry floor'
);

select pg_temp.expect_value(
  $$select (public.expire_inactive_slot('f0000000-0000-4000-8000-000000000003', '2031-05-06T12:00:00Z'))->>'id'$$,
  'f0000000-0000-4000-8000-000000000003',
  'a publishing slot of a lapsed owner expires'
);
select pg_temp.expect_value($$select status from public.scheduled_posts where id = 'f0000000-0000-4000-8000-000000000003'$$, 'expired', 'a publishing slot of a lapsed owner is expired');

select pg_temp.expect_value(
  $$select coalesce((public.expire_inactive_slot('f0000000-0000-4000-8000-000000000007', '2031-05-06T12:00:00Z'))->>'id', 'null')$$,
  'null',
  'expiry leaves a slot alone while the access holds'
);
select pg_temp.expect_value($$select status from public.scheduled_posts where id = 'f0000000-0000-4000-8000-000000000007'$$, 'ready', 'a slot with access keeps its status');

select pg_temp.expect_value(
  $$select jsonb_array_length(public.expire_inactive_ready_slots('2031-05-06T12:00:00Z', 100))::text$$,
  '1',
  'the interval sweep expires only the lapsed slot whose time has come'
);
select pg_temp.expect_value($$select status from public.scheduled_posts where id = 'f0000000-0000-4000-8000-000000000005'$$, 'expired', 'the sweep expires the lapsed slot past its time');
select pg_temp.expect_value($$select status from public.scheduled_posts where id = 'f0000000-0000-4000-8000-000000000006'$$, 'ready', 'the sweep leaves a lapsed slot that is not due yet');

rollback;
