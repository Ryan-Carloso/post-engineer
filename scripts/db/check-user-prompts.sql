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

insert into public.user_prompts (id, owner_id, slug, title, body)
values (
  'cccccccc-cccc-cccc-cccc-cccccccccc01',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'my-prompt', 'Title', 'First body'
);

select pg_temp.expect_value(
  $$select visibility from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  'private', 'a new prompt starts private');

update public.user_prompts set created_at = now() - interval '1 day', updated_at = now() - interval '1 day'
  where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01';
update public.user_prompts set title = 'Renamed' where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01';
select pg_temp.expect_value(
  $$select (updated_at > created_at)::text from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  'true', 'an update moves updated_at forward');

update public.user_prompts set visibility = 'public' where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01';
select pg_temp.expect_value(
  $$select visibility from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  'public', 'an owner can make a prompt public without a review');

insert into public.user_prompts (id, owner_id, slug, title, body)
values ('cccccccc-cccc-cccc-cccc-cccccccccc02', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'my-prompt', 'Other', 'Other body');
select pg_temp.expect_value(
  $$select visibility from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc02'$$,
  'private', 'two owners can keep the same private slug while one slug is public');
select pg_temp.expect_state(
  $$update public.user_prompts set visibility = 'public' where id = 'cccccccc-cccc-cccc-cccc-cccccccccc02'$$,
  '23505', 'two public prompts cannot share a slug');

update public.user_prompts set visibility = 'private' where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01';
select pg_temp.expect_state(
  $$update public.user_prompts set visibility = 'public' where id = 'cccccccc-cccc-cccc-cccc-cccccccccc02'$$,
  'ok', 'a public slug is free again once its prompt goes private');

select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'my-prompt', 'Dup', 'Dup body')$$,
  '23505', 'an owner cannot reuse a slug');
select pg_temp.expect_state(
  $$update public.user_prompts set visibility = 'approved' where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  '23514', 'an unknown visibility is rejected');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Bad Slug', 'T', 'B')$$,
  '23514', 'a malformed slug is rejected');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'empty-body', 'T', '')$$,
  '23514', 'an empty body is rejected');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'long-body', 'T', repeat('x', 20001))$$,
  '23514', 'an over-long body is rejected');

select pg_temp.expect_value(
  $$select kind from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  'general', 'a prompt that omits kind defaults to general (141)');

insert into public.user_prompts (id, owner_id, slug, title, body, kind)
values ('cccccccc-cccc-cccc-cccc-cccccccccc03', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'video-prompt', 'Video', 'Video body', 'video');
select pg_temp.expect_value(
  $$select kind from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc03'$$,
  'video', 'a prompt can carry an explicit kind (141)');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body, kind)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bogus-kind', 'T', 'B', 'bogus')$$,
  '23514', 'an unknown prompt kind is rejected (141)');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body, kind)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'null-kind', 'T', 'B', null)$$,
  '23502', 'an explicit null prompt kind is rejected (141)');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body, kind)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'image-kind', 'T', 'B', 'image')$$,
  'ok', 'the image kind is accepted (141)');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body, kind)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'script-kind', 'T', 'B', 'script')$$,
  'ok', 'the script kind is accepted (141)');

insert into public.user_prompts (owner_id, slug, title, body)
select 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'cap-' || g, 'Cap ' || g, 'Body'
from generate_series(1, 200) as g;
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body)
    values ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'cap-overflow', 'Overflow', 'Body')$$,
  'PLM01', 'the 201st prompt of one owner is refused (183)');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'cap-overflow', 'Overflow', 'Body')$$,
  'ok', 'the cap is per owner, so another owner can still create at 200 (183)');

insert into public.user_prompts (owner_id, slug, title, body, visibility)
select 'ffffffff-ffff-ffff-ffff-ffffffffffff', 'pub-' || g, 'Pub ' || g, 'Body', 'public'
from generate_series(1, 50) as g;
insert into public.user_prompts (owner_id, slug, title, body)
values ('ffffffff-ffff-ffff-ffff-ffffffffffff', 'pub-candidate', 'Candidate', 'Body');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body, visibility)
    values ('ffffffff-ffff-ffff-ffff-ffffffffffff', 'pub-overflow', 'Overflow', 'Body', 'public')$$,
  'PLM02', 'the 51st public prompt of one owner is refused at insert (183)');
select pg_temp.expect_state(
  $$update public.user_prompts set visibility = 'public'
    where owner_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff' and slug = 'pub-candidate'$$,
  'PLM02', 'making the 51st prompt public is refused at the transition (183)');
select pg_temp.expect_state(
  $$update public.user_prompts set visibility = 'public', title = 'Renamed'
    where owner_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff' and slug = 'pub-1'$$,
  'ok', 'editing an already public prompt at the cap still works (183)');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body, visibility, verified)
    values ('ffffffff-ffff-ffff-ffff-ffffffffffff', 'official-extra', 'Official', 'Body', 'public', true)$$,
  'ok', 'a verified prompt never hits the public cap (183)');
select pg_temp.expect_value(
  $$select count(*)::text from pg_indexes where indexname = 'user_prompts_public_verified_created_idx'$$,
  '1', 'the verified-first public index exists (183)');
select pg_temp.expect_state(
  $$update public.user_prompts
      set owner_id = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
    where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  'PLM01', 'transferring a prompt to an owner at the 200 total cap is refused (183)');
insert into public.user_prompts (owner_id, slug, title, body, verified)
values ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'cap-verified', 'Verified', 'Body', true);
select pg_temp.expect_state(
  $$update public.user_prompts set verified = false
    where owner_id = 'dddddddd-dddd-dddd-dddd-dddddddddddd' and slug = 'cap-verified'$$,
  'PLM01', 'unverifying a prompt at the 200 total cap is refused (183)');
select pg_temp.expect_state(
  $$update public.user_prompts set verified = false
    where owner_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff' and slug = 'official-extra'$$,
  'PLM02', 'unverifying a public prompt at the 50 public cap is refused (183)');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select pg_temp.expect_state(
  $$select * from public.user_prompts$$,
  '42501', 'authenticated cannot read user_prompts');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'from-session', 'T', 'B')$$,
  '42501', 'authenticated cannot write user_prompts');

reset role;
set local role anon;
select pg_temp.expect_state(
  $$select * from public.user_prompts$$,
  '42501', 'anon cannot read user_prompts');

reset role;
set local role service_role;
select pg_temp.expect_state(
  $$select * from public.user_prompts$$,
  'ok', 'service_role can read user_prompts');
select pg_temp.expect_state(
  $$delete from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc02'$$,
  'ok', 'service_role can delete a prompt');

rollback;
