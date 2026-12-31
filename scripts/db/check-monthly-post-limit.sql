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

insert into public.user_profiles (id, access_until)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() + interval '30 days');

insert into public.publish_ledger (key, provider, account_id, user_id, status, created_at, claimed_at, claim_token, lease_until)
values
  ('publish:direct:old:youtube:yt-1', 'youtube', 'yt-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'failed', now() - interval '40 days', now() - interval '40 days', 'old', null),
  ('publish:direct:parked:youtube:yt-1', 'youtube', 'yt-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'in_progress', now() - interval '40 days', now() - interval '40 days', 'parked', now() + interval '1 minute');

select pg_temp.expect_value($$select public.monthly_published_posts('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::text$$,
  '0', 'rows claimed in an earlier month are not counted');

select pg_temp.expect_value(
  $$select public.claim_publish_ledger('publish:direct:old:youtube:yt-1', 'youtube', 'yt-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 60, 'new', null, false)->>'outcome'$$,
  'claimed', 'a failed post of an earlier month can be claimed again');
select pg_temp.expect_value($$select public.monthly_published_posts('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::text$$,
  '1', 'a post of an earlier month counts in the month it is published');

select pg_temp.expect_value(
  $$select public.claim_publish_ledger('publish:direct:parked:youtube:yt-1', 'youtube', 'yt-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 60, 'next', 'parked', false)->>'outcome'$$,
  'claimed', 'a parked publish continues under its own claim');
select pg_temp.expect_value($$select public.monthly_published_posts('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::text$$,
  '1', 'a publish that continues keeps the month of its first claim');

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, threespeak_account_ids, times)
values ('51111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['youtube', '3speak'], array['yt-1', 'yt-2'], array['unused'], '{}', '{}', array['hive-1'], '{}');
insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, publish_not_before, title, description, media_kind, media_ref)
values ('10000000-0000-0000-0000-000000000001', '51111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now(), 'publishing', now() + interval '10 minutes', 'title', 'description', 'upload', 'upload-1');

select pg_temp.expect_value($$select public.monthly_posts_used('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now())::text$$,
  '4', 'a publishing post holds one place per account of its networks');
select pg_temp.expect_value($$select public.monthly_posts_used('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now(), '10000000-0000-0000-0000-000000000001')::text$$,
  '1', 'the post being claimed is left out');
select public.claim_publish_ledger('publish:slot:10000000-0000-0000-0000-000000000001:video:v:youtube:yt-1', 'youtube', 'yt-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 60, 't', null, false);
select pg_temp.expect_value($$select public.monthly_posts_used('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now())::text$$,
  '4', 'an account in the ledger is not counted twice');

update public.scheduled_posts set status = 'published' where id = '10000000-0000-0000-0000-000000000001';
select public.claim_publish_ledger('publish:direct:first:youtube:yt-1', 'youtube', 'yt-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 60, 't', null, false);
select public.claim_publish_ledger('publish:direct:second:youtube:yt-1', 'youtube', 'yt-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 60, 't', null, false);
select public.claim_publish_ledger('publish:direct:second:youtube:yt-2', 'youtube', 'yt-2', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 60, 't', null, false);
select pg_temp.expect_value($$select public.monthly_posts_before_claim('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'direct:first')::text$$,
  '2', 'the first direct publish sees only what came before it');
select pg_temp.expect_value($$select public.monthly_posts_before_claim('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'direct:second')::text$$,
  '3', 'the second direct publish sees the first one and not its own accounts');

insert into public.scheduled_posts (id, schedule_id, user_id, created_at, slot_at, status, publish_not_before, title, description, media_kind, media_ref)
values ('10000000-0000-0000-0000-000000000002', '51111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '50 days', now() - interval '40 days', 'publishing', now() + interval '10 minutes', 'title', 'description', 'upload', 'upload-2');
create temp table used_before as select public.monthly_posts_used('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now()) as n;
insert into public.publish_ledger (key, provider, account_id, user_id, status, claimed_at)
values ('publish:slot:10000000-0000-0000-0000-000000000002:video:v:youtube:yt-1', 'youtube', 'yt-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'published', now() - interval '40 days');
select pg_temp.expect_value($$select (n - public.monthly_posts_used('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now()))::text from used_before$$,
  '1', 'an account published last month no longer holds a place');

insert into public.publish_ledger (key, provider, account_id, user_id, status, claimed_at)
select 'publish:direct:' || name || ':youtube:yt-1', 'youtube', 'yt-1', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'in_progress',
  date_trunc('month', now() at time zone 'utc') at time zone 'utc' - age
from (values ('earlier', interval '2 seconds'), ('late', interval '1 second')) as claims (name, age);
select pg_temp.expect_value($$select public.monthly_posts_before_claim('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'direct:late')::text$$,
  '1', 'a claim made just before the month ends is checked against its own month');

insert into public.user_profiles (id, access_until) values ('dddddddd-dddd-dddd-dddd-dddddddddddd', now() + interval '30 days');
insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values ('54444444-4444-4444-4444-444444444444', 'dddddddd-dddd-dddd-dddd-dddddddddddd', array['youtube'], array['yt-1'], '{}', '{}', '{}', '{}');
insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref)
values
  ('10000000-0000-0000-0000-000000000003', '54444444-4444-4444-4444-444444444444', 'dddddddd-dddd-dddd-dddd-dddddddddddd', now() - interval '2 minutes', 'ready', 'title', 'description', 'upload', 'upload-3'),
  ('10000000-0000-0000-0000-000000000004', '54444444-4444-4444-4444-444444444444', 'dddddddd-dddd-dddd-dddd-dddddddddddd', now() - interval '1 minute', 'ready', 'title', 'description', 'upload', 'upload-4');
select public.claim_next_publish_slot(now(), interval '30 minutes');
select public.claim_publish_ledger('publish:direct:middle:youtube:yt-1', 'youtube', 'yt-1', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 60, 't', null, false);
select public.claim_publish_slot('10000000-0000-0000-0000-000000000004', 1000, now(), interval '30 minutes');
select pg_temp.expect_value($$select count(*)::text from public.scheduled_posts where user_id = 'dddddddd-dddd-dddd-dddd-dddddddddddd' and status = 'publishing'$$,
  '2', 'both scheduled posts are publishing');
select pg_temp.expect_value($$select public.monthly_posts_before_claim('dddddddd-dddd-dddd-dddd-dddddddddddd', 'direct:middle')::text$$,
  '1', 'a direct publish sees the scheduled post claimed before it and not the one claimed after it');
select public.claim_publish_ledger('publish:slot:10000000-0000-0000-0000-000000000003:video:v:youtube:yt-1', 'youtube', 'yt-1', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 60, 't', null, false);
select pg_temp.expect_value($$select public.monthly_posts_before_claim('dddddddd-dddd-dddd-dddd-dddddddddddd', 'direct:middle')::text$$,
  '1', 'the earlier scheduled post keeps its place when it reaches the ledger after the direct publish');

select pg_temp.expect_value($$select has_function_privilege('authenticated', 'public.monthly_posts_used(uuid, timestamptz, uuid, timestamptz)', 'execute')::text$$, 'false', 'authenticated cannot read the use of another user');
select pg_temp.expect_value($$select has_function_privilege('authenticated', 'public.monthly_posts_before_claim(uuid, text)', 'execute')::text$$, 'false', 'authenticated cannot read the count before a claim');
select pg_temp.expect_value($$select has_function_privilege('service_role', 'public.monthly_posts_before_claim(uuid, text)', 'execute')::text$$, 'true', 'service_role can read the count before a claim');

rollback;
