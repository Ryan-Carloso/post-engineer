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

drop trigger if exists user_prompts_record_version on public.user_prompts;
alter table public.user_prompts drop column if exists kind;
alter table public.prompt_versions drop column if exists kind;

create or replace function public.prompt_versions_guard_update()
returns trigger
language plpgsql
as $$
begin
  if new.prompt_id is not null and new.prompt_id is distinct from old.prompt_id then
    raise exception 'prompt_versions rows are immutable' using errcode = '55000';
  end if;
  if (new.id, new.owner_id, new.source, new.slug, new.title, new.version, new.body, new.body_hash, new.created_at)
     is distinct from
     (old.id, old.owner_id, old.source, old.slug, old.title, old.version, old.body, old.body_hash, old.created_at) then
    raise exception 'prompt_versions rows are immutable' using errcode = '55000';
  end if;
  return new;
end;
$$;

create or replace function public.user_prompts_record_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash text := public.prompt_versions_body_hash(new.body);
  v_latest_hash text;
  v_latest_version integer;
begin
  select pv.body_hash, pv.version
    into v_latest_hash, v_latest_version
  from public.prompt_versions pv
  where pv.prompt_id = new.id
  order by pv.version desc
  limit 1;
  if v_latest_hash is not null and v_latest_hash = v_hash then
    return null;
  end if;
  insert into public.prompt_versions (prompt_id, owner_id, source, slug, title, version, body, body_hash)
  values (new.id, new.owner_id, 'user', new.slug, new.title, coalesce(v_latest_version, 0) + 1, new.body, v_hash);
  return null;
end;
$$;

drop trigger if exists user_prompts_record_version on public.user_prompts;
create trigger user_prompts_record_version
  after insert or update of body on public.user_prompts
  for each row execute function public.user_prompts_record_version();

insert into public.user_prompts (id, owner_id, slug, title, body, created_at, updated_at)
values (
  'cccccccc-cccc-cccc-cccc-cccccccccc41',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'kind-seed', 'Kind Seed', 'Seed body',
  timestamptz '2026-01-01 00:00:00+00', timestamptz '2026-01-02 00:00:00+00'
);
insert into public.prompt_versions (prompt_id, owner_id, source, slug, title, version, body, body_hash)
values (
  null, null, 'official', 'official-seed', 'Official Seed', 1, 'Official body',
  public.prompt_versions_body_hash('Official body')
);

create temporary table kind_seed_snapshot on commit drop as
select id, updated_at from public.user_prompts
where id = 'cccccccc-cccc-cccc-cccc-cccccccccc41';

\i supabase/migrations/141_user-prompts-kind.sql
\i supabase/migrations/141_user-prompts-kind.sql

select pg_temp.expect_value(
  $$select kind from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc41'$$,
  'general', 'a pre-141 prompt is backfilled to general');
select pg_temp.expect_value(
  $$select string_agg(distinct kind, ',' order by kind) from public.prompt_versions
    where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc41' or source = 'official'$$,
  'general', 'pre-141 versions (user and official) are backfilled to general');
select pg_temp.expect_value(
  $$select (up.updated_at = snap.updated_at)::text
    from public.user_prompts up
    join kind_seed_snapshot snap on snap.id = up.id
    where up.id = 'cccccccc-cccc-cccc-cccc-cccccccccc41'$$,
  'true', 'the backfill preserves updated_at');
select pg_temp.expect_value(
  $$select (column_default = '''general''::text' and is_nullable = 'NO')::text
    from information_schema.columns
    where table_schema = 'public' and table_name = 'user_prompts' and column_name = 'kind'$$,
  'true', 'user_prompts.kind keeps its general default and is NOT NULL');
select pg_temp.expect_value(
  $$select (column_default = '''general''::text' and is_nullable = 'NO')::text
    from information_schema.columns
    where table_schema = 'public' and table_name = 'prompt_versions' and column_name = 'kind'$$,
  'true', 'prompt_versions.kind keeps its general default and is NOT NULL');

insert into public.user_prompts (id, owner_id, slug, title, body)
values ('cccccccc-cccc-cccc-cccc-cccccccccc42', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'kind-default', 'Default', 'Default body');
select pg_temp.expect_value(
  $$select kind from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc42'$$,
  'general', 'a new prompt that omits kind defaults to general');
select pg_temp.expect_value(
  $$select kind from public.prompt_versions where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc42'$$,
  'general', 'its recorded version carries general');

select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body, kind)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'kind-bogus', 'T', 'B', 'bogus')$$,
  '23514', 'an unknown prompt kind is rejected');
select pg_temp.expect_state(
  $$insert into public.prompt_versions (prompt_id, owner_id, source, slug, title, version, body, body_hash, kind)
    values ('cccccccc-cccc-cccc-cccc-cccccccccc41', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'user', 'kind-seed', 'T', 99, 'B',
      public.prompt_versions_body_hash('B'), 'bogus')$$,
  '23514', 'an unknown version kind is rejected');
select pg_temp.expect_state(
  $$insert into public.user_prompts (owner_id, slug, title, body, kind)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'kind-null', 'T', 'B', null)$$,
  '23502', 'an explicit null prompt kind is rejected');

select pg_temp.expect_state(
  $$update public.prompt_versions set kind = 'video' where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc41'$$,
  '55000', 'a version kind cannot change after the fact');

update public.user_prompts set kind = 'script' where id = 'cccccccc-cccc-cccc-cccc-cccccccccc41';
select pg_temp.expect_value(
  $$select version::text || ':' || kind || ':' || body from public.prompt_versions
    where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc41' order by version desc limit 1$$,
  '2:script:Seed body', 'a kind-only update records the next version with the new kind');
update public.user_prompts set kind = 'script', body = 'Seed body' where id = 'cccccccc-cccc-cccc-cccc-cccccccccc41';
select pg_temp.expect_value(
  $$select count(*)::text from public.prompt_versions where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc41'$$,
  '2', 'the same body and kind create no version');

update public.user_prompts set body = 'Second seed body' where id = 'cccccccc-cccc-cccc-cccc-cccccccccc41';
select pg_temp.expect_value(
  $$select version::text || ':' || kind || ':' || body from public.prompt_versions
    where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc41' order by version desc limit 1$$,
  '3:script:Second seed body', 'a body update records a version carrying the current kind');

rollback;
