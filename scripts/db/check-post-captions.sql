begin;

create function pg_temp.expect_state(p_sql text, p_state text, p_label text)
returns void
language plpgsql
as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
    v_state := 'ok';
  exception
    when others then
      v_state := sqlstate;
  end;
  if v_state is distinct from p_state then
    raise exception '% expected sqlstate % but got %', p_label, p_state, v_state;
  end if;
end;
$$;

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

create function pg_temp.published(p_id uuid, p_user uuid, p_published timestamptz, p_outcomes jsonb, p_script uuid)
returns void
language sql
as $$
  insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, media_kind, media_ref, published_at, publish_outcomes, script_id)
  values (p_id, case when p_user = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid
                  then '53333333-3333-3333-3333-333333333331'::uuid
                  else '53333333-3333-3333-3333-333333333332'::uuid end,
    p_user, p_published, 'published', 'title', 'upload', p_id::text, p_published, p_outcomes, p_script);
$$;

create function pg_temp.due(p_user uuid, p_now timestamptz)
returns text
language sql
as $$
  select coalesce(string_agg(right(post_id::text, 2) || '/' || attempts || '/' || script_found, ',' order by post_id), '')
  from public.find_user_captions_due(p_user, p_now, 50);
$$;

insert into public.user_profiles (id, access_until) values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2027-06-01T00:00:00Z'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', '2027-06-01T00:00:00Z');

insert into public.schedules (id, user_id, persona_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values
  ('53333333-3333-3333-3333-333333333331', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', null, array['youtube'], array['UC-b'], '{}', '{}', '{}', '{}'),
  ('53333333-3333-3333-3333-333333333332', 'cccccccc-cccc-cccc-cccc-cccccccccccc', null, array['youtube'], array['UC-c'], '{}', '{}', '{}', '{}');

insert into public.personas (id, user_id, name)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee31', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Ana');

insert into public.video_scripts (id, user_id, persona_id, title, hook, body, scene)
values ('ffffffff-ffff-ffff-ffff-ffffffffff31', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee31',
  'Title', 'Hook words', 'Body words', '{}');

select pg_temp.published('30000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-01T00:00:00Z',
  '[{"provider": "youtube", "status": "published", "accountId": "UC-b", "videoUrl": "https://www.youtube.com/watch?v=abcdefghijk"}]',
  'ffffffff-ffff-ffff-ffff-ffffffffff31');
select pg_temp.published('30000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-01T06:00:00Z',
  '[{"provider": "instagram", "status": "published", "accountId": "ig-b", "postId": "m"}, {"provider": "youtube", "status": "published", "accountId": "UC-b", "videoUrl": "https://youtube.com/shorts/bcdefghijkl"}]',
  null);
select pg_temp.published('30000000-0000-0000-0000-000000000003', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-01T00:00:00Z',
  '[{"provider": "youtube", "status": "failed", "accountId": "UC-b", "videoUrl": "https://youtu.be/cdefghijklm"}]',
  null);
select pg_temp.published('30000000-0000-0000-0000-000000000004', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-01T00:00:00Z',
  '[{"provider": "instagram", "status": "published", "accountId": "ig-b", "postId": "m"}]',
  null);
select pg_temp.published('30000000-0000-0000-0000-000000000005', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-11-01T00:00:00Z',
  '[{"provider": "youtube", "status": "published", "accountId": "UC-b", "videoUrl": "https://youtu.be/defghijklmn"}]',
  null);
select pg_temp.published('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', '2026-12-01T00:00:00Z',
  '[{"provider": "youtube", "status": "published", "accountId": "UC-c", "videoUrl": "https://youtu.be/efghijklmno"}]',
  null);

select pg_temp.expect_value(
  $$select public.post_caption_video_url('[{"provider": "youtube", "status": "failed", "accountId": "a", "videoUrl": "https://youtu.be/abcdefghijk"}, {"provider": "youtube", "status": "published", "accountId": "b", "videoUrl": "https://youtu.be/bcdefghijkl"}]')$$,
  'https://youtu.be/bcdefghijkl', 'the first YouTube outcome that did not fail gives the video');

select pg_temp.expect_value(
  $$select public.post_caption_video_url('{"provider": "youtube"}')::text$$,
  null, 'outcomes that are not an array give no video');

select pg_temp.expect_value(
  $$select pg_temp.due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-03T23:59:00Z')$$,
  '', 'no caption is due before the 3-day mark');

select pg_temp.expect_value(
  $$select pg_temp.due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-04T07:00:00Z')$$,
  '01/0/true,02/0/false',
  'YouTube posts past 3 days are due once, with their script; failed, other-network, too-old and other users posts are not');

select pg_temp.expect_value(
  $$select script_hook || '|' || script_body from public.find_user_captions_due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-04T07:00:00Z', 50)
    where post_id = '30000000-0000-0000-0000-000000000001'$$,
  'Hook words|Body words', 'the due row carries the linked script');

select pg_temp.expect_value(
  $$select public.next_caption_event('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-02T00:00:00Z')::text$$,
  '2026-12-04 00:00:00+00', 'the next caption event is the earliest 3-day mark');

select pg_temp.expect_value(
  $$select (public.plan_metrics_alarm('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-02T00:00:00Z', false)->>'at')::timestamptz::text$$,
  '2026-12-04 00:00:00+00', 'the metrics alarm wakes for a caption even with no connected account');

insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts, track_id, language, fetched_at, raw_text, text_purge_after, char_count, script_similarity, script_mismatch)
values ('30000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'abcdefghijk', 'ok', 1, 'track-1', 'pt',
  '2026-12-04T07:00:00Z', 'hook words body words', '2027-01-02T07:00:00Z', 21, 1.000, false);

insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts, next_attempt_at)
values ('30000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'bcdefghijkl', 'not_ready', 1, '2026-12-05T07:00:00Z');

select pg_temp.expect_value(
  $$select pg_temp.due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-04T08:00:00Z')$$,
  '', 'a fetched caption and a waiting retry are not due');

select pg_temp.expect_value(
  $$select pg_temp.due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-05T07:00:00Z')$$,
  '02/1/false', 'a retry is due at its time, with its attempts');

select pg_temp.expect_value(
  $$select public.next_caption_event('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-04T08:00:00Z')::text$$,
  '2026-12-05 07:00:00+00', 'the next caption event is the retry');

update public.post_captions set next_attempt_at = null where scheduled_post_id = '30000000-0000-0000-0000-000000000002';

select pg_temp.expect_value(
  $$select pg_temp.due('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-20T00:00:00Z')$$,
  '', 'an exhausted retry is never due again');

select pg_temp.expect_value(
  $$select public.next_caption_event('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-04T08:00:00Z')::text$$,
  '2027-01-02 07:00:00+00', 'the next caption event is the text purge, even past the lookback');

select pg_temp.expect_value(
  $$select public.next_caption_event('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-31T00:00:00Z')::text$$,
  '2027-01-02 07:00:00+00', 'the purge still wakes the user once the post is past the lookback');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'ok', 1)$$,
  '23514', 'an ok caption needs its track, language, fetch time, length and purge time');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts, track_id, language, fetched_at, raw_text, text_purge_after, char_count)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'ok', 1, 't', 'pt',
      '2026-12-04T07:00:00Z', 'abc', '2027-01-03T07:00:01Z', 3)$$,
  '23514', 'the text may not be kept past 30 days');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts, track_id, language, fetched_at, raw_text, text_purge_after, char_count)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'ok', 1, 't', 'pt',
      '2026-12-04T07:00:00Z', 'abc', '2027-01-02T07:00:00Z', 4)$$,
  '23514', 'the length matches the stored text');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts, track_id, language, fetched_at, raw_text, text_purge_after, char_count, next_attempt_at)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'ok', 1, 't', 'pt',
      '2026-12-04T07:00:00Z', 'abc', '2027-01-02T07:00:00Z', 3, '2026-12-05T00:00:00Z')$$,
  '23514', 'an ok caption is never retried');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts, track_id, language, fetched_at, raw_text, text_purge_after, char_count, script_similarity)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'ok', 1, 't', 'pt',
      '2026-12-04T07:00:00Z', 'abc', '2027-01-02T07:00:00Z', 3, 0.5)$$,
  '23514', 'a similarity always comes with its mismatch flag');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts, raw_text)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'not_ready', 1, 'abc')$$,
  '23514', 'a caption that was not fetched keeps no text');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts, next_attempt_at)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'forbidden', 1, '2026-12-05T00:00:00Z')$$,
  '23514', 'a final failure is never retried');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'not_ready', 6)$$,
  '23514', 'attempts are bounded');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'not a video', 'not_found', 1)$$,
  '23514', 'the video id is a YouTube id');

select pg_temp.expect_state(
  $$insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts)
    values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'pending', 1)$$,
  '23514', 'the status is one of the known outcomes');

insert into public.post_captions (scheduled_post_id, user_id, video_id, status, attempts, track_id, language, fetched_at, raw_text, text_purge_after, char_count)
values ('30000000-0000-0000-0000-000000000006', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'efghijklmno', 'ok', 1, 't', 'en',
  '2026-12-04T07:00:00Z', 'abc', '2027-01-02T07:00:00Z', 3);

select pg_temp.expect_value(
  $$select public.purge_expired_caption_text('2027-01-02T06:59:59Z', null)::text$$,
  '0', 'nothing is purged before its time');

select pg_temp.expect_value(
  $$select public.purge_expired_caption_text('2027-01-02T07:00:00Z', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')::text$$,
  '1', 'a user purge removes only that users expired text');

select pg_temp.expect_value(
  $$select (raw_text is null)::text || '/' || char_count || '/' || status from public.post_captions
    where scheduled_post_id = '30000000-0000-0000-0000-000000000001'$$,
  'true/21/ok', 'the purge keeps the derived fields');

select pg_temp.expect_value(
  $$select (raw_text is null)::text from public.post_captions where scheduled_post_id = '30000000-0000-0000-0000-000000000006'$$,
  'false', 'another users text waits for its own purge');

select pg_temp.expect_value(
  $$select public.next_caption_event('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2027-01-03T00:00:00Z')::text$$,
  null, 'nothing left to fetch or purge wakes nobody');

select pg_temp.expect_value(
  $$select public.purge_expired_caption_text('2027-01-02T07:00:00Z', null)::text$$,
  '1', 'the global purge removes every expired text');

select pg_temp.expect_value(
  $$select (has_table_privilege('authenticated', 'public.post_captions', 'select')
        and not has_table_privilege('authenticated', 'public.post_captions', 'insert')
        and not has_table_privilege('authenticated', 'public.post_captions', 'update')
        and not has_table_privilege('authenticated', 'public.post_captions', 'delete')
        and not has_table_privilege('anon', 'public.post_captions', 'select'))::text$$,
  'true', 'authenticated may only select and anon gets nothing');

select pg_temp.expect_value(
  $$select (not has_function_privilege('authenticated', 'public.find_user_captions_due(uuid, timestamptz, integer)', 'execute')
        and not has_function_privilege('authenticated', 'public.purge_expired_caption_text(timestamptz, uuid)', 'execute')
        and not has_function_privilege('authenticated', 'public.next_caption_event(uuid, timestamptz)', 'execute')
        and not has_function_privilege('anon', 'public.find_user_captions_due(uuid, timestamptz, integer)', 'execute'))::text$$,
  'true', 'the caption functions are for the service role only');

set local role authenticated;
set local request.jwt.claim.sub = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

select pg_temp.expect_value(
  $$select string_agg(video_id, ',') from public.post_captions$$,
  'efghijklmno', 'an owner sees only their own captions');

reset role;

delete from public.scheduled_posts where id = '30000000-0000-0000-0000-000000000001';

select pg_temp.expect_value(
  $$select count(*)::text from public.post_captions where scheduled_post_id = '30000000-0000-0000-0000-000000000001'$$,
  '0', 'deleting the post deletes its caption');

rollback;
