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
values ('61111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['instagram'], '{}', array['ig-1'], '{}', '{}', '{}');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref, error, publish_attempts, media_claimed_at, publish_outcomes, thumbnail_upload_id)
values
  ('20000000-0000-0000-0000-000000000001', '61111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() + interval '1 hour', 'ready', 't', 'd', 'image', 'scheduled-media/u/a.jpg', null, 0, null, '[]', null);

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description, media_kind, media_ref, media_refs, error, publish_attempts, media_claimed_at, publish_outcomes, thumbnail_upload_id)
values
  ('20000000-0000-0000-0000-000000000002', '61111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() + interval '1 hour', 'ready', 't', 'd', 'image', null, array['scheduled-media/u/b.jpg', 'scheduled-media/u/c.jpg'], null, 0, null, '[]', null);

select pg_temp.expect_value($$select media_refs::text from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000001'$$,
  '{scheduled-media/u/a.jpg}', 'an insert with only media_ref backfills media_refs');

select pg_temp.expect_value($$select media_ref from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000002'$$,
  'scheduled-media/u/b.jpg', 'an insert with only media_refs backfills media_ref from the first ref');

update public.scheduled_posts set media_ref = 'scheduled-media/u/z.jpg' where id = '20000000-0000-0000-0000-000000000001';
select pg_temp.expect_value($$select media_refs::text from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000001'$$,
  '{scheduled-media/u/z.jpg}', 'an update of only media_ref rewrites media_refs to match');

update public.scheduled_posts set media_kind = 'text', media_ref = null where id = '20000000-0000-0000-0000-000000000001';
select pg_temp.expect_value($$select media_refs::text || ':' || (media_ref is null)::text from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000001'$$,
  '{}:true', 'clearing media_ref (as a text post) clears media_refs instead of restoring the ref');

update public.scheduled_posts set media_refs = array['scheduled-media/u/y.jpg', 'scheduled-media/u/x.jpg'] where id = '20000000-0000-0000-0000-000000000002';
select pg_temp.expect_value($$select media_ref from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000002'$$,
  'scheduled-media/u/y.jpg', 'an update of only media_refs moves media_ref to the first ref');

update public.scheduled_posts set media_kind = 'text', media_refs = '{}' where id = '20000000-0000-0000-0000-000000000002';
select pg_temp.expect_value($$select (media_ref is null)::text from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000002'$$,
  'true', 'clearing media_refs (as a text post) clears media_ref');

update public.scheduled_posts
set media_ref = 'scheduled-media/u/p.jpg', media_refs = array['scheduled-media/u/p.jpg', 'scheduled-media/u/q.jpg']
where id = '20000000-0000-0000-0000-000000000001';
select pg_temp.expect_value($$select media_refs::text from public.scheduled_posts where id = '20000000-0000-0000-0000-000000000001'$$,
  '{scheduled-media/u/p.jpg,scheduled-media/u/q.jpg}', 'an update of both columns keeps the pair as written');

do $$
begin
  begin
    update public.scheduled_posts
    set media_ref = 'scheduled-media/u/other.jpg', media_refs = array['scheduled-media/u/m.jpg', 'scheduled-media/u/n.jpg']
    where id = '20000000-0000-0000-0000-000000000001';
    raise exception 'an inconsistent media_ref/media_refs pair was accepted';
  exception when check_violation then
    null;
  end;
end;
$$;

rollback;

\echo 'carousel media_refs sync trigger behaves as specified'
