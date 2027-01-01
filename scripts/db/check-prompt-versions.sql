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
values ('dddddddd-dddd-dddd-dddd-dddddddddd01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'versioned', 'Versioned', 'First body');

select pg_temp.expect_value(
  $$select string_agg(version::text || ':' || body, ',' order by version) from public.prompt_versions
    where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'$$,
  '1:First body', 'creating a prompt records version 1');

update public.user_prompts set title = 'Renamed', visibility = 'public'
  where id = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
update public.user_prompts set body = 'First body'
  where id = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
select pg_temp.expect_value(
  $$select count(*)::text from public.prompt_versions where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'$$,
  '1', 'title, visibility and an unchanged body create no version');

update public.user_prompts set body = 'Second body'
  where id = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
select pg_temp.expect_value(
  $$select string_agg(version::text || ':' || title || ':' || body, ',' order by version) from public.prompt_versions
    where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'$$,
  '1:Versioned:First body,2:Renamed:Second body', 'a new body records the next version and keeps the old one');

select pg_temp.expect_value(
  $$select string_agg(version::text || ':' || kind, ',' order by version) from public.prompt_versions
    where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'$$,
  '1:general,2:general', 'versions recorded before any kind choice carry general (141)');

update public.user_prompts set kind = 'video' where id = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
select pg_temp.expect_value(
  $$select version::text || ':' || kind || ':' || body from public.prompt_versions
    where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01' order by version desc limit 1$$,
  '3:video:Second body', 'a kind-only update records a version with the new kind and the same body (141)');

select pg_temp.expect_state(
  $$update public.prompt_versions set kind = 'image' where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'$$,
  '55000', 'a version kind cannot change (141)');
select pg_temp.expect_state(
  $$update public.prompt_versions set body = 'tampered' where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'$$,
  '55000', 'a version body cannot change');
select pg_temp.expect_state(
  $$update public.prompt_versions set prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd99'
    where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'$$,
  '55000', 'a version cannot move to another prompt');

select pg_temp.expect_value(
  $$select (to_regprocedure('public.ensure_official_prompt_version(text, text, text)') is null)::text$$,
  'true', 'prompts live only in user_prompts: nothing records an official version');

create temporary table kept_version on commit drop as
select pv.id from public.prompt_versions pv
where pv.prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'
order by pv.version desc limit 1;

insert into public.schedules (id, user_id, providers, youtube_account_ids, instagram_account_ids, times, linkedin_account_ids, bluesky_account_ids)
values ('dddddddd-dddd-dddd-dddd-dddddddddd03', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', array['youtube'], array[]::text[], array[]::text[], array[]::text[], array[]::text[], array[]::text[]);
insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, prompt_version_id)
select 'dddddddd-dddd-dddd-dddd-dddddddddd02', 'dddddddd-dddd-dddd-dddd-dddddddddd03', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now(), id
from kept_version;
insert into public.post_metrics (post_id, user_id, provider, account_id, external_id, metrics_window)
values ('dddddddd-dddd-dddd-dddd-dddddddddd02', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'youtube', 'acc', 'ext', '7d');
select pg_temp.expect_value(
  $$select (pm.prompt_version_id = (select id from kept_version))::text
    from public.post_metrics pm where pm.post_id = 'dddddddd-dddd-dddd-dddd-dddddddddd02'$$,
  'true', 'a metrics snapshot copies the prompt version of its post');

update public.post_metrics set prompt_version_id = (select id from public.prompt_versions
    where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01' and version = 1), prompt_ref = null
  where post_id = 'dddddddd-dddd-dddd-dddd-dddddddddd02';
insert into public.personas (id, user_id, name)
values ('dddddddd-dddd-dddd-dddd-dddddddddd04', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Version reader');
insert into public.video_scripts (user_id, persona_id, title, hook, body, scene, prompt_ref)
select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd04', 't', 'h', 'b', '{}', 'legacy:' || upper(id::text)
from public.prompt_versions
where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01' and version = 2;

do $$
begin
  for n in 4..50 loop
    update public.user_prompts set body = 'Body ' || n where id = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
  end loop;
end;
$$;
select pg_temp.expect_value(
  $$select count(*) || ':' || min(version) || ':' || max(version) from public.prompt_versions
    where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'$$,
  '50:1:50', 'up to 50 versions of a prompt are kept');

do $$
begin
  for n in 51..56 loop
    update public.user_prompts set body = 'Body ' || n where id = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
  end loop;
end;
$$;
select pg_temp.expect_value(
  $$select string_agg(version::text, ',' order by version) filter (where version < 9) || ':' || count(*) || ':' || max(version)
    from public.prompt_versions where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd01'$$,
  '1,2,3,7,8:53:56', 'past 50 versions, the old ones that no post, script or metric uses are removed');
select pg_temp.expect_value(
  $$select (sp.prompt_version_id = (select id from kept_version))::text
    from public.scheduled_posts sp where sp.id = 'dddddddd-dddd-dddd-dddd-dddddddddd02'$$,
  'true', 'a post keeps the version it was made with');

insert into public.user_prompts (id, owner_id, slug, title, body)
values ('dddddddd-dddd-dddd-dddd-dddddddddd05', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'neighbour', 'Neighbour', 'Neighbour body');
delete from public.user_prompts where id = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
select pg_temp.expect_value(
  $$select string_agg(version::text, ',' order by version) || ':' || count(prompt_id) from public.prompt_versions
    where slug = 'versioned' and owner_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  '1,2,3:0', 'deleting a prompt keeps only the versions in use, unlinked');
select pg_temp.expect_value(
  $$select count(*)::text from public.prompt_versions where prompt_id = 'dddddddd-dddd-dddd-dddd-dddddddddd05'$$,
  '1', 'the versions of another prompt are not touched');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select pg_temp.expect_state($$select * from public.prompt_versions$$, '42501', 'authenticated cannot read prompt_versions');

reset role;
set local role anon;
select pg_temp.expect_state($$select * from public.prompt_versions$$, '42501', 'anon cannot read prompt_versions');

reset role;
set local role service_role;
select pg_temp.expect_state($$select * from public.prompt_versions$$, 'ok', 'service_role can read prompt_versions');

rollback;
