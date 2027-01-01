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

delete from public.user_profiles;

insert into public.user_profiles (id)
select gen_random_uuid() from generate_series(1, 29);

select pg_temp.expect_value(
  $$select public.beta_seats_taken()::text$$,
  '29', 'the first 29 accounts are admitted to the beta');

insert into public.user_profiles (id, created_at)
values ('30303030-3030-3030-3030-303030303030', now());
select pg_temp.expect_value(
  $$select (access_until > now() + interval '50 years')::text from public.user_profiles where id = '30303030-3030-3030-3030-303030303030'$$,
  'true', 'the 30th account takes the last beta seat');

insert into public.user_profiles (id)
values ('31313131-3131-3131-3131-313131313131');
select pg_temp.expect_value(
  $$select (access_until <= now())::text from public.user_profiles where id = '31313131-3131-3131-3131-313131313131'$$,
  'true', 'the 31st account waits for a free seat');

update public.user_profiles set access_until = now()
where id = '30303030-3030-3030-3030-303030303030';
insert into public.user_profiles (id)
values ('32323232-3232-3232-3232-323232323232');
select pg_temp.expect_value(
  $$select (access_until > now() + interval '50 years')::text from public.user_profiles where id = '32323232-3232-3232-3232-323232323232'$$,
  'true', 'a revoked seat frees room for the next new account');

select pg_temp.expect_value(
  $$select public.revoke_access('32323232-3232-3232-3232-323232323232')::text$$,
  '32323232-3232-3232-3232-323232323232', 'the last seat can be freed for an explicit grant');

insert into public.user_profiles (id, access_until)
values ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', now() + interval '30 days');
select pg_temp.expect_value(
  $$select (access_until between now() + interval '29 days' and now() + interval '30 days')::text from public.user_profiles where id = 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1'$$,
  'true', 'an explicit time-boxed grant survives a free seat');

insert into public.publish_ledger (key, provider, account_id, user_id, status, claimed_at)
values
  ('k-pub', 'youtube', 'acc', '32323232-3232-3232-3232-323232323232', 'published', now()),
  ('k-run', 'youtube', 'acc', '32323232-3232-3232-3232-323232323232', 'in_progress', now()),
  ('k-fail', 'youtube', 'acc', '32323232-3232-3232-3232-323232323232', 'failed', now()),
  ('k-old', 'youtube', 'acc', '32323232-3232-3232-3232-323232323232', 'published', date_trunc('month', now() at time zone 'utc') at time zone 'utc' - interval '1 second'),
  ('k-other', 'youtube', 'acc', '31313131-3131-3131-3131-313131313131', 'published', now());
select pg_temp.expect_value(
  $$select public.monthly_published_posts('32323232-3232-3232-3232-323232323232')::text$$,
  '2', 'the month count holds published and in-progress posts of this UTC month only');

set local role service_role;
insert into public.user_profiles (id) values ('33333333-3333-3333-3333-333333333333');
select pg_temp.expect_value(
  $$select (access_until <= now())::text from public.user_profiles where id = '33333333-3333-3333-3333-333333333333'$$,
  'true', 'the service role inserting a profile while every seat is taken leaves it waiting');
select pg_temp.expect_value(
  $$select public.monthly_published_posts('32323232-3232-3232-3232-323232323232')::text$$,
  '2', 'the service role can count the posts of an account');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '32323232-3232-3232-3232-323232323232', true);
select pg_temp.expect_state(
  $$select public.monthly_published_posts('32323232-3232-3232-3232-323232323232')$$,
  '42501', 'authenticated cannot count posts, not even its own');
select pg_temp.expect_state(
  $$select public.beta_seats_taken()$$,
  '42501', 'authenticated cannot read the seat count');
reset role;

set local role anon;
select pg_temp.expect_state(
  $$select public.monthly_published_posts('32323232-3232-3232-3232-323232323232')$$,
  '42501', 'anon cannot count posts');
reset role;

delete from public.user_profiles;
insert into public.user_profiles (id)
select gen_random_uuid() from generate_series(1, 29);
insert into public.user_profiles (id) values ('40404040-4040-4040-4040-404040404040');
update public.user_profiles set access_until = '2098-03-04T05:06:07Z' where id = '40404040-4040-4040-4040-404040404040';

set local role service_role;
select public.pause_access('40404040-4040-4040-4040-404040404040');
select pg_temp.expect_value(
  $$select (access_until < clock_timestamp())::text from public.user_profiles where id = '40404040-4040-4040-4040-404040404040'$$,
  'true', 'a paused account has no access');
select pg_temp.expect_value(
  $$select public.beta_seats_taken()::text$$,
  '30', 'a paused account keeps its seat');
insert into public.user_profiles (id) values ('41414141-4141-4141-4141-414141414141');
select pg_temp.expect_value(
  $$select (access_until <= now())::text from public.user_profiles where id = '41414141-4141-4141-4141-414141414141'$$,
  'true', 'nobody takes the seat of a paused account');

select public.pause_access('40404040-4040-4040-4040-404040404040');
select pg_temp.expect_value(
  $$select public.resume_access('40404040-4040-4040-4040-404040404040', now() - interval '1 day')::text$$,
  'false', 'an older pause cannot resume an account that was paused again');
select pg_temp.expect_value(
  $$select public.resume_access('40404040-4040-4040-4040-404040404040')::text$$,
  'false', 'a resume without the pause timestamp leaves the account paused');
select pg_temp.expect_value(
  $$select public.resume_access('40404040-4040-4040-4040-404040404040',
    (select access_paused_at from public.user_profiles where id = '40404040-4040-4040-4040-404040404040'))::text$$,
  'true', 'the newest pause resumes the account');
select pg_temp.expect_value(
  $$select (access_until = '2098-03-04T05:06:07Z' and access_paused_at is null and access_before_pause is null)::text
    from public.user_profiles where id = '40404040-4040-4040-4040-404040404040'$$,
  'true', 'an account paused twice gets its first access back');

select public.pause_access('40404040-4040-4040-4040-404040404040');
select public.revoke_access('40404040-4040-4040-4040-404040404040');
select pg_temp.expect_value(
  $$select public.beta_seats_taken()::text$$,
  '29', 'an operator who ends the access of a paused account frees the seat');
select pg_temp.expect_value(
  $$select public.resume_access('40404040-4040-4040-4040-404040404040')::text$$,
  'false', 'a deletion that stops cannot undo the decision of the operator');
select pg_temp.expect_value(
  $$select (public.pause_access('42424242-4242-4242-4242-424242424242') is null)::text$$,
  'true', 'an account with no profile has nothing to pause');

update public.user_profiles set access_until = now() - interval '1 day' where id = '40404040-4040-4040-4040-404040404040';
select public.pause_access('40404040-4040-4040-4040-404040404040');
select pg_temp.expect_value(
  $$select public.beta_seats_taken()::text$$,
  '29', 'pausing an account without access takes no seat');
reset role;

set local role authenticated;
select pg_temp.expect_state(
  $$select public.pause_access('40404040-4040-4040-4040-404040404040')$$,
  '42501', 'authenticated cannot pause access');
select pg_temp.expect_state(
  $$select public.resume_access('40404040-4040-4040-4040-404040404040')$$,
  '42501', 'authenticated cannot resume access');
reset role;

rollback;
