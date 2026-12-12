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

create function pg_temp.native_state(p_remote_id text, p_publish_at timestamptz)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'network', 'youtube',
    'remoteId', p_remote_id,
    'publishAt', p_publish_at,
    'syncedVersion', 1,
    'status', 'scheduled'
  );
$$;

create function pg_temp.native_outcome(p_remote_id text, p_publish_at timestamptz, p_next_event timestamptz)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'provider', 'youtube',
    'accountId', 'yt-1',
    'video', 'clip.mp4',
    'status', 'scheduled',
    'attempts', 1,
    'code', null,
    'requiresUser', false,
    'notice', null,
    'error', null,
    'retryAt', null,
    'nextEventAt', p_next_event,
    'native', pg_temp.native_state(p_remote_id, p_publish_at)
  );
$$;

insert into public.user_profiles (id, access_until) values
  ('c0000000-0000-4000-8000-0000000000ee', '2099-01-01T00:00:00Z');

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('c0000000-0000-4000-8000-0000000000cc', 'c0000000-0000-4000-8000-0000000000ee', array['youtube'], array['yt-1'], '{}', '{}', '{}', '{}');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref, publish_outcomes)
values (
  'c0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-0000000000cc',
  'c0000000-0000-4000-8000-0000000000ee',
  '2031-05-06T10:00:00Z',
  'ready',
  'native only',
  'the network publishes this one',
  'upload',
  'clip.mp4',
  jsonb_build_array(pg_temp.native_outcome('vid-1', '2031-05-06T10:00:00Z', '2031-05-06T09:45:00Z'))
);

select pg_temp.expect_value(
  $$select dispatch_at::text from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000001'$$,
  '2031-05-06 09:45:00+00',
  'a native-only slot wakes at its own access check'
);

select pg_temp.expect_value(
  $$select (public.claim_publish_slot('c0000000-0000-4000-8000-000000000001', 1, '2031-05-06T09:45:00Z', '6 minutes'))->>'outcome'$$,
  'claimed',
  'the access check claims the slot'
);
select pg_temp.expect_value(
  $$select status || '/' || publish_not_before::text || '/' || dispatch_at::text || '/' || dispatch_version from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000001'$$,
  'publishing/2031-05-06 09:51:00+00/2031-05-06 09:51:00+00/2',
  'a claimed native-only slot waits for its lease expiry, never for the event being processed'
);

select pg_temp.expect_value(
  $$select (public.claim_publish_slot('c0000000-0000-4000-8000-000000000001', 2, '2031-05-06T09:45:01Z', '6 minutes'))->>'outcome'$$,
  'not_due',
  'a fire that arrives while that claim is still working is a no-op'
);
select pg_temp.expect_value(
  $$select status || '/' || (publish_not_before = '2031-05-06 09:51:00+00')::text || '/' || jsonb_array_length(publish_outcomes)::text from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000001'$$,
  'publishing/true/1',
  'the refused fire leaves the claim and its outcomes alone'
);

select pg_temp.expect_value(
  $$select (public.claim_publish_slot('c0000000-0000-4000-8000-000000000001', 2, '2031-05-06T09:51:00Z', '6 minutes')) #>> '{slot,resumed}'$$,
  'true',
  'the slot resumes once the lease of the killed invocation expired'
);

update public.scheduled_posts
set publish_not_before = '2031-05-06T10:05:00Z'
where id = 'c0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value(
  $$select dispatch_at::text from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000001'$$,
  '2031-05-06 10:05:00+00',
  'the attempt that finished hands the wake-up back to its next event'
);

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(pg_temp.native_outcome('vid-1', '2031-05-06T10:00:00Z', '2031-05-06T10:05:00Z')),
    publish_not_before = '2031-05-06T09:00:00Z'
where id = 'c0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value(
  $$select dispatch_at::text from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000001'$$,
  '2031-05-06 10:05:00+00',
  'a lease that already expired never pulls the wake-up back'
);

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(pg_temp.native_outcome('vid-1', '2031-05-06T10:00:00Z', null)),
    publish_not_before = '2031-05-06T10:20:00Z'
where id = 'c0000000-0000-4000-8000-000000000001';
select pg_temp.expect_value(
  $$select dispatch_at::text from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000001'$$,
  '2031-05-06 10:20:00+00',
  'a publishing slot with no pending event still wakes at its lease expiry'
);

rollback;
