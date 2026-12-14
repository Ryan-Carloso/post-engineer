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
  ('a1000000-0000-4000-8000-0000000000aa', '2099-01-01T00:00:00Z'),
  ('b1000000-0000-4000-8000-0000000000bb', '2099-01-01T00:00:00Z');

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values
  ('c1000000-0000-4000-8000-0000000000aa', 'a1000000-0000-4000-8000-0000000000aa', array['youtube'], array['yt-1'], '{}', '{}', '{}', '{}'),
  ('c1000000-0000-4000-8000-0000000000bb', 'b1000000-0000-4000-8000-0000000000bb', array['youtube'], array['yt-2'], '{}', '{}', '{}', '{}');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, description)
values
  ('d1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-0000000000aa', 'a1000000-0000-4000-8000-0000000000aa', '2030-01-01T09:00:00Z', 'ready', 'overdue', 'd'),
  ('d1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-0000000000aa', 'a1000000-0000-4000-8000-0000000000aa', '2030-01-02T09:00:00Z', 'ready', 'future unconfirmed', 'd'),
  ('d1000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-0000000000aa', 'a1000000-0000-4000-8000-0000000000aa', '2030-01-02T09:00:00Z', 'ready', 'future confirmed', 'd'),
  ('d1000000-0000-4000-8000-000000000004', 'c1000000-0000-4000-8000-0000000000aa', 'a1000000-0000-4000-8000-0000000000aa', '2030-01-01T08:00:00Z', 'ready', 'lease expired', 'd'),
  ('d1000000-0000-4000-8000-000000000005', 'c1000000-0000-4000-8000-0000000000aa', 'a1000000-0000-4000-8000-0000000000aa', '2030-01-01T08:00:00Z', 'ready', 'lease held', 'd'),
  ('d1000000-0000-4000-8000-000000000006', 'c1000000-0000-4000-8000-0000000000aa', 'a1000000-0000-4000-8000-0000000000aa', '2030-01-01T09:59:30Z', 'ready', 'just due', 'd'),
  ('d1000000-0000-4000-8000-000000000007', 'c1000000-0000-4000-8000-0000000000aa', 'a1000000-0000-4000-8000-0000000000aa', '2030-01-01T08:00:00Z', 'published', 'done', 'd'),
  ('d1000000-0000-4000-8000-000000000008', 'c1000000-0000-4000-8000-0000000000bb', 'b1000000-0000-4000-8000-0000000000bb', '2030-01-01T08:00:00Z', 'ready', 'other user', 'd'),
  ('d1000000-0000-4000-8000-000000000009', 'c1000000-0000-4000-8000-0000000000aa', 'a1000000-0000-4000-8000-0000000000aa', '2030-01-02T12:00:00Z', 'ready', 'publishing unconfirmed', 'd');

update public.scheduled_posts set status = 'publishing', publish_not_before = '2030-01-01T09:50:00Z'
where id = 'd1000000-0000-4000-8000-000000000004';
update public.scheduled_posts set status = 'publishing', publish_not_before = '2030-01-01T10:04:00Z'
where id = 'd1000000-0000-4000-8000-000000000005';
update public.scheduled_posts set status = 'publishing', publish_not_before = '2030-01-01T10:30:00Z'
where id = 'd1000000-0000-4000-8000-000000000009';
update public.scheduled_posts set dispatch_set_at = '2030-01-01T00:00:00Z'
where id in (
  'd1000000-0000-4000-8000-000000000001',
  'd1000000-0000-4000-8000-000000000003',
  'd1000000-0000-4000-8000-000000000004',
  'd1000000-0000-4000-8000-000000000005',
  'd1000000-0000-4000-8000-000000000006'
);

create temp table versions_before as
select id, dispatch_version from public.scheduled_posts where title <> '';

create temp table rearmed as
select * from public.rearm_user_slot_dispatch('a1000000-0000-4000-8000-0000000000aa', '2030-01-01T10:00:00Z', interval '2 minutes', 10) as id;

select pg_temp.expect_value(
  $$select string_agg(substr(id::text, 34), ',' order by id) from rearmed$$,
  '001,002,004,009',
  'an overdue ready slot, an unconfirmed ready slot, an expired lease and a publishing slot whose alarm was never confirmed are re-armed; a confirmed future slot, a held lease, a slot due inside the grace, a published slot and another user are not'
);
select pg_temp.expect_value(
  $$select string_agg((sp.dispatch_version - b.dispatch_version)::text || (sp.dispatch_set_at is null)::text, ',' order by sp.id)
    from public.scheduled_posts sp join versions_before b on b.id = sp.id
    where sp.id in (select id from rearmed)$$,
  '1true,1true,1true,1true',
  'each re-armed slot gets a higher version and loses its confirmation, so the Worker accepts the new set'
);
select pg_temp.expect_value(
  $$select count(*)::text from public.scheduled_posts sp join versions_before b on b.id = sp.id
    where sp.id not in (select id from rearmed) and sp.dispatch_version <> b.dispatch_version$$,
  '0',
  'other slots keep their version'
);
select pg_temp.expect_value(
  $$select count(*)::text from public.rearm_user_slot_dispatch('a1000000-0000-4000-8000-0000000000aa', '2030-01-01T10:00:00Z', interval '2 minutes', 1)$$,
  '1',
  'the number of re-armed slots is bounded'
);
select pg_temp.expect_value(
  $$select count(*)::text from public.rearm_user_slot_dispatch('a1000000-0000-4000-8000-0000000000aa', '2030-01-01T10:00:00Z', interval '2 minutes', 0)$$,
  '0',
  'a zero limit re-arms nothing'
);

rollback;
