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

insert into public.user_profiles (id)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

insert into public.live_sessions (id, user_id, title, status)
values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Live one', 'created');

select pg_temp.expect_state(
  $$insert into public.live_sessions (user_id, title, status)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Live two', 'live')$$,
  '23505', 'a second active live for the same user is rejected');

select pg_temp.expect_state(
  $$insert into public.live_sessions (user_id, title, status)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Old live', 'ended')$$,
  'ok', 'an ended live does not block a new one');

select pg_temp.expect_state(
  $$insert into public.live_sessions (user_id, title, status)
    values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Live', 'streaming')$$,
  '23514', 'an unknown session status is rejected');

insert into public.live_destinations (session_id, user_id, provider, provider_account_id, status)
values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'youtube', 'channel-1', 'ready');

select pg_temp.expect_state(
  $$insert into public.live_destinations (session_id, user_id, provider, provider_account_id)
    values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'youtube', 'channel-2')$$,
  '23505', 'the same provider twice in one session is rejected');

select pg_temp.expect_state(
  $$insert into public.live_destinations (session_id, user_id, provider, provider_account_id)
    values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'twitch', 'x')$$,
  '23514', 'an unknown provider is rejected');

select pg_temp.expect_state(
  $$insert into public.live_destinations (session_id, user_id, provider, provider_account_id, status)
    values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'kick', '12345', 'ready')$$,
  'ok', 'kick is accepted as a live destination');

select pg_temp.expect_state(
  $$insert into public.live_destinations (session_id, user_id, provider, provider_account_id)
    values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'rumble', 'x')$$,
  '23514', 'rumble is no longer accepted as a live destination');

select pg_temp.expect_state(
  $$insert into public.social_accounts (user_id, provider, provider_account_id, account_metadata, encrypted_tokens)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'kick', '12345', '{}', 'encrypted')$$,
  'ok', 'kick is accepted as a connected account');

select pg_temp.expect_value(
  $$select (has_table_privilege('anon', 'public.live_sessions', 'select')
        or has_table_privilege('authenticated', 'public.live_sessions', 'select')
        or has_table_privilege('authenticated', 'public.live_destinations', 'select'))::text$$,
  'false', 'anon and authenticated cannot read live tables');

select pg_temp.expect_value(
  $$select (select relrowsecurity from pg_class where oid = 'public.live_sessions'::regclass)::text
        || '/' || (select relrowsecurity from pg_class where oid = 'public.live_destinations'::regclass)::text$$,
  'true/true', 'row level security is on for both live tables');

delete from public.live_sessions where id = '11111111-1111-4111-8111-111111111111';

select pg_temp.expect_value(
  $$select count(*)::text from public.live_destinations
    where session_id = '11111111-1111-4111-8111-111111111111'$$,
  '0', 'deleting the session deletes its destinations');

select pg_temp.expect_state(
  $$insert into public.live_sessions (user_id, title, status)
    values ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'Live', 'ended')$$,
  '23503', 'a live session for an unknown user is rejected');

insert into public.live_sessions (id, user_id, title, status)
values ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Cascade live', 'ended');

insert into public.live_destinations (session_id, user_id, provider, provider_account_id, status)
values ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'facebook', 'page-1', 'ready');

delete from public.user_profiles where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

select pg_temp.expect_value(
  $$select (select count(*) from public.live_sessions
      where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::text
    || '/' ||
    (select count(*) from public.live_destinations
      where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::text$$,
  '0/0', 'deleting the user deletes their live sessions and destinations');

rollback;
