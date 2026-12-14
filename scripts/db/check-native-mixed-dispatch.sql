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

create function pg_temp.native_state(p_remote_id text, p_publish_at timestamptz, p_status text)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'network', 'youtube',
    'remoteId', p_remote_id,
    'publishAt', p_publish_at,
    'syncedVersion', 1,
    'status', p_status,
    'privacy', 'public'
  );
$$;

create function pg_temp.native_placeholder(p_next_event timestamptz)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'provider', 'youtube',
    'accountId', 'yt-1',
    'video', '',
    'status', 'scheduled_pending',
    'attempts', 0,
    'code', null,
    'requiresUser', false,
    'notice', null,
    'error', null,
    'retryAt', null,
    'nextEventAt', p_next_event
  );
$$;

create function pg_temp.alarm_placeholder(p_provider text, p_account_id text)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'provider', p_provider,
    'accountId', p_account_id,
    'video', '',
    'status', 'scheduled_pending',
    'attempts', 0,
    'code', null,
    'requiresUser', false,
    'notice', null,
    'error', null,
    'retryAt', null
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
    'native', pg_temp.native_state(p_remote_id, p_publish_at, 'scheduled')
  );
$$;

insert into public.user_profiles (id, access_until) values
  ('c0000000-0000-4000-8000-0000000001ee', '2099-01-01T00:00:00Z');

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('c0000000-0000-4000-8000-0000000001cc', 'c0000000-0000-4000-8000-0000000001ee', array['youtube', 'instagram'], array['yt-1'], array['ig-1'], '{}', '{}', '{}');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref, publish_outcomes)
values (
  'c0000000-0000-4000-8000-000000000011',
  'c0000000-0000-4000-8000-0000000001cc',
  'c0000000-0000-4000-8000-0000000001ee',
  '2031-05-06T12:15:00Z',
  'ready',
  'mixed',
  'youtube on the network, instagram by the alarm',
  'upload',
  'clip.mp4',
  jsonb_build_array(pg_temp.native_placeholder('2031-05-06T09:07:00Z'), pg_temp.alarm_placeholder('instagram', 'ig-1'))
);

select pg_temp.expect_value(
  $$select dispatch_at::text from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000011'$$,
  '2031-05-06 09:07:00+00',
  'a freshly seeded mixed post wakes now for the youtube upload step'
);

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  pg_temp.native_outcome('vid-1', '2031-05-06T12:15:00Z', '2031-05-06T12:20:00Z'),
  pg_temp.alarm_placeholder('instagram', 'ig-1')
)
where id = 'c0000000-0000-4000-8000-000000000011';
select pg_temp.expect_value(
  $$select dispatch_at::text from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000011'$$,
  '2031-05-06 12:15:00+00',
  'after the youtube upload the mixed post still wakes at its publish time for instagram'
);

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  pg_temp.native_outcome('vid-1', '2031-05-06T12:15:00Z', '2031-05-06T12:00:00Z'),
  pg_temp.alarm_placeholder('instagram', 'ig-1')
)
where id = 'c0000000-0000-4000-8000-000000000011';
select pg_temp.expect_value(
  $$select dispatch_at::text from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000011'$$,
  '2031-05-06 12:00:00+00',
  'the youtube access check still comes before the instagram publish time'
);

update public.scheduled_posts
set publish_outcomes = jsonb_build_array(
  pg_temp.native_outcome('vid-1', '2031-05-06T12:15:00Z', '2031-05-06T12:20:00Z'),
  jsonb_build_object(
    'provider', 'instagram',
    'accountId', 'ig-1',
    'video', 'clip.mp4',
    'status', 'published',
    'attempts', 1,
    'code', null,
    'requiresUser', false,
    'notice', null,
    'error', null,
    'retryAt', null,
    'permalink', 'https://www.instagram.com/p/1'
  )
)
where id = 'c0000000-0000-4000-8000-000000000011';
select pg_temp.expect_value(
  $$select dispatch_at::text from public.scheduled_posts where id = 'c0000000-0000-4000-8000-000000000011'$$,
  '2031-05-06 12:20:00+00',
  'once instagram published only the youtube confirmation is left'
);

rollback;
