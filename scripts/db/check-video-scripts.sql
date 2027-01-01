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

insert into public.personas (id, user_id, name, identity_card)
values
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', '{"version": 1, "marker": "ana-v1"}'),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Bia', null),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Caio', null);

insert into public.video_scripts (id, user_id, persona_id, title, hook, body, scene, status, created_at)
values
  ('11111111-1111-1111-1111-111111111101', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'discarded', 'h', 'b', '{}', 'discarded', now() - interval '5 hours'),
  ('11111111-1111-1111-1111-111111111102', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'newer ready', 'h', 'b', '{}', 'ready', now() - interval '1 hour'),
  ('11111111-1111-1111-1111-111111111103', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2', 'older ready', 'h', 'b', '{}', 'ready', now() - interval '2 hours'),
  ('11111111-1111-1111-1111-111111111104', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3', 'other user', 'h', 'b', '{}', 'ready', now() - interval '3 hours'),
  ('11111111-1111-1111-1111-111111111105', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'used', 'h', 'b', '{}', 'used', now() - interval '4 hours');

select pg_temp.expect_state(
  $$insert into public.video_scripts (user_id, persona_id, title, hook, body, scene, status) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 't', 'h', 'b', '{}', 'done')$$,
  '23514', 'an unknown status is refused');
select pg_temp.expect_state(
  $$insert into public.video_scripts (user_id, persona_id, title, hook, body, scene) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 't', 'h', 'b', '[]')$$,
  '23514', 'a scene that is not an object is refused');
select pg_temp.expect_state(
  $$insert into public.video_scripts (user_id, persona_id, title, hook, body, scene) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee99', 't', 'h', 'b', '{}')$$,
  '23503', 'a script needs an existing persona');

select pg_temp.expect_value(
  $$select title from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null)$$,
  'older ready', 'the oldest ready script of the user is claimed first, never another user''s');
select pg_temp.expect_value(
  $$select status || ':' || (claimed_at is not null)::text from public.video_scripts where id = '11111111-1111-1111-1111-111111111103'$$,
  'in_production:true', 'a claimed script is in production with a claim time');
select pg_temp.expect_value(
  $$select count(*)::text from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2']::uuid[])$$,
  '0', 'a persona filter never claims a script of another persona');
select pg_temp.expect_value(
  $$select title || ':' || (persona_card->>'marker') from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1']::uuid[])$$,
  'newer ready:ana-v1', 'a claim copies the persona card into the script');
select pg_temp.expect_value(
  $$select count(*)::text from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null)$$,
  '0', 'used, discarded and in-production scripts are never claimed');

update public.personas set identity_card = '{"version": 1, "marker": "ana-v2"}' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1';
select pg_temp.expect_value(
  $$select persona_card->>'marker' from public.video_scripts where id = '11111111-1111-1111-1111-111111111102'$$,
  'ana-v1', 'a later persona edit does not change a taken script');
select pg_temp.expect_state(
  $$update public.video_scripts set sources = '{}' where id = '11111111-1111-1111-1111-111111111101'$$,
  '23514', 'sources that are not an array are refused');
select pg_temp.expect_state(
  $$update public.video_scripts set sources = (select jsonb_agg(jsonb_build_object('n', n)) from generate_series(1, 11) as n) where id = '11111111-1111-1111-1111-111111111101'$$,
  '23514', 'more than 10 sources are refused');

insert into auth.sessions (id, user_id)
values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select set_config('request.jwt.claim.session_id', 'aaaaaaaa-0000-0000-0000-0000000000a1', true);
select pg_temp.expect_value(
  $$select count(*)::text from public.video_scripts$$,
  '4', 'authenticated reads only its own scripts');
select pg_temp.expect_state(
  $$update public.video_scripts set status = 'ready'$$,
  '42501', 'authenticated cannot update a script');
select pg_temp.expect_state(
  $$insert into public.video_scripts (user_id, persona_id, title, hook, body, scene) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 't', 'h', 'b', '{}')$$,
  '42501', 'authenticated cannot insert a script');
select pg_temp.expect_state(
  $$select * from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null)$$,
  '42501', 'authenticated cannot claim a script');
reset role;
set local role anon;
select pg_temp.expect_state(
  $$select id from public.video_scripts$$,
  '42501', 'anon cannot read scripts');

reset role;
delete from public.personas where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2';
select pg_temp.expect_value(
  $$select count(*)::text from public.video_scripts where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2'$$,
  '0', 'deleting a persona deletes its scripts');

insert into public.video_scripts (user_id, persona_id, title, hook, body, scene, status)
select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'fill ' || n, 'h', 'b', '{}', 'ready'
from generate_series(1, 500 - (
  select count(*)::integer from public.video_scripts where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
)) as n;
select pg_temp.expect_value(
  $$select count(*)::text from public.video_scripts where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  '500', 'a user can have 500 scripts');

create function pg_temp.add_script(p_user uuid, p_persona uuid)
returns text
language sql
as $$
  select format(
    'insert into public.video_scripts (user_id, persona_id, title, hook, body, scene) values (%L, %L, %L, %L, %L, %L)',
    p_user, p_persona, 't', 'h', 'b', '{}');
$$;
select pg_temp.expect_state(
  pg_temp.add_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1'),
  'VSL01', 'one more script than the maximum is refused');
select pg_temp.expect_state(
  pg_temp.add_script('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3'),
  'ok', 'the scripts of another user do not count');

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, times, linkedin_account_ids, bluesky_account_ids)
values ('eeeeeeee-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['youtube'], array[]::text[], array[]::text[], array[]::text[], array[]::text[], array[]::text[]);
insert into public.scheduled_posts (schedule_id, user_id, slot_at, script_id)
values ('eeeeeeee-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now(), '11111111-1111-1111-1111-111111111105');
select pg_temp.expect_state(
  pg_temp.add_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1'),
  'ok', 'a script that a post uses does not count');
select pg_temp.expect_state(
  pg_temp.add_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1'),
  'VSL01', 'the maximum holds again after that');

delete from public.video_scripts where id = '11111111-1111-1111-1111-111111111101';
select pg_temp.expect_state(
  pg_temp.add_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1'),
  'ok', 'a deleted script no longer counts');

rollback;
