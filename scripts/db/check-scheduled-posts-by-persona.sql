begin;

create function pg_temp.expect(p_actual text, p_wanted text, p_label text)
returns void
language plpgsql
as $$
begin
  if p_actual is distinct from p_wanted then
    raise exception '%: expected % but got %', p_label, p_wanted, p_actual;
  end if;
end;
$$;

insert into public.user_profiles (id, access_until)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2099-01-01T00:00:00Z'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2099-01-01T00:00:00Z');

insert into public.personas (id, user_id, name)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ada'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa02', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Amy'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb01', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Bea');

insert into public.schedules (
  id, user_id, persona_id, providers, youtube_account_ids, instagram_account_ids,
  times, linkedin_account_ids, bluesky_account_ids
)
select id::uuid, user_id::uuid, persona_id::uuid, '{}', '{}', '{}', '{}', '{}', '{}'
from (values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa12', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa02'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa13', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb11', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb01')
) as rows (id, user_id, persona_id);

insert into public.scheduled_posts (schedule_id, user_id, slot_at, title)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2026-12-01T00:00:00Z', 'ada'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa12', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2026-12-01T00:00:00Z', 'amy'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa13', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2026-12-01T00:00:00Z', 'unassigned'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb11', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2026-12-01T00:00:00Z', 'bea'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa19', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2026-12-01T00:00:00Z', 'orphan'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2026-12-01T00:00:00Z', 'crossed');

set local role service_role;
select pg_temp.expect(
  (select string_agg(title || ':' || coalesce(right(persona_id::text, 2), 'none'), ',' order by title)
   from public.scheduled_posts_by_persona
   where user_id in ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')),
  'ada:01,amy:02,bea:01,unassigned:none',
  'service_role reads each post with the persona of its own schedule'
);
reset role;

insert into auth.sessions (id, user_id)
values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select set_config('request.jwt.claim.session_id', 'aaaaaaaa-0000-0000-0000-0000000000a1', true);
select pg_temp.expect(
  (select string_agg(title, ',' order by title) from public.scheduled_posts_by_persona),
  'ada,amy,unassigned',
  'a session reads only its own posts through the view'
);
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.session_id', '', true);
select pg_temp.expect(
  (select count(*)::text from public.scheduled_posts_by_persona), '0', 'a session without a user reads nothing'
);
reset role;

select pg_temp.expect(
  (select string_agg(grantee || ':' || privilege_type, ',' order by grantee)
   from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'scheduled_posts_by_persona'
     and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')),
  'authenticated:SELECT,service_role:SELECT',
  'only a session and the server read the view, and nobody writes to it'
);

rollback;
