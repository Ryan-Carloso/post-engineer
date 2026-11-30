-- Behaviour check for 098_video-scripts.sql and 099_video-script-sources.sql.
-- Run as a superuser after the migration chain, on a database whose
-- anon/authenticated/service_role roles exist. Rolls the fixture back. Exits
-- non-zero when an assertion fails.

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

insert into public.video_scripts (id, user_id, persona_id, title, hook, body, scene, status, reviewed_at)
values
  ('11111111-1111-1111-1111-111111111101', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'draft', 'h', 'b', '{}', 'draft', null),
  ('11111111-1111-1111-1111-111111111102', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'newer approved', 'h', 'b', '{}', 'approved', now() - interval '1 hour'),
  ('11111111-1111-1111-1111-111111111103', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2', 'older approved', 'h', 'b', '{}', 'approved', now() - interval '2 hours'),
  ('11111111-1111-1111-1111-111111111104', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee3', 'other user', 'h', 'b', '{}', 'approved', now() - interval '3 hours'),
  ('11111111-1111-1111-1111-111111111105', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'rejected', 'h', 'b', '{}', 'rejected', now() - interval '4 hours');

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
  'older approved', 'the oldest approved script of the user is claimed first, never another user''s');
select pg_temp.expect_value(
  $$select status || ':' || (claimed_at is not null)::text from public.video_scripts where id = '11111111-1111-1111-1111-111111111103'$$,
  'in_production:true', 'a claimed script is in production with a claim time');
select pg_temp.expect_value(
  $$select count(*)::text from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2']::uuid[])$$,
  '0', 'a persona filter never claims a script of another persona');
select pg_temp.expect_value(
  $$select title from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1']::uuid[])$$,
  'newer approved', 'a persona filter claims the scripts of that persona');
select pg_temp.expect_value(
  $$select count(*)::text from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null)$$,
  '0', 'drafts, rejected and in-production scripts are never claimed');

select pg_temp.expect_value(
  $$select count(*)::text from public.review_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111101', 'approve', null)$$,
  '0', 'a draft without sources cannot be approved');
update public.video_scripts
set sources = '[{"url": "https://example.com/a", "title": "A", "excerpt": "an exact sentence from the page"}]'
where id = '11111111-1111-1111-1111-111111111101';
select pg_temp.expect_value(
  $$select count(*)::text from public.review_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111101', 'approve', null)$$,
  '0', 'a draft whose sources were never verified cannot be approved');
update public.video_scripts
set sources_verified_at = now()
where id in ('11111111-1111-1111-1111-111111111101', '11111111-1111-1111-1111-111111111105');
update public.video_scripts
set sources = '[{"url": "https://example.com/b", "title": "B", "excerpt": "another exact sentence from the page"}]'
where id = '11111111-1111-1111-1111-111111111105';
select pg_temp.expect_state(
  $$update public.video_scripts set sources = '{}' where id = '11111111-1111-1111-1111-111111111101'$$,
  '23514', 'sources that are not an array are refused');
select pg_temp.expect_state(
  $$update public.video_scripts set sources = (select jsonb_agg(jsonb_build_object('n', n)) from generate_series(1, 11) as n) where id = '11111111-1111-1111-1111-111111111101'$$,
  '23514', 'more than 10 sources are refused');
select pg_temp.expect_value(
  $$select status || ':' || (persona_card->>'marker') from public.review_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111101', 'approve', null)$$,
  'approved:ana-v1', 'approving a draft copies the persona card into the script');
update public.personas set identity_card = '{"version": 1, "marker": "ana-v2"}' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1';
select pg_temp.expect_value(
  $$select persona_card->>'marker' from public.video_scripts where id = '11111111-1111-1111-1111-111111111101'$$,
  'ana-v1', 'a later persona edit does not change an approved script');
select pg_temp.expect_value(
  $$select status || ':' || review_note || ':' || (persona_card->>'marker') from public.review_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111101', 'reject', 'too long')$$,
  'rejected:too long:ana-v1', 'rejecting an approved script keeps the note');
select pg_temp.expect_value(
  $$select persona_card->>'marker' from public.review_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111105', 'approve', null)$$,
  'ana-v2', 'approving again copies the current card');
select pg_temp.expect_value(
  $$select count(*)::text from public.review_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111102', 'approve', null)$$,
  '0', 'a script in production cannot be reviewed');
select pg_temp.expect_value(
  $$select count(*)::text from public.review_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111104', 'reject', null)$$,
  '0', 'another user''s script cannot be reviewed');
select pg_temp.expect_value(
  $$select count(*)::text from public.review_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111105', 'publish', null)$$,
  '0', 'an unknown decision changes nothing');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select pg_temp.expect_value(
  $$select count(*)::text from public.video_scripts$$,
  '4', 'authenticated reads only its own scripts');
select pg_temp.expect_state(
  $$update public.video_scripts set status = 'approved'$$,
  '42501', 'authenticated cannot update a script');
select pg_temp.expect_state(
  $$insert into public.video_scripts (user_id, persona_id, title, hook, body, scene) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 't', 'h', 'b', '{}')$$,
  '42501', 'authenticated cannot insert a script');
select pg_temp.expect_state(
  $$select * from public.claim_next_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null)$$,
  '42501', 'authenticated cannot claim a script');
select pg_temp.expect_state(
  $$select * from public.review_video_script('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111101', 'approve', null)$$,
  '42501', 'authenticated cannot review through the function');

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

rollback;
