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
insert into public.scheduled_posts (id, schedule_id, user_id, created_at, slot_at, status, publish_not_before, title, description, media_kind, media_ref)
values ('10000000-0000-0000-0000-000000000002', '51111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '50 days', now() - interval '40 days', 'publishing', now() + interval '10 minutes', 'title', 'description', 'upload', 'upload-2');
create temp table used_before as select public.monthly_posts_used('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now()) as n;
insert into public.publish_ledger (key, provider, account_id, user_id, status, claimed_at)
values ('publish:slot:10000000-0000-0000-0000-000000000002:video:v:youtube:yt-1', 'youtube', 'yt-1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'published', now() - interval '40 days');
select pg_temp.expect_value($$select (n - public.monthly_posts_used('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now()))::text from used_before$$,
  '1', 'an account published last month no longer holds a place');

create function pg_temp.direct_claim(p_scope text, p_limit integer)
returns text
language sql
as $$
  select result->>'outcome' || coalesce(':' || (result->'claims'->0->>'outcome') || ':' || (result->'claims'->1->>'outcome'), '')
  from (
    select public.claim_direct_publish('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 60, p_limit, jsonb_build_array(
      jsonb_build_object('key', 'publish:direct:' || p_scope || ':youtube:yt-1', 'provider', 'youtube', 'account_id', 'yt-1', 'token', 't1'),
      jsonb_build_object('key', 'publish:direct:' || p_scope || ':youtube:yt-2', 'provider', 'youtube', 'account_id', 'yt-2', 'token', 't2')
    )) as result
  ) claim;
$$;
select pg_temp.expect_value($$select pg_temp.direct_claim('one', 1)$$, 'claimed:claimed:claimed',
  'a direct publish with a place left claims all its accounts');
select pg_temp.expect_value($$select pg_temp.direct_claim('two', 1)$$, 'monthly_limit_reached',
  'a direct publish at the limit is refused');
select pg_temp.expect_value($$select count(*)::text from public.publish_ledger where key like 'publish:direct:two:%'$$, '0',
  'a refused direct publish leaves no claim');
select pg_temp.expect_value($$select pg_temp.direct_claim('two', null)$$, 'claimed:claimed:claimed',
  'a server without a limit claims past it');
update public.publish_ledger set status = 'published', result = '{"success": true}' where key like 'publish:direct:one:%';
select pg_temp.expect_value($$select pg_temp.direct_claim('one', 1)$$, 'claimed:published:published',
  'a replay at the limit still returns the recorded result');

select pg_temp.expect_value($$select has_function_privilege('authenticated', 'public.monthly_posts_used(uuid, timestamptz, uuid)', 'execute')::text$$, 'false', 'authenticated cannot read the use of another user');
select pg_temp.expect_value($$select has_function_privilege('authenticated', 'public.claim_direct_publish(uuid, integer, integer, jsonb)', 'execute')::text$$, 'false', 'authenticated cannot claim a direct publish');
select pg_temp.expect_value($$select has_function_privilege('service_role', 'public.claim_direct_publish(uuid, integer, integer, jsonb)', 'execute')::text$$, 'true', 'service_role can claim a direct publish');

rollback;
