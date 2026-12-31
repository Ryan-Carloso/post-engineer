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

insert into public.user_profiles (id, access_until)
values ('cccccccc-cccc-cccc-cccc-cccccccccccc', now() - interval '1 day');
select pg_temp.expect_value(
  $$select (access_until <= now())::text from public.user_profiles where id = 'cccccccc-cccc-cccc-cccc-cccccccccccc'$$,
  'true', 'an explicit past grant is not replaced with 2099');

insert into public.user_profiles (id, access_until)
values ('cccccccc-cccc-cccc-cccc-cccccccccccc', now() - interval '2 days')
on conflict (id) do update set access_until = excluded.access_until;
select pg_temp.expect_value(
  $$select (access_until <= now() - interval '1 day 23 hours')::text from public.user_profiles where id = 'cccccccc-cccc-cccc-cccc-cccccccccccc'$$,
  'true', 'an upsert with an explicit past grant keeps the requested window');

insert into public.user_profiles (id, access_until)
values ('77777777-7777-7777-7777-777777777777', now());
select pg_temp.expect_value(
  $$select (access_until = '2099-01-01T00:00:00Z'::timestamptz)::text from public.user_profiles where id = '77777777-7777-7777-7777-777777777777'$$,
  'true', 'an insert at the default now() waiting window auto-admits while a seat is free');
select pg_temp.expect_value(
  $$select public.revoke_access('77777777-7777-7777-7777-777777777777')::text$$,
  '77777777-7777-7777-7777-777777777777', 'the auto-admitted seat is freed again');

insert into public.user_profiles (id, access_until)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2099-01-01T00:00:00Z');

insert into public.user_profiles (id, access_until)
select gen_random_uuid(), '2099-01-01T00:00:00Z' from generate_series(1, 29);

select pg_temp.expect_value(
  $$select public.beta_seats_taken()::text$$,
  '30', 'thirty admitted accounts fill the beta');

insert into public.user_profiles (id)
values ('dddddddd-dddd-dddd-dddd-dddddddddddd');
select pg_temp.expect_value(
  $$select (access_until <= now())::text from public.user_profiles where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd'$$,
  'true', 'a new account waits while the beta is full');

select pg_temp.expect_value(
  $$select public.revoke_access('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::text$$,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'an operator revoke is applied');
select pg_temp.expect_value(
  $$select (access_until <= now() + interval '1 second')::text from public.user_profiles where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  'true', 'a revoke cuts access immediately');
select pg_temp.expect_value(
  $$select public.beta_seats_taken()::text$$,
  '29', 'a revoke frees the seat for the next account');

insert into public.user_profiles (id, access_until)
values ('99999999-9999-9999-9999-999999999999', now() + interval '30 days');
select pg_temp.expect_value(
  $$select (access_until between now() + interval '29 days' and now() + interval '30 days')::text from public.user_profiles where id = '99999999-9999-9999-9999-999999999999'$$,
  'true', 'an explicit time-boxed grant survives a free seat');
select pg_temp.expect_value(
  $$select public.revoke_access('99999999-9999-9999-9999-999999999999')::text$$,
  '99999999-9999-9999-9999-999999999999', 'the explicit grant can be revoked');

insert into public.user_profiles (id)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
select pg_temp.expect_value(
  $$select (access_until > now() + interval '365 days')::text from public.user_profiles where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'$$,
  'true', 'a new account takes the freed seat automatically');

insert into public.user_profiles (id, access_until)
values ('ffffffff-ffff-ffff-ffff-ffffffffffff', '2099-01-01T00:00:00Z');
select pg_temp.expect_value(
  $$select (access_until > now() + interval '365 days')::text from public.user_profiles where id = 'ffffffff-ffff-ffff-ffff-ffffffffffff'$$,
  'true', 'an explicit future grant is respected even while the beta is full');

update public.user_profiles
set access_until = '2099-01-01T00:00:00Z'
where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.expect_value(
  $$select (access_until > now() + interval '365 days')::text from public.user_profiles where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd'$$,
  'true', 'the operator grant admits the waiting account');

select pg_temp.expect_state(
  $$select public.revoke_access('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')$$,
  '23503', 'revoking an unknown user raises');

set local role authenticated;
select pg_temp.expect_state(
  $$select public.revoke_access('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$,
  '42501', 'authenticated cannot revoke access');
reset role;

set local role anon;
select pg_temp.expect_state(
  $$select public.revoke_access('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$,
  '42501', 'anon cannot revoke access');
reset role;

rollback;
