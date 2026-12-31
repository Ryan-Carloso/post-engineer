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

create function pg_temp.expect_count(p_sql text, p_count integer, p_label text)
returns void
language plpgsql
as $$
declare
  v_count integer;
begin
  execute p_sql into v_count;
  if v_count is distinct from p_count then
    raise exception '% expected % rows but got %', p_label, p_count, v_count;
  end if;
end;
$$;

insert into public.user_profiles (id, access_until)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2099-01-01T00:00:00Z'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2099-01-02T00:00:00Z');

insert into public.personas (id, user_id, name)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ada'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb01', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Bea');

insert into public.schedules (
  id, user_id, providers, youtube_account_ids, instagram_account_ids,
  times, linkedin_account_ids, bluesky_account_ids
)
values
  (
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa02',
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    '{}', '{}', '{}', '{}', '{}', '{}'
  ),
  (
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb02',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    '{}', '{}', '{}', '{}', '{}', '{}'
  );

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, title)
values
  (
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03',
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa02',
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    '2026-12-01T00:00:00Z',
    'mine'
  ),
  (
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb03',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb02',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    '2026-12-01T00:00:00Z',
    'theirs'
  );

insert into public.social_accounts (
  id, user_id, provider, provider_account_id, account_metadata, encrypted_tokens
)
values
  (
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04',
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'youtube',
    'yt-a',
    '{}',
    'cipher-a'
  ),
  (
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb04',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    'youtube',
    'yt-b',
    '{}',
    'cipher-b'
  );

insert into public.persona_default_accounts (persona_id, provider, provider_account_id)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01', 'youtube', 'yt-a'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb01', 'youtube', 'yt-b');

insert into public.slot_attention_dismissals (user_id, slot_id, provider, account_id, code)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03', 'youtube', 'yt-a', 'upload_limit'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb03', 'youtube', 'yt-b', 'upload_limit');

insert into public.attention_mutes (user_id, provider, account_id, code)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'youtube', 'yt-a', 'upload_limit'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'youtube', 'yt-b', 'upload_limit');

do $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname in (
      'user_profiles', 'personas', 'schedules', 'scheduled_posts',
      'social_accounts', 'persona_default_accounts',
      'slot_attention_dismissals', 'attention_mutes'
    )
    and (
      (p.polcmd = '*' and p.polpermissive)
      or p.polroles <> array[(select oid from pg_roles where rolname = 'authenticated')]
    );
  if v_count <> 0 then
    raise exception 'core tables still have a permissive for-all or non-authenticated policy (% rows)', v_count;
  end if;
end $$;

insert into auth.sessions (id, user_id)
values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select set_config('request.jwt.claim.session_id', 'aaaaaaaa-0000-0000-0000-0000000000a1', true);

select pg_temp.expect_count(
  $$select count(*) from public.user_profiles where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'$$,
  0, 'user B profile hidden');
select pg_temp.expect_count(
  $$select count(*) from public.personas where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'$$,
  0, 'user B personas hidden');
select pg_temp.expect_count(
  $$select count(*) from public.schedules where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'$$,
  0, 'user B schedules hidden');
select pg_temp.expect_count(
  $$select count(*) from public.scheduled_posts where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'$$,
  0, 'user B slots hidden');
select pg_temp.expect_count(
  $$select count(*) from public.social_accounts where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'$$,
  0, 'user B accounts hidden');

select pg_temp.expect_count(
  $$select count(*) from public.user_profiles where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  1, 'own profile readable');
select pg_temp.expect_count(
  $$select count(*) from public.user_profiles where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and access_until = '2099-01-01T00:00:00Z'$$,
  1, 'own access end readable');
select pg_temp.expect_count(
  $$select count(*) from public.personas where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01'$$,
  1, 'own persona readable');
select pg_temp.expect_count(
  $$select count(*) from public.schedules where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa02'$$,
  1, 'own schedule readable');
select pg_temp.expect_count(
  $$select count(*) from public.scheduled_posts where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03' and status = 'pending'$$,
  1, 'own slot readable');
select pg_temp.expect_count(
  $$select count(*) from public.social_accounts where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04' and account_name is null$$,
  1, 'own account public columns readable');
select pg_temp.expect_count(
  $$select count(*) from public.social_accounts where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04' and needs_reconnect = false$$,
  1, 'own account needs_reconnect readable');

select pg_temp.expect_state(
  $$update public.user_profiles set access_until = '2100-01-01T00:00:00Z' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  '42501', 'access_until update denied');
select pg_temp.expect_state(
  $$insert into public.user_profiles (id) values ('cccccccc-cccc-cccc-cccc-cccccccccccc')$$,
  '42501', 'user_profiles insert denied');
select pg_temp.expect_state(
  $$delete from public.user_profiles where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  '42501', 'user_profiles delete denied');

select pg_temp.expect_state(
  $$update public.scheduled_posts set status = 'published' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03'$$,
  '42501', 'scheduled_posts status update denied');
select pg_temp.expect_state(
  $$insert into public.scheduled_posts (schedule_id, user_id, slot_at) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa02', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now())$$,
  '42501', 'scheduled_posts insert denied');

select pg_temp.expect_state(
  $$insert into public.schedules (user_id, providers, youtube_account_ids, instagram_account_ids, times, linkedin_account_ids, bluesky_account_ids) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{}', '{}', '{}', '{}', '{}', '{}')$$,
  '42501', 'schedules insert denied');
select pg_temp.expect_state(
  $$update public.schedules set active = false where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa02'$$,
  '42501', 'schedules update denied');

select pg_temp.expect_state(
  $$select encrypted_tokens from public.social_accounts where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04'$$,
  '42501', 'encrypted_tokens select denied');

select pg_temp.expect_state(
  $$delete from public.scheduled_posts where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03'$$,
  '42501', 'slot delete denied');
select pg_temp.expect_state(
  $$delete from public.schedules where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa02'$$,
  '42501', 'schedule delete denied');
select pg_temp.expect_state(
  $$update public.social_accounts set encrypted_tokens = 'x' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04'$$,
  '42501', 'encrypted_tokens update denied');
select pg_temp.expect_state(
  $$update public.scheduled_posts set title = 'renamed' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03'$$,
  '42501', 'slot title update denied');
select pg_temp.expect_state(
  $$update public.scheduled_posts set slot_at = '2026-12-02T00:00:00Z' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03'$$,
  '42501', 'slot time update denied');
select pg_temp.expect_count(
  $$select count(*) from public.scheduled_posts where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03' and title = 'mine'$$,
  1, 'title unchanged');

select pg_temp.expect_state(
  $$insert into public.personas (user_id, name) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Cara')$$,
  '42501', 'persona insert denied');
select pg_temp.expect_state(
  $$update public.personas set name = 'Ada 2' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01'$$,
  '42501', 'persona update denied');
select pg_temp.expect_state(
  $$update public.personas set photo_path = 'evil.png' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01'$$,
  '42501', 'persona photo_path update denied');
select pg_temp.expect_state(
  $$delete from public.personas where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01'$$,
  '42501', 'persona delete denied');

select pg_temp.expect_state(
  $$insert into public.social_accounts (user_id, provider, provider_account_id, account_metadata, encrypted_tokens) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bluesky', 'bsky-a', '{}', 'cipher-new')$$,
  '42501', 'social account insert denied');
select pg_temp.expect_state(
  $$update public.social_accounts set account_name = 'Ada YT', updated_at = now() where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04'$$,
  '42501', 'social account metadata update denied');
select pg_temp.expect_state(
  $$update public.social_accounts set needs_reconnect = true where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04'$$,
  '42501', 'needs_reconnect update denied');
select pg_temp.expect_state(
  $$delete from public.social_accounts where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04'$$,
  '42501', 'social account delete denied');
select pg_temp.expect_state(
  $$select encrypted_tokens from public.social_accounts where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04'$$,
  '42501', 'encrypted_tokens still unreadable');

select pg_temp.expect_count(
  $$select count(*) from public.persona_default_accounts$$,
  1, 'only own persona accounts readable');
select pg_temp.expect_count(
  $$select count(*) from public.slot_attention_dismissals$$,
  1, 'only own dismissals readable');
select pg_temp.expect_count(
  $$select count(*) from public.attention_mutes$$,
  1, 'only own mutes readable');

select pg_temp.expect_state(
  $$insert into public.persona_default_accounts (persona_id, provider, provider_account_id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01', 'youtube', 'not-connected')$$,
  '42501', 'persona account insert denied');
select pg_temp.expect_state(
  $$update public.persona_default_accounts set provider_account_id = 'x' where persona_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01'$$,
  '42501', 'persona account update denied');
select pg_temp.expect_state(
  $$delete from public.persona_default_accounts where persona_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01'$$,
  '42501', 'persona account delete denied');
select pg_temp.expect_state(
  $$insert into public.slot_attention_dismissals (user_id, slot_id, provider, code) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03', 'youtube', 'other')$$,
  '42501', 'dismissal insert denied');
select pg_temp.expect_state(
  $$delete from public.slot_attention_dismissals where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  '42501', 'dismissal delete denied');
select pg_temp.expect_state(
  $$insert into public.attention_mutes (user_id, provider, account_id, code) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'youtube', 'yt-a', 'other')$$,
  '42501', 'mute insert denied');
select pg_temp.expect_state(
  $$delete from public.attention_mutes where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  '42501', 'mute delete denied');

select set_config('request.jwt.claim.session_id', 'dddddddd-dddd-dddd-dddd-dddddddddddd', true);
select pg_temp.expect_count(
  $$select count(*) from public.personas$$,
  0, 'a deleted session reads no personas');
select pg_temp.expect_count(
  $$select count(*) from public.scheduled_posts$$,
  0, 'a deleted session reads no slots');
select pg_temp.expect_state(
  $$insert into public.persona_default_accounts (persona_id, provider, provider_account_id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01', 'youtube', 'yt-a')$$,
  '42501', 'a deleted session writes nothing');
select set_config('request.jwt.claim.session_id', '', true);
select pg_temp.expect_count(
  $$select count(*) from public.personas$$,
  0, 'a token without a session reads no personas');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","session_id":"aaaaaaaa-0000-0000-0000-0000000000a1"}', true);
select pg_temp.expect_count(
  $$select count(*) from public.personas$$,
  1, 'a session in the claims JSON reads its own personas');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","session_id":"dddddddd-dddd-dddd-dddd-dddddddddddd"}', true);
select pg_temp.expect_count(
  $$select count(*) from public.personas$$,
  0, 'a deleted session in the claims JSON reads no personas');
select set_config('request.jwt.claims', '', true);
select pg_temp.expect_state(
  $$select id from auth.sessions$$,
  '42501', 'authenticated cannot read the sessions table');

reset role;
set local role anon;
select pg_temp.expect_state(
  $$select persona_id from public.persona_default_accounts$$, '42501', 'anon persona account read denied');
select pg_temp.expect_state(
  $$select id from public.slot_attention_dismissals$$, '42501', 'anon dismissal read denied');
select pg_temp.expect_state(
  $$select id from public.attention_mutes$$, '42501', 'anon mute read denied');
select pg_temp.expect_state(
  $$select * from public.user_profiles$$, '42501', 'anon profile read denied');
select pg_temp.expect_state(
  $$select id from public.scheduled_posts$$, '42501', 'anon slot read denied');
select pg_temp.expect_state(
  $$select id from public.social_accounts$$, '42501', 'anon account read denied');

reset role;
set local role service_role;
select pg_temp.expect_state(
  $$insert into public.persona_default_accounts (persona_id, provider, provider_account_id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01', 'youtube', 'yt-a2')$$,
  'ok', 'service_role can add a persona account');
select pg_temp.expect_state(
  $$delete from public.persona_default_accounts where persona_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01' and provider_account_id = 'yt-a2'$$,
  'ok', 'service_role can remove a persona account');
select pg_temp.expect_state(
  $$insert into public.slot_attention_dismissals (user_id, slot_id, provider, account_id, code) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03', 'youtube', 'yt-a', 'upload_limit') on conflict (user_id, slot_id, provider, account_id, code) do nothing$$,
  'ok', 'service_role can store a dismissal twice');
select pg_temp.expect_state(
  $$insert into public.attention_mutes (user_id, provider, account_id, code) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'youtube', 'yt-a', 'upload_limit') on conflict (user_id, provider, account_id, code) do nothing$$,
  'ok', 'service_role can store a mute twice');
select pg_temp.expect_state(
  $$delete from public.attention_mutes where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  'ok', 'service_role can remove a mute');
select pg_temp.expect_state(
  $$update public.user_profiles set access_until = '2099-06-01T00:00:00Z' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  'ok', 'service_role can write access_until');
select pg_temp.expect_count(
  $$select count(*) from public.social_accounts where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb04' and encrypted_tokens = 'cipher-b'$$,
  1, 'service_role can read encrypted_tokens');
select pg_temp.expect_state(
  $$update public.social_accounts set encrypted_tokens = 'cipher-rotated' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa04'$$,
  'ok', 'service_role can write encrypted_tokens');
select pg_temp.expect_state(
  $$update public.scheduled_posts set title = 'renamed', slot_at = '2026-12-02T00:00:00Z' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03'$$,
  'ok', 'service_role can update a slot');
select pg_temp.expect_state(
  $$delete from public.scheduled_posts where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa03'$$,
  'ok', 'service_role can delete a slot');
select pg_temp.expect_state(
  $$delete from public.schedules where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa02'$$,
  'ok', 'service_role can delete a schedule');

rollback;
