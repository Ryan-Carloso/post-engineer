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

create function pg_temp.tags(p_face text, p_expression text, p_background text)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'face', p_face, 'expression', p_expression, 'text', 'short',
    'arrow', true, 'xMark', false, 'circle', false, 'background', p_background
  );
$$;

create function pg_temp.set_tags(p_user uuid, p_post uuid, p_tags jsonb, p_source text)
returns text
language sql
as $$
  select coalesce(string_agg(source || '/' || (tags->>'background'), ','), 'none')
  from public.set_post_thumbnail_tags(p_user, p_post, p_tags, p_source);
$$;

insert into public.user_profiles (id, access_until) values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2027-06-01T00:00:00Z'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', '2027-06-01T00:00:00Z');

insert into public.schedules (id, user_id, persona_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, times)
values
  ('54444444-4444-4444-4444-444444444441', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', null, array['youtube'], array['UC-b'], '{}', '{}', '{}', '{}'),
  ('54444444-4444-4444-4444-444444444442', 'cccccccc-cccc-cccc-cccc-cccccccccccc', null, array['youtube'], array['UC-c'], '{}', '{}', '{}', '{}');

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, status, title, media_kind, media_ref)
values
  ('40000000-0000-0000-0000-000000000001', '54444444-4444-4444-4444-444444444441', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    '2026-12-01T00:00:00Z', 'published', 'title', 'upload', 'a'),
  ('40000000-0000-0000-0000-000000000002', '54444444-4444-4444-4444-444444444442', 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    '2026-12-01T00:00:00Z', 'published', 'title', 'upload', 'b');

select pg_temp.expect_value(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('persona', 'happy', 'red'), 'agent')$$,
  'agent/red', 'an agent tags a post with no tags yet');

select pg_temp.expect_value(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('persona', 'happy', 'blue'), 'agent')$$,
  'agent/blue', 'an agent replaces its own tags');

select pg_temp.expect_value(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('none', 'none', 'dark'), 'owner')$$,
  'owner/dark', 'the owner overwrites the agent');

select pg_temp.expect_value(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('persona', 'sad', 'green'), 'agent')$$,
  'none', 'an agent never overwrites the owner');

select pg_temp.expect_value(
  $$select source || '/' || (tags->>'background') from public.post_thumbnail_tags where scheduled_post_id = '40000000-0000-0000-0000-000000000001'$$,
  'owner/dark', 'the owner tags stay after the refused agent write');

select pg_temp.expect_value(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('real_person', 'angry', 'yellow'), 'owner')$$,
  'owner/yellow', 'the owner overwrites their own tags');

select pg_temp.expect_state(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000002', pg_temp.tags('persona', 'happy', 'red'), 'owner')$$,
  'PT404', 'a post of another user is not found');

update public.post_thumbnail_tags set user_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
  where scheduled_post_id = '40000000-0000-0000-0000-000000000001';

select pg_temp.expect_state(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('persona', 'happy', 'red'), 'owner')$$,
  'PT404', 'tags stored under another user are not found rather than owner set');

select pg_temp.expect_value(
  $$select source || '/' || (tags->>'background') || '/' || user_id from public.post_thumbnail_tags where scheduled_post_id = '40000000-0000-0000-0000-000000000001'$$,
  'owner/yellow/cccccccc-cccc-cccc-cccc-cccccccccccc', 'tags stored under another user stay untouched');

update public.post_thumbnail_tags set user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  where scheduled_post_id = '40000000-0000-0000-0000-000000000001';

select pg_temp.expect_state(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('persona', 'happy', 'red'), 'bot')$$,
  'PT400', 'an unknown source is refused');

select pg_temp.expect_state(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('none', 'happy', 'red'), 'owner')$$,
  '23514', 'an expression without a face is refused');

select pg_temp.expect_state(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('persona', 'happy', 'purple'), 'owner')$$,
  '23514', 'a background outside the list is refused');

select pg_temp.expect_state(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('persona', 'happy', 'red') || '{"logo": true}'::jsonb, 'owner')$$,
  '23514', 'an unknown tag is refused');

select pg_temp.expect_state(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', pg_temp.tags('persona', 'happy', 'red') - 'circle', 'owner')$$,
  '23514', 'a missing tag is refused');

select pg_temp.expect_state(
  $$select pg_temp.set_tags('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '40000000-0000-0000-0000-000000000001', jsonb_set(pg_temp.tags('persona', 'happy', 'red'), '{arrow}', '"yes"'), 'owner')$$,
  '23514', 'a flag that is not a boolean is refused');

select pg_temp.expect_value(
  $$select (has_table_privilege('authenticated', 'public.post_thumbnail_tags', 'select')
        and not has_table_privilege('authenticated', 'public.post_thumbnail_tags', 'insert')
        and not has_table_privilege('authenticated', 'public.post_thumbnail_tags', 'update')
        and not has_table_privilege('authenticated', 'public.post_thumbnail_tags', 'delete')
        and not has_table_privilege('anon', 'public.post_thumbnail_tags', 'select')
        and not has_function_privilege('authenticated', 'public.set_post_thumbnail_tags(uuid, uuid, jsonb, text)', 'execute')
        and not has_function_privilege('anon', 'public.set_post_thumbnail_tags(uuid, uuid, jsonb, text)', 'execute'))::text$$,
  'true', 'owners only read tags and the write is for the service role only');

select pg_temp.set_tags('cccccccc-cccc-cccc-cccc-cccccccccccc', '40000000-0000-0000-0000-000000000002', pg_temp.tags('persona', 'happy', 'mixed'), 'agent');

insert into auth.sessions (id, user_id)
values ('cccccccc-0000-0000-0000-0000000000c1', 'cccccccc-cccc-cccc-cccc-cccccccccccc');

set local role authenticated;
set local request.jwt.claim.sub = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
set local request.jwt.claim.session_id = 'cccccccc-0000-0000-0000-0000000000c1';

select pg_temp.expect_value(
  $$select string_agg(tags->>'background', ',') from public.post_thumbnail_tags$$,
  'mixed', 'an owner sees only their own tags');

reset role;

delete from public.scheduled_posts where id = '40000000-0000-0000-0000-000000000001';

select pg_temp.expect_value(
  $$select count(*)::text from public.post_thumbnail_tags where scheduled_post_id = '40000000-0000-0000-0000-000000000001'$$,
  '0', 'deleting the post deletes its tags');

rollback;
