-- Behaviour check for 103_retry-failed-posts.sql: retain_slot_media and
-- retry_failed_slot. Run as a superuser after the migration chain. Rolls the
-- fixture back. Exits non-zero when an assertion fails.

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

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('61111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['youtube', 'instagram'], array['yt-1'], array['ig-1'], '{}', '{}', '{}');

insert into public.video_uploads (id, user_id, storage_path, status, expires_at, consumed_at)
values
  ('71111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'u/a/1.mp4', 'consumed', now() - interval '1 minute', now() - interval '5 minutes'),
  ('72222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'u/a/2.mp4', 'consumed', now() - interval '1 minute', now() - interval '5 minutes'),
  ('73333333-3333-3333-3333-333333333333', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'u/a/3.jpg', 'consumed', now() - interval '1 minute', now() - interval '5 minutes'),
  ('74444444-4444-4444-4444-444444444444', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'u/a/4.jpg', 'ready', now() + interval '1 hour', null);

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, media_kind, media_ref, error, publish_attempts, media_claimed_at, publish_outcomes, thumbnail_upload_id)
values
  -- failed, every account failed
  ('20000000-0000-0000-0000-000000000001', '61111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '1 hour', 'failed', 't', 'upload', '71111111-1111-1111-1111-111111111111',
   'publish failed: Video tags are required', 3, now() - interval '5 minutes',
   '[{"provider":"youtube","accountId":"yt-1","status":"failed"},{"provider":"instagram","accountId":"ig-1","status":"failed"}]',
   '73333333-3333-3333-3333-333333333333'),
  -- published on one account, failed on the other
  ('20000000-0000-0000-0000-000000000002', '61111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '1 hour', 'published', 't', 'image', 'scheduled-media/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/x.jpg',
   null, 1, null,
   '[{"provider":"youtube","accountId":"yt-1","status":"published"},{"provider":"instagram","accountId":"ig-1","status":"failed"}]',
   '74444444-4444-4444-4444-444444444444'),
  -- published everywhere
  ('20000000-0000-0000-0000-000000000003', '61111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '1 hour', 'published', 't', 'image', 'scheduled-media/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/y.jpg',
   null, 1, null, '[{"provider":"youtube","accountId":"yt-1","status":"published"}]', null),
  -- failed, media never retained (failed before migration 100)
  ('20000000-0000-0000-0000-000000000004', '61111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '1 hour', 'failed', 't', 'upload', '72222222-2222-2222-2222-222222222222',
   'gone', 1, null, '[]', null);

-- retain_slot_media
select public.retain_slot_media('20000000-0000-0000-0000-000000000001', now() + interval '7 days');
select pg_temp.expect_value($$select (media_expires_at > now() + interval '6 days')::text from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000001'$$,
  'true', 'retain stamps media_expires_at on the slot');
select pg_temp.expect_value($$select status || ':' || (consumed_at is null)::text || ':' || (expires_at > now() + interval '6 days')::text from public.video_uploads where id = '71111111-1111-1111-1111-111111111111'$$,
  'ready:true:true', 'retain reopens the upload and aligns its expiry so the upload sweep keeps it until then');
select pg_temp.expect_value($$select status || ':' || (consumed_at is null)::text || ':' || (expires_at > now() + interval '6 days')::text from public.video_uploads where id = '73333333-3333-3333-3333-333333333333'$$,
  'ready:true:true', 'retain reopens the thumbnail upload and aligns its expiry with the kept video');
select public.retain_slot_media('20000000-0000-0000-0000-000000000002', now() + interval '7 days');
select pg_temp.expect_value($$select status || ':' || (expires_at > now() + interval '6 days')::text from public.video_uploads where id = '74444444-4444-4444-4444-444444444444'$$,
  'ready:true', 'retain extends a thumbnail that is still ready to the kept video expiry');

-- retry_failed_slot: refusals
select pg_temp.expect_value($$select public.retry_failed_slot('20000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', now())$$,
  'not_found', 'another user never retries the slot');
select pg_temp.expect_value($$select public.retry_failed_slot('20000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now())$$,
  'not_retryable', 'a post published on every account is not retryable');
select pg_temp.expect_value($$select public.retry_failed_slot('20000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now())$$,
  'media_expired', 'a failed post without retained media is expired');
select pg_temp.expect_value($$select public.retry_failed_slot('20000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() + interval '8 days')$$,
  'media_expired', 'a retry after the retention window is expired');

-- retry_failed_slot: failed slot
update public.video_uploads set status = 'consumed', consumed_at = now() where id = '73333333-3333-3333-3333-333333333333';
select pg_temp.expect_value($$select public.retry_failed_slot('20000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now())$$,
  'ok', 'a failed slot with kept media is retried');
select pg_temp.expect_value($$select status || ':' || coalesce(error, '<null>') || ':' || publish_attempts || ':' || (media_claimed_at is null)::text || ':' || (media_expires_at is null)::text || ':' || jsonb_array_length(publish_outcomes) from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000001'$$,
  'ready:<null>:0:true:true:0', 'the retry puts the slot back to ready with a clean error, attempts, claim and no failed outcome');
select pg_temp.expect_value($$select status || ':' || (consumed_at is null)::text from public.video_uploads where id = '73333333-3333-3333-3333-333333333333'$$,
  'ready:true', 'the retry reopens the thumbnail upload next to the video upload');
select pg_temp.expect_value($$select (publish_not_before <= now())::text from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000001'$$,
  'true', 'the retried slot is due now');
select pg_temp.expect_value($$select public.retry_failed_slot('20000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now())$$,
  'not_retryable', 'a second retry of the same slot is refused (the status is re-checked under the lock)');

-- retry_failed_slot: partly failed slot keeps the published outcome
select pg_temp.expect_value($$select public.retry_failed_slot('20000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now())$$,
  'ok', 'a partly failed slot with kept media is retried');
select pg_temp.expect_value($$select status || ':' || (publish_outcomes -> 0 ->> 'accountId') || ':' || (publish_outcomes -> 0 ->> 'status') || ':' || jsonb_array_length(publish_outcomes) from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000002'$$,
  'ready:yt-1:published:1', 'only the published outcome survives, so the published account is never posted twice');

-- grants
select pg_temp.expect_value($$select has_function_privilege('authenticated', 'public.retry_failed_slot(uuid, uuid, timestamptz)', 'execute')::text$$,
  'false', 'authenticated cannot call retry_failed_slot');
select pg_temp.expect_value($$select has_function_privilege('anon', 'public.retain_slot_media(uuid, timestamptz)', 'execute')::text$$,
  'false', 'anon cannot call retain_slot_media');

rollback;

\echo 'retry_failed_slot and retain_slot_media behave as specified'
